import makeWASocket, {
  DisconnectReason,
  fetchLatestBaileysVersion,
  useMultiFileAuthState,
  downloadMediaMessage
} from "@whiskeysockets/baileys";
import pino from "pino";
import qrcode from "qrcode-terminal";
import sharp from "sharp";

const logger = pino({ level: process.env.LOG_LEVEL || "info" });
const admins = new Set((process.env.ADMIN_NUMBERS || "").split(",").map(v => v.replace(/\D/g, "")).filter(Boolean));
const pairingNumber = (process.env.PAIRING_NUMBER || "").replace(/\D/g, "");
let sock;

const isAdmin = (jid = "") => admins.has(jid.split("@")[0].split(":")[0].replace(/\D/g, ""));

const unwrapMessage = message => {
  let m = message || {};
  for (let i = 0; i < 6; i++) {
    const next = m.ephemeralMessage?.message
      || m.viewOnceMessage?.message
      || m.viewOnceMessageV2?.message
      || m.documentWithCaptionMessage?.message;
    if (!next) break;
    m = next;
  }
  return m;
};

const getText = message => {
  const m = unwrapMessage(message?.message);
  return (m.conversation || m.extendedTextMessage?.text
    || m.imageMessage?.caption || m.videoMessage?.caption
    || m.documentMessage?.caption || "").trim();
};

