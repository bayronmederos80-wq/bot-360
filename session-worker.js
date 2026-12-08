import makeWASocket, { DisconnectReason, fetchLatestBaileysVersion, useMultiFileAuthState, downloadMediaMessage } from "@whiskeysockets/baileys";
import pino from "pino";
import sharp from "sharp";
import ffmpegPath from "ffmpeg-static";
import { spawn } from "node:child_process";
import { mkdir, mkdtemp, readFile, writeFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sendSoundSticker } from "./sound-sticker.js";
import { handleEconomy, ECONOMY_COMMANDS, COMMAND_SECTIONS } from "./economy.js";

const phone = (process.argv[2] || "").replace(/\D/g, "");
const dataDir = process.argv[3] || process.env.DATA_DIR || "/data";
const sessionDir = join(dataDir, "sessions", phone);
const authDir = join(sessionDir, "auth");
const commandsFile = join(sessionDir, "custom-commands.json");
const economyFile = join(sessionDir, "economy.json");
const logger = pino({ level: process.env.LOG_LEVEL || "warn" });
const editedImages = new Map();
let socket;
let reconnectTimer;
let commands = [];

const sendParent = data => { if (process.send) process.send(data); };
const unwrap = message => {
  let m = message || {};
  for (let i = 0; i < 6; i++) {
    const next = m.ephemeralMessage?.message || m.viewOnceMessage?.message || m.viewOnceMessageV2?.message || m.documentWithCaptionMessage?.message;
    if (!next) break;
    m = next;
  }
  return m;
};
const textOf = msg => {
  const m = unwrap(msg.message);
  return (m.conversation || m.extendedTextMessage?.text || m.imageMessage?.caption || "").trim();
};
function localAssistant(input) {
  const q=String(input||"").trim(), s=q.toLowerCase();
  if (/\\b(hola|buenas)\\b/.test(s)) return "¡Hola! 👋 Soy BAYRON BOT 360.";
  if (/\\b(quien sos|quién sos|que sos|qué sos)\\b/.test(s)) return "Soy BAYRON BOT 360, un asistente local sin conexión a una API externa.";
  if (/\\bhora\\b/.test(s)) return "🕒 "+new Date().toLocaleTimeString("es-AR",{timeZone:"America/Argentina/Buenos_Aires"});
  if (/\\b(fecha|día de hoy)\\b/.test(s)) return "📅 "+new Date().toLocaleDateString("es-AR",{timeZone:"America/Argentina/Buenos_Aires",dateStyle:"full"});
  const m=q.match(/^(-?\\d+(?:[.,]\\d+)?)\\s*([+*/-])\\s*(-?\\d+(?:[.,]\\d+)?)$/);
  if(m){const a=Number(m[1].replace(",",".")),b=Number(m[3].replace(",","."));const v=m[2]==="+"?a+b:m[2]==="-"?a-b:m[2]==="*"?a*b:b===0?null:a/b;return v===null?"No se puede dividir por cero.":"🧮 Resultado: "+v;}
  if (/\\b(gracias)\\b/.test(s)) return "¡De nada! 😄";
  return "Soy la versión local de BAYRON BOT 360. Puedo responder saludos, hacer cuentas y decirte la hora o la fecha. Para otras preguntas necesito un servicio de IA externo.";
}
async function runFFmpeg(args) {
  if (!ffmpegPath) throw new Error("No se encontró FFmpeg en el servidor.");
  await new Promise((resolve, reject) => {
    const child = spawn(ffmpegPath, args, { stdio: ["ignore", "ignore", "pipe"] });
    let stderr = "";
    const timeout = setTimeout(() => child.kill("SIGKILL"), 45000);
    child.stderr.on("data", chunk => { stderr += chunk.toString(); if (stderr.length > 12000) stderr = stderr.slice(-12000); });
    child.on("error", error => { clearTimeout(timeout); reject(error); });
    child.on("close", code => {
      clearTimeout(timeout);
      code === 0 ? resolve() : reject(new Error(stderr || "FFmpeg terminó con error o superó el tiempo límite."));
    });
  });
}

