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

const getText = message => {
  const m = message.message || {};
  return (m.conversation || m.extendedTextMessage?.text || m.imageMessage?.caption || m.videoMessage?.caption || "").trim();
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
    if (connection === "open") logger.info("BOT-360 conectado correctamente");
    if (connection === "close") {
      const statusCode = lastDisconnect?.error?.output?.statusCode;
      const shouldReconnect = statusCode !== DisconnectReason.loggedOut;
      logger.warn({ statusCode, shouldReconnect }, "Conexión cerrada");
      if (shouldReconnect) setTimeout(() => startBot().catch(error => logger.error(error)), 3000);
      else logger.error("Sesión cerrada. Se requiere una nueva vinculación.");
    }
  });

  sock.ev.on("messages.upsert", async ({ messages, type }) => {
    if (type !== "notify" && type !== "append") return;
    for (const msg of messages) {
      if (!msg.message) continue;
      const jid = msg.key.remoteJid;
      if (!jid || jid === "status@broadcast") continue;
      const text = getText(msg);
      if (!text.startsWith(".")) continue;
      const command = (text.slice(1).trim().split(/\s+/)[0] || "").toLowerCase();
      const admin = isAdmin(msg.key.participant || jid);
      if (msg.key.fromMe && !admin) continue;

      try {
        if (command === "menu" || command === "help") {
          await sock.sendMessage(jid, { text: [
            "🤖 BOT-360", "",
            ".menu — ver comandos",
            ".ping — comprobar si está activo",
            ".sticker — responde a una imagen para convertirla en sticker",
            ".s+a — información sobre stickers con sonido",
            ".code — estado de vinculación (solo admin)",
            ".qr — estado de vinculación (solo admin)",
            ".info — información del bot"
          ].join("\n") }, { quoted: msg });
        } else if (command === "ping") {
          await sock.sendMessage(jid, { text: "🏓 Pong! BOT-360 está activo." }, { quoted: msg });
        } else if (command === "info") {
          await sock.sendMessage(jid, { text: "🤖 BOT-360\nVersión 1.0.0\nConexión activa." }, { quoted: msg });
        } else if (command === "sticker") {
          const quoted = msg.message.extendedTextMessage?.contextInfo?.quotedMessage;
          const imageMessage = msg.message.imageMessage || quoted?.imageMessage;
          if (!imageMessage) {
            await sock.sendMessage(jid, { text: "Respondé a una imagen con .sticker." }, { quoted: msg });
            continue;
          }
          const source = msg.message.imageMessage ? msg : {
            key: { remoteJid: jid, id: msg.message.extendedTextMessage.contextInfo.stanzaId },
            message: quoted
          };
          const buffer = await downloadMediaMessage(source, "buffer", {}, { logger, reuploadRequest: sock.updateMediaMessage });
          const webp = await sharp(buffer)
            .resize(512, 512, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } })
            .webp({ quality: 82 }).toBuffer();
          await sock.sendMessage(jid, { sticker: webp }, { quoted: msg });
        } else if (command === "s+a") {
          await sock.sendMessage(jid, {
            text: "🔊 WhatsApp está habilitando gradualmente los stickers con sonido. Baileys todavía no ofrece una forma pública y estable de crear el formato combinado de sticker + audio. No voy a enviar un sticker común fingiendo que tiene sonido.\n\nDejé el comando preparado para activarlo cuando exista soporte compatible."
          }, { quoted: msg });
        } else if (command === "code" || command === "qr") {
          if (!admin) {
            await sock.sendMessage(jid, { text: "⛔ Comando exclusivo del administrador." }, { quoted: msg });
            continue;
          }
          await sock.sendMessage(jid, {
            text: sock.user
              ? "✅ BOT-360 ya está vinculado. No hace falta generar otro código ni QR."
              : "⏳ La vinculación inicial aparece en los logs privados de Railway: código de 8 dígitos o QR."
          }, { quoted: msg });
        } else if (command === "adminbyma") {
          if (!admin) {
            await sock.sendMessage(jid, { text: "⛔ Comando exclusivo del administrador." }, { quoted: msg });
            continue;
          }
          await sock.sendMessage(jid, { text: "👑 ADMIN BOT-360\n.ping — estado\n.info — información\n.menu — comandos disponibles" }, { quoted: msg });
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
  logger.error({ error }, "No se pudo iniciar BOT-360");
  process.exit(1);
});