async function startBot() {
  const { state, saveCreds } = await useMultiFileAuthState("./auth_info");
  const { version } = await fetchLatestBaileysVersion();
  sock = makeWASocket({
    version, auth: state, logger, printQRInTerminal: false,
    markOnlineOnConnect: false, syncFullHistory: false
  });
  sock.ev.on("creds.update", saveCreds);
  let pairingCodeRequested = false;

  sock.ev.on("connection.update", async ({ connection, lastDisconnect, qr }) => {
    if (qr && pairingNumber && !state.creds.registered && !pairingCodeRequested) {
      pairingCodeRequested = true;
      try {
        // Wait for WhatsApp to finish initializing the pairing handshake.
        await new Promise(resolve => setTimeout(resolve, 2000));
        const code = await sock.requestPairingCode(pairingNumber);
        console.log("\\nCÓDIGO DE VINCULACIÓN (generado por WhatsApp):", code);
      } catch (error) {
        pairingCodeRequested = false;
        logger.error({ error: error?.message || String(error) }, "No se pudo generar el código de vinculación");
      }
    } else if (qr && !pairingNumber) {
      console.log("\\nEscanea el QR desde WhatsApp > Dispositivos vinculados:\\n");
      qrcode.generate(qr, { small: true });
    }
    if (connection === "open") logger.info("BAYRON BOT conectado correctamente");
    if (connection === "close") {
      const statusCode = lastDisconnect?.error?.output?.statusCode;
      const shouldReconnect = statusCode !== DisconnectReason.loggedOut;
      logger.warn({ statusCode, shouldReconnect }, "Conexión cerrada");
      if (shouldReconnect) setTimeout(() => startBot().catch(error => logger.error(error)), 3000);
      else logger.error("Sesión cerrada. Se requiere una nueva vinculación.");
    }
  });

  sock.ev.on("messages.upsert", async ({ messages, type }) => {
    logger.info({ event: "messages.upsert", type, count: messages?.length || 0 }, "Mensajes recibidos");
    for (const msg of messages) {
      if (!msg.message) continue;
      const jid = msg.key.remoteJid;
      if (!jid || jid === "status@broadcast" || jid === "broadcast") continue;
      const text = getText(msg);
      logger.info({ jid, fromMe: !!msg.key.fromMe, text: text.slice(0, 120) }, "Mensaje entrante");
      if (!text.startsWith(".")) continue;
      const command = (text.slice(1).trim().split(/\s+/)[0] || "").toLowerCase();
      // Un mensaje enviado por el propio titular desde su cuenta es una orden de administrador.
      const admin = !!msg.key.fromMe || isAdmin(msg.key.participant || jid);

      try {
        const args = text.trim().split(/\\s+/).slice(1);
        const input = args.join(" ");
        const reply = async (value) => sock.sendMessage(jid, { text: value });
        const menu = [
          "╔═══ 🤖 *BAYRON BOT* ═══╗",
          "║ ✨ ¡Hola! Estos son mis comandos",
          "╚══════════════════╝",
          "",
          "⚡ *BÁSICOS*",
          ".menu · .ping · .info · .hora · .fecha",
          ".perfil · .avatar · .grupo · .link",
          "",
          "🎮 *DIVERSIÓN*",
          ".dado · .moneda · .8ball · .elegir",
          ".chiste · .reto · .compatibilidad",
          "",
          "🧰 *HERRAMIENTAS*",
          ".mayus · .minus · .reverse · .say",
          ".contar · .sumar · .restar · .multiplicar · .dividir",
          ".calculadora · .qrtexto · .traducir",
          "",
          "🎨 *MULTIMEDIA*",
          ".sticker · .s+a",
          "",
          "👑 *ADMIN*",
          ".adminbyma · .code · .qr",
          "",
          "💡 Escribí .ayuda COMANDO para ver detalles"
        ].join("\\n");
        if (command === "menu" || command === "help") {
          const sent = await reply("🤖 Cargando BAYRON BOT...");
          const key = sent?.key;
          if (key && sock.sendMessage) {
            await new Promise(resolve => setTimeout(resolve, 450));
            await sock.sendMessage(jid, { text: "✨ Preparando comandos... ▰▰▱", edit: key });
            await new Promise(resolve => setTimeout(resolve, 450));
            await sock.sendMessage(jid, { text: "🚀 BAYRON BOT listo ▰▰▰", edit: key });
            await new Promise(resolve => setTimeout(resolve, 350));
            await sock.sendMessage(jid, { text: menu, edit: key });
          } else await reply(menu);
        } else if (command === "ayuda") {
          const help = {
            ping: "Comprueba si el bot está activo.",
            dado: "Tira un dado: .dado",
            moneda: "Lanza una moneda: .moneda",
            "8ball": "Pregunta algo: .8ball ¿va a salir bien?",
            elegir: "Elige entre opciones separadas por |: .elegir pizza | empanadas",
            sticker: "Respondé a una imagen con .sticker.",
            code: "Muestra información general de vinculación, nunca códigos privados.",
            qr: "Muestra el estado general de vinculación, nunca un QR privado."
          };
          await reply(help[(args[0] || "").toLowerCase()] || "Usá .menu para ver los comandos disponibles.");
        } else if (command === "ping") {
          await reply("🏓 Pong! BAYRON BOT está activo.");
        } else if (command === "info") {
          await reply("🤖 BAYRON BOT\\nVersión 1.1.0\\n⚡ En línea y listo.");
        } else if (command === "hora") {
          await reply("🕒 Hora del servidor: " + new Date().toLocaleTimeString("es-AR", { timeZone: "America/Argentina/Buenos_Aires" }));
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
          await reply(input ? "🔢 Caracteres: " + [...input].length + " | Palabras: " + input.trim().split(/\\s+/).length : "Escribí un texto después de .contar");
        } else if (["sumar","restar","multiplicar","dividir","calculadora"].includes(command)) {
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
          await reply("🌐 La traducción automática todavía no está conectada. Pegá el texto y el idioma cuando activemos esa función.");
        } else if (command === "perfil" || command === "avatar") {
          const who = msg.key.participant || jid;
          await reply("👤 Usuario: " + who.split("@")[0] + "\\nBAYRON BOT no tiene acceso al avatar en este momento.");
        } else if (command === "grupo") {
          const metadata = jid.endsWith("@g.us") ? await sock.groupMetadata(jid) : null;
          await reply(metadata ? "👥 " + metadata.subject + "\\nMiembros: " + metadata.participants.length : "Este comando funciona dentro de un grupo.");
        } else if (command === "link") {
          if (!jid.endsWith("@g.us")) await reply("Este comando funciona dentro de un grupo.");
          else {
            const metadata = await sock.groupMetadata(jid);
            const me = metadata.participants.find(p => p.id === sock.user?.id);
            if (!me?.admin) await reply("⚠️ Necesito ser administrador del grupo para consultar el enlace.");
            else {
              const code = await sock.groupInviteCode(jid);
              await reply("🔗 Enlace del grupo: https://chat.whatsapp.com/" + code);
            }
          }
        } else if (command === "sticker") {
          const baseMessage = unwrapMessage(msg.message);
          const quoted = baseMessage.extendedTextMessage?.contextInfo?.quotedMessage;
          const imageMessage = baseMessage.imageMessage || unwrapMessage(quoted)?.imageMessage;
          if (!imageMessage) {
            await reply("Respondé a una imagen con .sticker.");
            continue;
          }
          const source = baseMessage.imageMessage ? msg : {
            key: { remoteJid: jid, id: baseMessage.extendedTextMessage.contextInfo.stanzaId },
            message: quoted
          };
          const buffer = await downloadMediaMessage(source, "buffer", {}, { logger, reuploadRequest: sock.updateMediaMessage });
          const webp = await sharp(buffer).resize(512, 512, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } }).webp({ quality: 82 }).toBuffer();
          await sock.sendMessage(jid, { sticker: webp });
        } else if (command === "s+a") {
          await reply("🔊 La creación de stickers con sonido aún no tiene soporte estable en esta versión.");
        } else if (command === "code" || command === "qr") {
          await reply(sock.user ? "✅ BAYRON BOT está vinculado y en línea. Los códigos y QR de acceso son privados y solo se gestionan desde el entorno del administrador." : "⏳ BAYRON BOT todavía no figura conectado.");
        } else if (command === "adminbyma") {
          if (!admin) {
            await reply("⛔ Comando exclusivo del administrador.");
            continue;
          }
          await reply("👑 ADMIN BAYRON BOT\\n.ping — estado\\n.info — información\\n.menu — comandos disponibles\\n.code — estado seguro de vinculación");
        }

      } catch (error) {
        logger.error({ error, command }, "Error ejecutando comando");
        await sock.sendMessage(jid, { text: "⚠️ No pude completar ese comando. Revisá los logs del servicio." }, { quoted: msg }).catch(() => {});
      }
    }
  });
}

process.on("unhandledRejection", error => logger.error({ error }, "Unhandled rejection"));
startBot().catch(error => {
  logger.error({ error }, "No se pudo iniciar BAYRON BOT");
  process.exit(1);
});