async function convertVideoToSoundSticker(videoBuffer) {
  const dir = await mkdtemp(join(tmpdir(), "bayron-session-"));
  const input = join(dir, "input-video");
  const webp = join(dir, "sticker.webp");
  const audio = join(dir, "sound.ogg");
  try {
    await writeFile(input, videoBuffer);
    const base = ["-hide_banner", "-loglevel", "error", "-y", "-i", input, "-t", "5"];
    const videoFilter = "scale=512:512:force_original_aspect_ratio=decrease:flags=lanczos,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=0x00000000";
    await runFFmpeg([...base, "-an", "-vf", "fps=12," + videoFilter, "-c:v", "libwebp_anim", "-loop", "0", "-q:v", "48", "-preset", "default", "-vsync", "0", webp]);
    if ((await stat(webp)).size > 500 * 1024) {
      await runFFmpeg([...base, "-an", "-vf", "fps=9," + videoFilter, "-c:v", "libwebp_anim", "-loop", "0", "-q:v", "35", "-preset", "default", "-vsync", "0", webp]);
    }
    if ((await stat(webp)).size > 500 * 1024) throw new Error("El video tiene demasiado movimiento para el límite de tamaño de WhatsApp.");
    await runFFmpeg(["-hide_banner", "-loglevel", "error", "-y", "-i", input, "-t", "5", "-vn", "-ac", "1", "-ar", "48000", "-c:a", "libopus", "-b:a", "64k", "-application", "audio", "-f", "ogg", audio]);
    const [stickerBuffer, audioBuffer] = await Promise.all([readFile(webp), readFile(audio)]);
    if (!audioBuffer.length) throw new Error("El video no contiene una pista de audio.");
    return { stickerBuffer, audioBuffer, durationSeconds: 5 };
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

async function saveCommands() {
  await writeFile(commandsFile, JSON.stringify(commands, null, 2), "utf8");
}
async function getQuotedImage(sock, msg) {
  const m = unwrap(msg.message);
  const ctx = m.extendedTextMessage?.contextInfo;
  const quoted = ctx?.quotedMessage ? unwrap(ctx.quotedMessage) : null;
  const currentImage = m.imageMessage;
  const quotedImage = quoted?.imageMessage;
  if (currentImage) return downloadMediaMessage(msg, "buffer", {}, { logger, reuploadRequest: sock.updateMediaMessage });
  if (quotedImage) {
    const source = { key: { remoteJid: msg.key.remoteJid, id: ctx.stanzaId, participant: ctx.participant, fromMe: !!ctx.fromMe }, message: ctx.quotedMessage };
    return downloadMediaMessage(source, "buffer", {}, { logger, reuploadRequest: sock.updateMediaMessage });
  }
  const saved = ctx?.stanzaId ? editedImages.get(msg.key.remoteJid + ":" + ctx.stanzaId) : null;
  return saved || editedImages.get(msg.key.remoteJid) || null;
}
async function handleMessage(msg) {
  if (!msg.message) return;
  const jid = msg.key.remoteJid;
  if (!jid || jid === "status@broadcast" || jid === "broadcast") return;
  const text = textOf(msg);
  if (!text.startsWith(".")) return;
  const parts = text.trim().split(/\s+/);
  const command = (parts.shift() || "").slice(1).toLowerCase();
  const input = parts.join(" ");
  const reply = value => socket.sendMessage(jid, { text: value }, { quoted: msg });
  const custom = commands.find(c => c.name === command);
  try {
    if (command === "vip") {
      if (!msg.key.fromMe) {
        await reply("🔐 .VIP solo puede ejecutarlo el titular de esta sesión.");
        return;
      }
      const current = unwrap(msg.message);
      const context = current.extendedTextMessage?.contextInfo;
      const quotedRaw = context?.quotedMessage || null;
      const isViewOnce = raw => {
        let value = raw || {};
        for (let i = 0; i < 6; i++) {
          if (value.viewOnceMessage || value.viewOnceMessageV2 || value.viewOnceMessageV2Extension) return true;
          const next = value.ephemeralMessage?.message || value.documentWithCaptionMessage?.message;
          if (!next) break;
          value = next;
        }
        return false;
      };
      if (!context?.stanzaId || !quotedRaw) {
        await reply("📷 Respondé a una imagen normal con .VIP.");
        return;
      }
      if (isViewOnce(quotedRaw)) {
        await reply("🔒 WhatsApp no permite recuperar imágenes de visualización única. .VIP solo funciona con imágenes normales accesibles.");
        return;
      }
      const quoted = unwrap(quotedRaw);
      const image = quoted.imageMessage;
      if (!image) {
        await reply("📷 .VIP funciona al responder a una imagen normal.");
        return;
      }
      const source = {
        key: {
          remoteJid: jid,
          id: context.stanzaId,
          participant: context.participant,
          fromMe: !!context.fromMe
        },
        message: quotedRaw
      };
      try {
        const buffer = await downloadMediaMessage(source, "buffer", {}, {
          logger,
          reuploadRequest: socket.updateMediaMessage
        });
        if (!Buffer.isBuffer(buffer) || !buffer.length) throw new Error("Imagen vacía");
        const selfJid = String(socket.user?.id || "").split(":")[0];
        if (!selfJid) throw new Error("No se pudo identificar el chat personal de esta sesión.");
        await socket.sendMessage(selfJid, {
          image: buffer,
          mimetype: image.mimetype || "image/jpeg",
          caption: "📥 Imagen guardada mediante BAYRON BOT · VIP"
        });
        await reply("· vip activado");
      } catch (error) {
        logger.warn({ error: error?.message }, "No se pudo guardar la imagen normal con VIP");
        await reply("⚠️ No pude guardar esa imagen. Puede que ya no esté disponible.");
      }
    } else if (ECONOMY_COMMANDS.includes(command) || command === "adminmoney") {
      const economyUser = msg.key.fromMe ? (socket.user?.id || jid) : (msg.key.participant || jid);
      await handleEconomy({ command, input, userId: economyUser, storageFile: economyFile, reply });
    } else if (command === "menu" || command === "help" || command === "ayuda") {
      const customList = commands.length ? commands.map(c => "." + c.name + " — " + c.description).join("\n") : "Todavía no creaste comandos.";
      const menu = [
        "╔══════════════════════╗",
        "║     BAYRON BOT 360  ║",
        "╚══════════════════════╝",
        "",
        "⚡ *COMANDOS GENERALES*",
        ".menu · .ayuda · .ping · .info",
        ".hora · .fecha",
        "",
        "💰 *ECONOMÍA DEL JUEGO — 225 COMANDOS*",
        ...Object.entries(COMMAND_SECTIONS).flatMap(([section, commands]) => ["📂 *"+section+" (45 comandos)*", commands.map(name => "."+name).join(" · ")]),
        "",
        "🎲 *DIVERSIÓN*",
        ".dado · .moneda · .8ball",
        ".elegir · .chiste · .reto · .compatibilidad",
        "",
        "✍️ *TEXTO Y CÁLCULOS*",
        ".mayus · .minus · .reverse · .say · .contar",
        ".calculadora · .sumar · .restar · .multiplicar · .dividir",
        ".qrtexto",
        "",
        "👥 *PERFIL Y GRUPOS*",
        ".perfil · .avatar · .grupo · .link",
        "",
        "🎨 *MULTIMEDIA*",
        ".sticker · .s+a · .VIP",
        "",
        "🧠 *INTELIGENCIA ARTIFICIAL*",
        ".IA texto (asistente local) · .EDITIA efectos en imágenes",
        ".addcmdia quiero .saludo que responda hola",
        "",
        "*TUS COMANDOS PERSONALIZADOS*",
        customList,
        "",
        "🔒 Esta sesión es independiente. Los comandos administrativos son exclusivos del administrador."
      ].join("\n");
      await reply(menu);
    } else if (command === "ping") {
      await reply("🏓 Tu sesión independiente está activa.");
    } else if (command === "info") {
      await reply("🤖 BAYRON BOT 360\nSesión independiente activa.\n⚡ En línea y listo.");
    } else if (command === "hora") {
      await reply("🕒 " + new Date().toLocaleTimeString("es-AR", { timeZone: "America/Argentina/Buenos_Aires" }));
    } else if (command === "fecha") {
      await reply("📅 " + new Date().toLocaleDateString("es-AR", { timeZone: "America/Argentina/Buenos_Aires", dateStyle: "full" }));
    } else if (command === "dado") {
      await reply("🎲 Salió: " + (1 + Math.floor(Math.random() * 6)));
    } else if (command === "moneda") {
      await reply(Math.random() < 0.5 ? "🪙 Cara" : "🪙 Cruz");
    } else if (command === "8ball") {
      const answers = ["🎱 Sí, totalmente.", "🎱 Puede ser.", "🎱 No lo creo.", "🎱 Preguntame más tarde.", "🎱 Todo apunta a que sí.", "🎱 Mejor no contar con eso."];
      await reply(input ? answers[Math.floor(Math.random() * answers.length)] : "Escribí una pregunta después de .8ball");
    } else if (command === "elegir") {
      const choices = input.split("|").map(x => x.trim()).filter(Boolean);
      await reply(choices.length >= 2 ? "🎯 Elijo: " + choices[Math.floor(Math.random() * choices.length)] : "Usá .elegir opción 1 | opción 2");
    } else if (command === "chiste") {
      const jokes = ["¿Qué hace una abeja en el gimnasio? ¡Zum-ba! 🐝", "¿Qué le dice un techo a otro? Techo de menos. 😂", "¿Cuál es el colmo de un libro? Que lo dejen plantado."];
      await reply(jokes[Math.floor(Math.random() * jokes.length)]);
    } else if (command === "reto") {
      const retos = ["Mandá un saludo con tres emojis.", "Decí una palabra que empiece y termine con la misma letra.", "Inventá un nombre para un planeta."];
      await reply("🎯 Reto: " + retos[Math.floor(Math.random() * retos.length)]);
    } else if (command === "compatibilidad") {
      await reply("💫 Compatibilidad amistosa: " + (1 + Math.floor(Math.random() * 100)) + "%");
    } else if (command === "mayus") {
      await reply(input ? input.toLocaleUpperCase("es") : "Escribí un texto después de .mayus");
    } else if (command === "minus") {
      await reply(input ? input.toLocaleLowerCase("es") : "Escribí un texto después de .minus");
    } else if (command === "reverse") {
      await reply(input ? [...input].reverse().join("") : "Escribí un texto después de .reverse");
    } else if (command === "say") {
      await reply(input || "Escribí algo después de .say");
    } else if (command === "contar") {
      await reply(input ? "🔢 Caracteres: " + [...input].length + " | Palabras: " + input.trim().split(/\s+/).length : "Escribí un texto después de .contar");
    } else if (command === "calculadora") {
      const match = input.match(/^(-?\d+(?:[.,]\d+)?)\s*([+*/-])\s*(-?\d+(?:[.,]\d+)?)$/);
      if (!match) await reply("Usá .calculadora 12 + 4 (también acepta -, * y /).");
      else {
        const a = Number(match[1].replace(",", "."));
        const b = Number(match[3].replace(",", "."));
        const op = match[2];
        const result = op === "+" ? a + b : op === "-" ? a - b : op === "*" ? a * b : b === 0 ? null : a / b;
        await reply(result === null ? "⚠️ No se puede dividir por cero." : "🧮 Resultado: " + result);
      }
    } else if (["sumar","restar","multiplicar","dividir"].includes(command)) {
      const nums = input.split(/[ ,]+/).map(Number);
      if (nums.length < 2 || nums.some(n => !Number.isFinite(n))) await reply("Usá por ejemplo: ." + command + " 12 4");
      else {
        const [a,b] = nums;
        const result = command === "sumar" ? a+b : command === "restar" ? a-b : command === "multiplicar" ? a*b : b === 0 ? null : a/b;
        await reply(result === null ? "⚠️ No se puede dividir por cero." : "🧮 Resultado: " + result);
      }
    } else if (command === "qrtexto") {
      await reply(input ? "📌 Texto para QR: " + input + "\\n(La generación de imágenes QR todavía no está activada.)" : "Usá .qrtexto tu texto");
    } else if (command === "traducir") {
      await reply("🌐 La traducción automática no está disponible en modo local.");
    } else if (command === "perfil" || command === "avatar") {
      const who = msg.key.participant || jid;
      await reply("👤 Usuario: " + who.split("@")[0] + "\\nEl avatar no está disponible en este momento.");
    } else if (command === "grupo") {
      const metadata = jid.endsWith("@g.us") ? await socket.groupMetadata(jid) : null;
      await reply(metadata ? "👥 " + metadata.subject + "\\nMiembros: " + metadata.participants.length : "Este comando funciona dentro de un grupo.");
    } else if (command === "link") {
      if (!jid.endsWith("@g.us")) await reply("Este comando funciona dentro de un grupo.");
      else {
        const metadata = await socket.groupMetadata(jid);
        const me = metadata.participants.find(p => p.id === socket.user?.id);
        if (!me?.admin) await reply("⚠️ Necesito ser administrador del grupo para consultar el enlace.");
        else await reply("🔗 Enlace del grupo: https://chat.whatsapp.com/" + await socket.groupInviteCode(jid));
      }
    } else if (command === "sticker") {
      const m = unwrap(msg.message);
      const ctx = m.extendedTextMessage?.contextInfo;
      const quoted = ctx?.quotedMessage ? unwrap(ctx.quotedMessage) : null;
      const imageMessage = m.imageMessage || quoted?.imageMessage;
      if (!imageMessage) return reply("Respondé a una imagen con .sticker.");
      const source = m.imageMessage ? msg : { key: { remoteJid: jid, id: ctx.stanzaId, participant: ctx.participant }, message: ctx.quotedMessage };
      const buffer = await downloadMediaMessage(source, "buffer", {}, { logger, reuploadRequest: socket.updateMediaMessage });
      const webp = await sharp(buffer).resize(512, 512, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } }).webp({ quality: 82 }).toBuffer();
      await socket.sendMessage(jid, { sticker: webp });
    } else if (command === "s+a") {
      const m = unwrap(msg.message);
      const ctx = m.extendedTextMessage?.contextInfo;
      const quoted = ctx?.quotedMessage ? unwrap(ctx.quotedMessage) : null;
      const hasCurrentVideo = !!m.videoMessage;
      const hasQuotedVideo = !!quoted?.videoMessage;
      if (!hasCurrentVideo && !hasQuotedVideo) {
        await reply("🎬 Respondé a un video con .s+a para convertir sus primeros 5 segundos en un sticker animado con sonido.");
        return;
      }
      const source = hasCurrentVideo ? msg : {
        key: { remoteJid: jid, id: ctx.stanzaId, participant: ctx.participant, fromMe: false },
        message: ctx.quotedMessage
      };
      try {
        await reply("🎞️ Tu sesión independiente está preparando el sticker con sonido...");
        const videoBuffer = await downloadMediaMessage(source, "buffer", {}, { logger, reuploadRequest: socket.updateMediaMessage });
        if (!Buffer.isBuffer(videoBuffer) || videoBuffer.length > 64 * 1024 * 1024) {
          await reply("⚠️ El video está vacío o supera el límite de 64 MB.");
          return;
        }
        const converted = await convertVideoToSoundSticker(videoBuffer);
        await sendSoundSticker(socket, jid, converted.stickerBuffer, converted.audioBuffer, converted.durationSeconds, source);
        await reply("🔊 ¡Sticker con sonido enviado! Tocá el ícono de audio para escucharlo.");
      } catch (error) {
        logger.error({ error }, "Error al crear sticker con sonido en sesión independiente");
        await reply("⚠️ No pude convertir ese video: " + String(error?.message || error).slice(0, 250));
      }
    } else if (command === "ia") {
      if (!input) return reply("Escribí algo después de .IA. Asistente local activo.");
      await reply(localAssistant(input).slice(0,3500));
    } else if (command === "editia") {
      if (!input) return reply("Respondé a una imagen con .EDITIA y elegí: blanco y negro, brillo, contraste, nitidez, sepia, girar o negativo.");
      const image=await getQuotedImage(socket,msg);
      if(!image)return reply("Respondé directamente a una imagen con .EDITIA y tu efecto.");
      const p=input.toLowerCase();let pipe=sharp(image).rotate();
      if(/blanco y negro|blanco negro|gris/.test(p))pipe=pipe.grayscale();
      else if(/brillo|ilumina/.test(p))pipe=pipe.modulate({brightness:1.25});
      else if(/oscurece/.test(p))pipe=pipe.modulate({brightness:0.75});
      else if(/contraste/.test(p))pipe=pipe.linear(1.2,-18);
      else if(/nitidez|enfoca/.test(p))pipe=pipe.sharpen();
      else if(/sepia/.test(p))pipe=pipe.tint({r:112,g:78,b:48});
      else if(/girar|rotar/.test(p))pipe=pipe.rotate(90);
      else if(/negativo|invertir/.test(p))pipe=pipe.negate();
      else return reply("Efectos disponibles: blanco y negro, brillo, oscurecer, contraste, nitidez, sepia, girar o negativo.");
      const result=await pipe.png().toBuffer();
      const sent=await socket.sendMessage(jid,{image:result,mimetype:"image/png",caption:"✨ Efecto aplicado localmente."},{quoted:msg});
      if(sent?.key?.id)editedImages.set(jid+":"+sent.key.id,result);editedImages.set(jid,result);
    } else if (command === "addcmdia") {
      if(!input)return reply("Usá .addcmdia quiero .saludo que responda hola");
      const m=input.match(/\\.([a-z0-9]{2,18})/i);if(!m)return reply("Indicá un nombre como .saludo");
      const name=m[1].toLowerCase();if(["menu","help","ping","ia","editia","addcmdia","admin","adminbyma","code","clave","activar"].includes(name))return reply("Ese nombre está reservado.");
      const responseMatch=input.match(/(?:responda|responder|diga|decir|conteste)\\s+(.+)$/i);
      const response=responseMatch?responseMatch[1].trim().slice(0,500):"";
      const action=/fecha|día/i.test(input)?"date":/hora/i.test(input)?"time":/azar|aleatorio|random/i.test(input)?"random":"reply";
      if(action==="reply"&&!response)return reply("Decime qué debe responder: .addcmdia quiero .saludo que responda hola");
      commands=commands.filter(x=>x.name!==name);commands.push({name,description:("Comando: "+input).slice(0,100),action,response});
      await saveCommands();await reply("✅ Creé ."+name+". Ya aparece en .menu y queda guardado.");
    } else if (custom) {
      if (custom.action === "reply") await reply(custom.response || "¡Hola!");
      else if (custom.action === "date") await reply(new Date().toLocaleDateString("es-AR", { dateStyle: "full" }));
      else if (custom.action === "time") await reply(new Date().toLocaleTimeString("es-AR", { timeZone: "America/Argentina/Buenos_Aires" }));
      else if (custom.action === "random") await reply(custom.response || "🎲 " + Math.floor(Math.random() * 100));
    }
  } catch (error) {
    logger.error({ error: error.message, command }, "Error en sesión independiente");
    await reply("⚠️ " + (error.message || "No pude completar el comando.").slice(0, 500));
  }
}
async function start() {
  if (!/^\d{8,15}$/.test(phone)) throw new Error("Número de sesión inválido.");
  await mkdir(sessionDir, { recursive: true });
  try {
    const saved = JSON.parse(await readFile(commandsFile, "utf8"));
    commands = Array.isArray(saved) ? saved.filter(c => c && /^[a-z0-9]{2,18}$/.test(c.name) && ["reply","date","time","random"].includes(c.action)) : [];
  } catch { commands = []; }
  const { state, saveCreds } = await useMultiFileAuthState(authDir);
  const { version } = await fetchLatestBaileysVersion();
  socket = makeWASocket({ version, auth: state, logger, printQRInTerminal: false, markOnlineOnConnect: false, syncFullHistory: false });
  socket.ev.on("creds.update", saveCreds);
  let requested = false;
  socket.ev.on("connection.update", async ({ connection, lastDisconnect, qr }) => {
    if (qr && !state.creds.registered && !requested) {
      requested = true;
      try {
        await new Promise(resolve => setTimeout(resolve, 1500));
        const code = await socket.requestPairingCode(phone);
        sendParent({ type: "pairingCode", phone, code });
      } catch (error) {
        requested = false;
        sendParent({ type: "pairingError", phone, error: error.message });
      }
    }
    if (connection === "open") sendParent({ type: "sessionOpen", phone });
    if (connection === "close") {
      const status = lastDisconnect?.error?.output?.statusCode;
      if (status !== DisconnectReason.loggedOut) {
        clearTimeout(reconnectTimer);
        reconnectTimer = setTimeout(() => start().catch(e => logger.error(e)), 3000);
      } else {
        await rm(authDir, { recursive: true, force: true }).catch(() => {});
        sendParent({ type: "sessionLoggedOut", phone });
        process.exit(0);
      }
    }
  });
  socket.ev.on("messages.upsert", async ({ messages, type }) => {
    if (type !== "notify") return;
    for (const msg of messages) await handleMessage(msg);
  });
}
process.on("message", message => {
  if (message?.type === "shutdown") process.exit(0);
});
start().catch(error => {
  sendParent({ type: "workerError", phone, error: error.message });
  logger.error(error);
  process.exit(1);
});
