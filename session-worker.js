import makeWASocket, { DisconnectReason, fetchLatestBaileysVersion, useMultiFileAuthState, downloadMediaMessage } from "@whiskeysockets/baileys";
import pino from "pino";
import sharp from "sharp";
import { mkdir, readFile, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";

const phone = (process.argv[2] || "").replace(/\D/g, "");
const dataDir = process.argv[3] || process.env.DATA_DIR || "/data";
const sessionDir = join(dataDir, "sessions", phone);
const authDir = join(sessionDir, "auth");
const commandsFile = join(sessionDir, "custom-commands.json");
const apiKey = process.env.OPENAI_API_KEY || "";
const logger = pino({ level: process.env.LOG_LEVEL || "warn" });
const histories = new Map();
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
const responseText = data => {
  if (data.output_text) return data.output_text;
  for (const item of data.output || []) for (const c of item.content || []) if (c.type === "output_text") return c.text;
  return "";
};
async function askAI(input, instructions = "Respondé en español rioplatense, de forma clara y segura.") {
  if (!apiKey) throw new Error("Falta configurar OPENAI_API_KEY en Railway.");
  const res = await fetch("https://api.openai.com/v1/responses", {
    method: "POST",
    headers: { Authorization: "Bearer " + apiKey, "Content-Type": "application/json" },
    body: JSON.stringify({ model: process.env.OPENAI_TEXT_MODEL || "gpt-5.4-mini", instructions, input, max_output_tokens: 700 })
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error?.message || "La IA no pudo responder.");
  return responseText(data).trim();
}
async function saveCommands() {
  await writeFile(commandsFile, JSON.stringify(commands, null, 2), "utf8");
}
async function editImage(imageBuffer, prompt) {
  if (!apiKey) throw new Error("Falta configurar OPENAI_API_KEY en Railway.");
  const normalized = await sharp(imageBuffer).rotate().png().toBuffer();
  const form = new FormData();
  form.append("model", process.env.OPENAI_IMAGE_MODEL || "gpt-image-2.6-sunburst");
  form.append("prompt", prompt.slice(0, 3000));
  form.append("output_format", "png");
  form.append("image", new Blob([normalized], { type: "image/png" }), "source.png");
  const res = await fetch("https://api.openai.com/v1/images/edits", { method: "POST", headers: { Authorization: "Bearer " + apiKey }, body: form });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error?.message || "No se pudo editar la imagen.");
  if (!data.data?.[0]?.b64_json) throw new Error("La API no devolvió una imagen editada.");
  return Buffer.from(data.data[0].b64_json, "base64");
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
    if (command === "menu" || command === "help") {
      const customList = commands.length ? commands.map(c => "." + c.name + " — " + c.description).join("\n") : "Todavía no creaste comandos.";
      await reply("🤖 *MENÚ DE TU SESIÓN*\n.menu · .ping · .IA texto\n.EDITIA instrucción (respondiendo a una imagen)\n.addcmdia descripción del comando\n\n*Tus comandos:*\n" + customList);
    } else if (command === "ping") {
      await reply("🏓 Tu sesión independiente está activa.");
    } else if (command === "ia") {
      if (!input) return reply("Escribí algo después de .IA para conversar.");
      const history = histories.get(jid) || [];
      history.push({ role: "user", content: input });
      const answer = await askAI(history.slice(-12));
      history.push({ role: "assistant", content: answer });
      histories.set(jid, history.slice(-12));
      await reply(answer.slice(0, 3500));
    } else if (command === "editia") {
      if (!input) return reply("Escribí qué querés cambiar y respondé a la imagen original o a una editada. Ejemplo: .EDITIA mejorá la iluminación.");
      const image = await getQuotedImage(socket, msg);
      if (!image) return reply("Respondé directamente a una imagen con .EDITIA y tu instrucción.");
      await reply("🎨 Estoy editando la imagen. Puede tardar un momento...");
      const result = await editImage(image, input);
      const sent = await socket.sendMessage(jid, { image: result, mimetype: "image/png", caption: "✨ Imagen editada. Podés responder a esta imagen con otra instrucción usando .EDITIA." }, { quoted: msg });
      if (sent?.key?.id) editedImages.set(jid + ":" + sent.key.id, result);
      editedImages.set(jid, result);
    } else if (command === "addcmdia") {
      if (!input) return reply("Usá .addcmdia y describí el comando que querés crear. Ejemplo: .addcmdia quiero .saludo que responda hola.");
      const specText = await askAI(
        "Convertí esta solicitud en UN comando simple para WhatsApp. No generes código. Devolvé solo JSON válido con las claves name, description, action, response. action solo puede ser una de: reply, ai_chat, date, time, random. name debe ser minúscula, sin punto, de 2 a 18 caracteres, solo letras y números. response debe ser texto corto. No aceptes acciones administrativas, envío masivo, lectura de datos privados, ejecución de código, enlaces de descarga ni acceso a otras sesiones. Si la solicitud no es segura o no encaja, devolvé {\"error\":\"...\",\"name\":\"\",\"description\":\"\",\"action\":\"\",\"response\":\"\"}. Solicitud: " + input,
        "Sos un generador de especificaciones JSON seguras para comandos de WhatsApp."
      );
      let spec;
      try { spec = JSON.parse(specText.replace(/^\x60{3}(?:json)?\s*|\s*\x60{3}$/g, "")); } catch { throw new Error("No pude interpretar la solicitud. Probá describir un comando más simple."); }
      if (spec.error) return reply("⚠️ " + String(spec.error).slice(0, 500));
      if (spec.name === "ia" && spec.action === "ai_chat") return reply("💬 El comando .IA ya está integrado en tu sesión. Escribí .IA seguido de lo que quieras conversar.");
      if (!/^[a-z0-9]{2,18}$/.test(spec.name || "") || ["menu","help","ping","ia","editia","addcmdia","admin","adminbyma","code","clave","activar"].includes(spec.name) || !["reply","ai_chat","date","time","random"].includes(spec.action)) {
        return reply("⚠️ Ese comando no se puede crear por seguridad. Probá con una función simple, como responder un texto o abrir un chat de IA.");
      }
      commands = commands.filter(c => c.name !== spec.name);
      commands.push({ name: spec.name, description: String(spec.description || "Comando personal").slice(0, 100), action: spec.action, response: String(spec.response || "").slice(0, 500) });
      await saveCommands();
      await reply("✅ Creé ." + spec.name + " para tu sesión. Ya aparece en tu .menu y seguirá guardado después de reiniciar.\nNo tiene permisos de administrador ni acceso a otras sesiones.");
    } else if (custom) {
      if (custom.action === "reply") await reply(custom.response || "¡Hola!");
      else if (custom.action === "ai_chat") await reply(await askAI(input || custom.response || "Hola"));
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
    commands = Array.isArray(saved) ? saved.filter(c => c && /^[a-z0-9]{2,18}$/.test(c.name) && ["reply","ai_chat","date","time","random"].includes(c.action)) : [];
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
