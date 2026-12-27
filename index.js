import makeWASocket, {
  DisconnectReason,
  fetchLatestBaileysVersion,
  useMultiFileAuthState,
  downloadMediaMessage
} from "@whiskeysockets/baileys";
import pino from "pino";
import yts from "yt-search";
import qrcode from "qrcode-terminal";
import sharp from "sharp";
import ffmpegPath from "ffmpeg-static";
import { spawn, fork } from "node:child_process";
import { mkdir, mkdtemp, writeFile, readFile, rm, stat, cp, readdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomInt } from "node:crypto";
import { sendSoundSticker } from "./sound-sticker.js";
import { handleEconomy, ECONOMY_COMMANDS, COMMAND_SECTIONS } from "./economy.js";
import { startControlApi } from "./control-api.js";

const logger = pino({ level: process.env.LOG_LEVEL || "info" });
const admins = new Set((process.env.ADMIN_NUMBERS || "").split(",").map(v => v.replace(/\D/g, "")).filter(Boolean));
const dataDir = process.env.DATA_DIR || "/data";
const economyFile = join(dataDir, "economy.json");
const accessFile = join(dataDir, "bot-access.json");
const adminAuthFile = join(dataDir, "admin-authorized.json");
const secretStateFile = join(dataDir, "secret-mode.json");
const adminKey = process.env.ADMIN_KEY || "";
const sessionsDir = join(dataDir, "sessions");
const childSessions = new Map();
let adminAuthorized = [];
let secretState = { enabled: false, ownerJid: "" };
let accessState = { authorized: [], pending: {} };
let sock;
let botStarted = false;
let isStopping = false;
let primaryQrReady = false;
let primaryConnectionState = "stopped";
let primaryConnectionError = "";
let primaryAuthRegistered = false;
let primaryPairingInFlight = false;
let currentPairingCode = null;
const pairingCodes = new Map();
const customCommandsFile = join(dataDir, "custom-commands.json");
let customCommands = [];

const normalizeAdminJid = (jid = "") => {
  const value = String(jid || "").split(":")[0];
  if (!value) return "";
  if (value.includes("@")) return value;
  const digits = value.replace(/\D/g, "");
  return digits ? digits + "@s.whatsapp.net" : "";
};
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

async function createMenuIntroVideo() {
  const dir = await mkdtemp(join(tmpdir(), "bayron-intro-"));
  try {
    for (let i = 0; i < 24; i++) {
      const p = i / 23, scale = 0.72 + p * 0.34;
      const svg = `<svg width="720" height="1280" xmlns="http://www.w3.org/2000/svg">
        <defs><radialGradient id="bg"><stop offset="0" stop-color="#182c54"/><stop offset="1" stop-color="#050812"/></radialGradient><filter id="glow"><feGaussianBlur stdDeviation="14" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter></defs>
        <rect width="720" height="1280" fill="url(#bg)"/>
        <circle cx="360" cy="590" r="${210+p*65}" fill="none" stroke="#36d7ff" stroke-width="3" opacity=".65"/>
        <circle cx="360" cy="590" r="${270+p*80}" fill="none" stroke="#8b5cf6" stroke-width="2" opacity=".45"/>
        <g transform="translate(360 590) scale(${scale})" text-anchor="middle" filter="url(#glow)"><text y="-10" font-family="Arial" font-size="76" font-weight="900" fill="#fff">BAYBOT</text><text y="82" font-family="Arial" font-size="76" font-weight="900" fill="#45ddff">BOT 360</text></g>
        <text x="360" y="790" text-anchor="middle" font-family="Arial" font-size="27" fill="#dbeafe" letter-spacing="7">SISTEMA ACTIVO</text>
        <rect x="150" y="850" width="420" height="8" rx="4" fill="#334155"/><rect x="150" y="850" width="${420*p}" height="8" rx="4" fill="#39d9ff"/>
        <text x="360" y="910" text-anchor="middle" font-family="Arial" font-size="23" fill="#94a3b8">CARGANDO EXPERIENCIA...</text>
      </svg>`;
      await sharp(Buffer.from(svg)).png().toFile(join(dir, `frame-${String(i).padStart(2,"0")}.png`));
    }
    const video = join(dir, "intro.mp4");
    await runFFmpeg(["-hide_banner","-loglevel","error","-y","-framerate","12","-i",join(dir,"frame-%02d.png"),"-t","2","-vf","scale=720:1280:flags=lanczos","-c:v","libx264","-preset","ultrafast","-pix_fmt","yuv420p","-movflags","+faststart",video]);
    return await readFile(video);
  } finally { await rm(dir, { recursive: true, force: true }).catch(() => {}); }
}

async function convertVideoToSoundSticker(videoBuffer) {
  const dir = await mkdtemp(join(tmpdir(), "bayron-bot-"));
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


function launchChildSession(phone, requesterJid = null) {
  const existing = childSessions.get(phone);
  if (existing && !existing.child.killed && existing.connected) {
    if (requesterJid) sock.sendMessage(requesterJid, { text: "✅ Tu sesión independiente ya está vinculada. Escribí .menu desde esa cuenta." }).catch(() => {});
    return existing;
  }
  if (existing && !existing.child.killed) { existing.stopping = true; existing.child.kill(); }
  childSessions.delete(phone);
  const workerPath = fileURLToPath(new URL("./session-worker.js", import.meta.url));
  const child = fork(workerPath, [phone, dataDir], { env: process.env, stdio: ["ignore", "ignore", "ignore", "ipc"] });
  const entry = { child, connected: false, requesterJid, stopping: false };
  childSessions.set(phone, entry);
  child.on("message", message => {
    if (message?.type === "pairingCode") {
      pairingCodes.set(phone, message.code);
      if (entry.requesterJid) {
      sock.sendMessage(entry.requesterJid, { text: "🔐 *CÓDIGO DE VINCULACIÓN DE TU SESIÓN*\\n\\n*" + message.code + "*\\n\\nEn tu WhatsApp, abrí Dispositivos vinculados → Vincular un dispositivo → Vincular con número de teléfono e ingresá este código.\\n\\n⚠️ No compartas este código. Es para vincular tu propio WhatsApp." }).catch(error => logger.error({ error }, "No se pudo entregar el código"));
      }
    } else if (message?.type === "sessionOpen") {
      entry.connected = true;
      if (entry.requesterJid) sock.sendMessage(entry.requesterJid, { text: "✅ Tu WhatsApp quedó vinculado a una sesión independiente. Escribí .menu desde esa cuenta para ver tus comandos personales." }).catch(() => {});
    } else if (["pairingError", "workerError"].includes(message?.type)) {
      if (entry.requesterJid) sock.sendMessage(entry.requesterJid, { text: "⚠️ No pude preparar tu sesión: " + String(message.error || "error desconocido").slice(0, 300) }).catch(() => {});
      entry.connected = false;
      entry.child.kill();
    } else if (message?.type === "sessionLoggedOut") {
      entry.connected = false;
      entry.stopping = true;
      childSessions.delete(phone);
      entry.child.kill();
      if (entry.requesterJid) sock.sendMessage(entry.requesterJid, { text: "ℹ️ Tu sesión independiente se desconectó desde WhatsApp. Para vincularla otra vez, escribí .code." }).catch(() => {});
    }
  });
  child.on("exit", () => {
    if (childSessions.get(phone)?.child !== child || entry.stopping) return;
    childSessions.delete(phone);
    logger.warn({ phone, restartInMs: 5000 }, "Sesión independiente detenida; se reiniciará automáticamente");
    setTimeout(() => launchChildSession(phone), 5000);
  });
  return entry;
}

async function restoreChildSessions() {
  await mkdir(sessionsDir, { recursive: true });
  const entries = await readdir(sessionsDir, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    if (!entry.isDirectory() || !/^\d{8,15}$/.test(entry.name)) continue;
    try {
      const creds = JSON.parse(await readFile(join(sessionsDir, entry.name, "auth", "creds.json"), "utf8"));
      if (creds.registered === true) launchChildSession(entry.name);
    } catch {}
  }
}

function escapeSvgText(value) {
  return String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\"/g, "&quot;").replace(/'/g, "&apos;");
}

async function createBratSticker(text, variant = 1) {
  const words = String(text || "").trim().slice(0, 100).split(/\\s+/).filter(Boolean);
  if (!words.length) throw new Error("Escribí un texto después del comando.");
  const lines = [];
  let line = "";
  for (const word of words) {
    const next = line ? line + " " + word : word;
    if (next.length > 16 && line) { lines.push(line); line = word; } else line = next;
  }
  if (line) lines.push(line);
  const shown = lines.slice(0, 4);
  const fontSize = shown.length > 2 ? 58 : 72;
  const yStart = 256 - ((shown.length - 1) * 42);
  const fill = variant === 1 ? "#39ff14" : "#ffffff";
  const textSvg = shown.map((lineText, i) => '<text x="256" y="' + (yStart + i * 84) + '" text-anchor="middle" dominant-baseline="middle" font-family="Arial Black, Arial, sans-serif" font-size="' + fontSize + '" font-weight="900" fill="#111111">' + escapeSvgText(lineText) + '</text>').join("");
  const svg = '<svg width="512" height="512" xmlns="http://www.w3.org/2000/svg"><rect width="512" height="512" rx="28" fill="' + fill + '"/>' + textSvg + '</svg>';
  return sharp(Buffer.from(svg)).webp({ quality: 90 }).toBuffer();
}

async function startBot() {
  if (botStarted) return { ok: true, status: "already_running" };
  isStopping = false;
  await mkdir(dataDir, { recursive: true });
  const authDir = join(dataDir, "wa_auth");
  const resetToken = String(process.env.RESET_WA_SESSION_TOKEN || "").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 40);
  const resetMarker = join(dataDir, resetToken ? "wa_auth_reset_" + resetToken : "wa_auth_reset_done");
  const resetOnceMarker = join(dataDir, "wa_auth_reset_once_done");
  const resetRequested = process.env.RESET_WA_SESSION_ONCE === "1";
  const activeResetMarker = resetRequested ? resetOnceMarker : resetMarker;
  if (process.env.RESET_WA_SESSION === "1" || resetRequested) {
    let alreadyReset = false;
    try { await readFile(activeResetMarker, "utf8"); alreadyReset = true; } catch {}
    if (!alreadyReset) {
      try { await cp(authDir, join(dataDir, "wa_auth_backup_" + Date.now()), { recursive: true }); } catch {}
      await rm(authDir, { recursive: true, force: true });
      await writeFile(activeResetMarker, new Date().toISOString(), "utf8");
      logger.warn("Sesión principal respaldada y reiniciada; las sesiones independientes permanecen intactas.");
    }
  }
  const { state, saveCreds } = await useMultiFileAuthState(authDir);
  primaryAuthRegistered = state.creds.registered === true;
  primaryQrReady = false;
  primaryConnectionState = "connecting";
  primaryConnectionError = "";
  currentPairingCode = null;
  try {
    const saved = JSON.parse(await readFile(accessFile, "utf8"));
    accessState = { authorized: Array.isArray(saved.authorized) ? saved.authorized : [], pending: saved.pending && typeof saved.pending === "object" ? saved.pending : {} };
  } catch { accessState = { authorized: [], pending: {} }; }
  const saveAccess = async () => writeFile(accessFile, JSON.stringify(accessState, null, 2), "utf8");
  try {
    const savedAdmins = JSON.parse(await readFile(adminAuthFile, "utf8"));
    adminAuthorized = Array.isArray(savedAdmins.authorized) ? savedAdmins.authorized : [];
  } catch { adminAuthorized = []; }
  const saveAdminAuth = async () => writeFile(adminAuthFile, JSON.stringify({ authorized: adminAuthorized }, null, 2), "utf8");
  try {
    const savedSecret = JSON.parse(await readFile(secretStateFile, "utf8"));
    secretState = { enabled: savedSecret.enabled === true, ownerJid: typeof savedSecret.ownerJid === "string" ? savedSecret.ownerJid : "" };
  } catch { secretState = { enabled: false, ownerJid: "" }; }
  const saveSecretState = async () => writeFile(secretStateFile, JSON.stringify(secretState, null, 2), "utf8");
  const { version } = await fetchLatestBaileysVersion();
  sock = makeWASocket({
    version, auth: state, logger, printQRInTerminal: false,
    markOnlineOnConnect: false, syncFullHistory: false
  });
  botStarted = true;
  try { customCommands = JSON.parse(await readFile(customCommandsFile, "utf8")); if (!Array.isArray(customCommands)) customCommands = []; } catch { customCommands = []; }
  await restoreChildSessions();
  sock.ev.on("creds.update", saveCreds);
  sock.ev.on("connection.update", async ({ connection, lastDisconnect, qr }) => {
    if (qr) { primaryQrReady = true; primaryConnectionState = "pairing_ready"; primaryConnectionError = ""; logger.info("WhatsApp está listo para solicitar el código de vinculación."); }
    if (connection === "connecting") primaryConnectionState = "connecting";
    if (connection === "open") { primaryQrReady = false; primaryConnectionState = "connected"; primaryConnectionError = ""; currentPairingCode = null; logger.info("BAYBOT conectado correctamente"); }
    if (connection === "close") {
      primaryQrReady = false;
      primaryConnectionState = "closed";
      currentPairingCode = null;
      if (isStopping) { botStarted = false; sock = undefined; return; }
      const statusCode = lastDisconnect?.error?.output?.statusCode;
      const shouldReconnect = statusCode !== DisconnectReason.loggedOut;
      primaryConnectionError = "La conexión con WhatsApp se cerró (código " + String(statusCode || "desconocido") + ").";
      logger.warn({ statusCode, shouldReconnect }, "Conexión cerrada");
      if (shouldReconnect) {
        botStarted = false;
        setTimeout(() => startBot().catch(error => logger.error(error)), 3000);
      } else {
        logger.error("La sesión principal fue cerrada por WhatsApp. Se respaldarán solo sus credenciales para permitir una nueva vinculación.");
        try {
          const backupDir = join(dataDir, "wa_auth_logged_out_" + Date.now());
          await cp(authDir, backupDir, { recursive: true });
          await rm(authDir, { recursive: true, force: true });
          primaryAuthRegistered = false;
          primaryConnectionError = "WhatsApp cerró la sesión principal. Se guardó una copia de seguridad; ya podés pedir un nuevo código.";
          botStarted = false;
          sock = undefined;
          setTimeout(() => startBot().catch(error => logger.error(error)), 1200);
        } catch (resetError) {
          primaryConnectionError = "WhatsApp cerró la sesión y no pude preparar una nueva vinculación: " + String(resetError?.message || resetError);
          logger.error({ error: primaryConnectionError }, "No se pudo respaldar la sesión principal");
        }
      }
    }
  });

  sock.ev.on("messages.upsert", async ({ messages, type }) => {
    logger.info({ event: "messages.upsert", type, count: messages?.length || 0 }, "Mensajes recibidos");
    for (const msg of messages) {
      if (!msg.message) continue;
      const jid = msg.key.remoteJid;
      const protocol = msg.message.protocolMessage;
      if (secretState.enabled && protocol && (protocol.type === 0 || String(protocol.type).toUpperCase().includes("REVOKE"))) {
        const owner = secretState.ownerJid;
        if (owner) {
          const deletedIn = jid?.endsWith("@g.us") ? "un grupo" : "un chat privado";
          const by = msg.key.participant ? "Un participante del grupo" : "Un contacto";
          sock.sendMessage(owner, { text: "🕵️ *BAYBOT SECRET · ANTIDELETE*\nSe detectó que eliminaron un mensaje en " + deletedIn + ".\n" + by + ".\nNo se guarda ni recupera el contenido eliminado." }).catch(error => logger.warn({ error: error?.message }, "No se pudo enviar aviso antidelete"));
        }
        continue;
      }
      if (!jid || jid === "status@broadcast" || jid === "broadcast") continue;
      const text = getText(msg);
      const userJid = msg.key.participant || (msg.key.fromMe ? sock.user?.id : jid) || jid;
      logger.info({ jid, fromMe: !!msg.key.fromMe, text: text.slice(0, 120) }, "Mensaje entrante");
      if (!text.startsWith(".")) continue;
      const command = (text.slice(1).trim().split(/\s+/)[0] || "").toLowerCase();
      // Un mensaje enviado por el propio titular desde su cuenta es una orden de administrador.
      const admin = !!msg.key.fromMe || isAdmin(userJid);

      try {
        const args = text.trim().split(/\s+/).slice(1);
        const input = args.join(" ");
        const reply = async (value) => sock.sendMessage(jid, { text: value });
        const resendQuotedNormalMedia = async () => {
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
          const mediaFrom = raw => {
            let value = raw || {};
            for (let i = 0; i < 6; i++) {
              if (value.viewOnceMessage || value.viewOnceMessageV2 || value.viewOnceMessageV2Extension) return null;
              const next = value.ephemeralMessage?.message || value.documentWithCaptionMessage?.message;
              if (!next) break;
              value = next;
            }
            for (const type of ["imageMessage", "videoMessage", "audioMessage", "documentMessage", "stickerMessage"]) {
              if (value[type]) return { type, media: value[type] };
            }
            return null;
          };
          const current = unwrapMessage(msg.message);
          const context = current.extendedTextMessage?.contextInfo
            || current.imageMessage?.contextInfo || current.videoMessage?.contextInfo
            || current.documentMessage?.contextInfo || current.audioMessage?.contextInfo;
          const quoted = context?.quotedMessage || null;
          if (isViewOnce(msg.message) || isViewOnce(quoted)) {
            await reply("🔒 No puedo recuperar contenido de visualización única. Solo puedo reenviar archivos normales.");
            return;
          }
          let found = mediaFrom(msg.message);
          let source = msg;
          if (!found && quoted) {
            found = mediaFrom(quoted);
            source = {
              key: {
                remoteJid: jid,
                id: context.stanzaId,
                participant: context.participant,
                fromMe: !!context.fromMe
              },
              message: quoted
            };
          }
          if (!found || !source.key?.id) {
            await reply("📎 Respondé a una foto, video, audio o documento normal con este comando.");
            return;
          }
          try {
            const buffer = await downloadMediaMessage(source, "buffer", {}, {
              logger,
              reuploadRequest: sock.updateMediaMessage
            });
            if (!Buffer.isBuffer(buffer) || !buffer.length) throw new Error("Archivo vacío");
            const media = found.media;
            let payload;
            if (found.type === "imageMessage") payload = { image: buffer, caption: media.caption || "📎 Archivo recuperado" };
            else if (found.type === "videoMessage") payload = { video: buffer, caption: media.caption || "📎 Archivo recuperado" };
            else if (found.type === "audioMessage") payload = { audio: buffer, mimetype: media.mimetype || "audio/ogg", ptt: !!media.ptt };
            else if (found.type === "stickerMessage") payload = { sticker: buffer };
            else payload = { document: buffer, mimetype: media.mimetype || "application/octet-stream", fileName: media.fileName || "archivo" };
            await sock.sendMessage(jid, payload);
          } catch (error) {
            logger.warn({ error: error?.message }, "No se pudo reenviar el archivo normal");
            await reply("⚠️ No pude descargar ese archivo. Puede que ya no esté disponible.");
          }
        };
        if (command === "vip") {
          if (!admin) {
            await reply("🔐 .VIP está reservado al administrador.");
            continue;
          }
          const current = unwrapMessage(msg.message);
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
            continue;
          }
          if (isViewOnce(quotedRaw)) {
            await reply("🔒 WhatsApp no permite recuperar imágenes de visualización única. .VIP solo funciona con imágenes normales accesibles.");
            continue;
          }
          const quoted = unwrapMessage(quotedRaw);
          const image = quoted.imageMessage;
          if (!image) {
            await reply("📷 .VIP funciona al responder a una imagen normal.");
            continue;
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
              reuploadRequest: sock.updateMediaMessage
            });
            if (!Buffer.isBuffer(buffer) || !buffer.length) throw new Error("Imagen vacía");
            const selfJid = normalizeAdminJid(sock.user?.id);
            if (!selfJid) throw new Error("No se pudo identificar el chat personal del bot.");
            await sock.sendMessage(selfJid, {
              image: buffer,
              mimetype: image.mimetype || "image/jpeg",
              caption: "📥 Imagen guardada mediante BAYBOT · VIP"
            });
            await reply("· vip activado");
          } catch (error) {
            logger.warn({ error: error?.message }, "No se pudo guardar la imagen normal con VIP");
            await reply("⚠️ No pude guardar esa imagen. Puede que ya no esté disponible.");
          }
          continue;
        }

        if (command === "view" || command === "view11") {
          const senderNumber = String(userJid || "").split("@")[0].split(":")[0].replace(/\\D/g, "");
          if (command === "view" && !admin) {
            await reply("🔐 .view está reservado al administrador.");
          } else if (command === "view11" && senderNumber !== "5491127545815") {
            await reply("🔐 .view11 solo está habilitado para el número autorizado.");
          } else {
            await resendQuotedNormalMedia();
          }
          continue;
        }

        const normalizedUserJid = normalizeAdminJid(userJid);
        const adminUnlocked = adminAuthorized.some(savedJid => normalizeAdminJid(savedJid) === normalizedUserJid);
        if (command === "clave") {
          if (!adminKey) {
            await reply("⚠️ La clave de administrador todavía no está configurada en el servidor.");
          } else if (input !== adminKey) {
            await reply("❌ Palabra clave incorrecta.");
          } else {
            const stableJid = normalizeAdminJid(userJid);
            if (!adminAuthorized.includes(stableJid)) adminAuthorized.push(stableJid);
            await saveAdminAuth();
            await reply("🔓 Acceso de administrador habilitado para esta cuenta. Ya podés usar los comandos ADMIN.");
          }
          continue;
        }
        const adminCommands = ["adminbyma", "qr", "secret", "anon"];
        if (adminCommands.includes(command) && !adminUnlocked) {
          await reply("🔐 *Zona de administración protegida*\nPara desbloquearla, escribí:\n.clave TU_PALABRA_CLAVE");
          continue;
        }
        const isAuthorized = admin || accessState.authorized.includes(userJid);
        if ((isAuthorized && ECONOMY_COMMANDS.includes(command)) || command === "adminmoney") {
          await handleEconomy({ command, input, userId: userJid, storageFile: economyFile, reply });
          continue;
        }
        if (command === "secret") {
          if (!adminUnlocked) {
            await reply("🔐 Función privada. Desbloqueá primero con .clave.");
          } else if (["on", "activar", "encender"].includes((args[0] || "").toLowerCase())) {
            const owner = String(userJid || "").split(":")[0];
            secretState = { enabled: true, ownerJid: owner.includes("@") ? owner : owner + "@s.whatsapp.net" };
            await saveSecretState();
            await reply("🕶️ *BAYBOT SECRET MODE ACTIVADO*\nAcceso exclusivo del administrador. Antidelete solo avisa cuando se elimina un mensaje; no conserva ni recupera su contenido.\nPara enviar un mensaje desde el número del bot: .anon NUMERO | MENSAJE");
          } else if (["off", "desactivar", "apagar"].includes((args[0] || "").toLowerCase())) {
            secretState = { enabled: false, ownerJid: "" };
            await saveSecretState();
            await reply("🔒 BAYBOT SECRET MODE desactivado.");
          } else {
            await reply("🕶️ Estado: " + (secretState.enabled ? "ACTIVO" : "INACTIVO") + "\nUsá .secret on o .secret off.");
          }
          continue;
        }
        if (command === "anon") {
          if (!adminUnlocked || !secretState.enabled) {
            await reply("🔐 Activá primero el modo secreto con .secret on.");
            continue;
          }
          const match = input.match(/^([+\d][\d\s-]{6,18})\s*\|\s*([\s\S]{1,1500})$/);
          if (!match) {
            await reply("Usá: .anon NUMERO | mensaje\nEjemplo: .anon 54911XXXXXXXX | Hola, te escribo desde BAYBOT.");
            continue;
          }
          const targetNumber = match[1].replace(/\D/g, "");
          const outgoing = match[2].trim();
          if (!/^\d{8,15}$/.test(targetNumber) || !outgoing || targetNumber === String(sock.user?.id || "").split("@")[0].split(":")[0]) {
            await reply("⚠️ Número inválido o destino no permitido.");
            continue;
          }
          await sock.sendMessage(targetNumber + "@s.whatsapp.net", { text: "📨 *Mensaje enviado mediante BAYBOT*\n\n" + outgoing });
          await reply("✅ Mensaje enviado desde el número de BAYBOT. El destinatario verá al bot como remitente.");
          continue;
        }
        if (!isAuthorized && !["code", "activar", "menu", "help", "ayuda"].includes(command)) {
          await reply("🔐 Para usar BAYBOT primero escribí .code y después .activar seguido del código de 8 dígitos. También podés pedirle a alguien con acceso que te comparta un código.");
          continue;
        }
        const custom = customCommands.find(item => item.name === command);
        if (custom) {
          const extra = text.trim().split(/\\s+/).slice(1).join(" ");
          const now = new Date();
          const groupName = jid.endsWith("@g.us") ? (await sock.groupMetadata(jid).catch(() => null))?.subject || "este grupo" : "chat privado";
          if (custom.action === "reply") {
            const rendered = String(custom.response || "¡Hola!")
              .replace(/\\{usuario\\}/gi, (msg.pushName || userJid.split("@")[0]))
              .replace(/\\{grupo\\}/gi, groupName)
              .replace(/\\{texto\\}/gi, extra)
              .replace(/\\{fecha\\}/gi, now.toLocaleDateString("es-AR"))
              .replace(/\\{hora\\}/gi, now.toLocaleTimeString("es-AR", { timeZone: "America/Argentina/Buenos_Aires" }));
            await reply(rendered);
          } else if (custom.action === "date") await reply(now.toLocaleDateString("es-AR", { dateStyle: "full" }));
          else if (custom.action === "time") await reply(now.toLocaleTimeString("es-AR", { timeZone: "America/Argentina/Buenos_Aires" }));
          else if (custom.action === "random") await reply("🎲 " + Math.floor(Math.random() * 100));
          else if (custom.action === "dice") await reply("🎲 Salió: " + (1 + Math.floor(Math.random() * 6)));
          else if (custom.action === "coin") await reply(Math.random() < 0.5 ? "🪙 Cara" : "🪙 Cruz");
          else if (custom.action === "uppercase") await reply(extra ? extra.toLocaleUpperCase("es") : "Escribí un texto después del comando.");
          else if (custom.action === "lowercase") await reply(extra ? extra.toLocaleLowerCase("es") : "Escribí un texto después del comando.");
          else if (custom.action === "reverse") await reply(extra ? [...extra].reverse().join("") : "Escribí un texto después del comando.");
          else if (custom.action === "count") await reply(extra ? "🔢 Caracteres: " + [...extra].length + " · Palabras: " + extra.trim().split(/\\s+/).length : "Escribí un texto después del comando.");
          else if (custom.action === "choose") {
            const choices = extra.split("|").map(v => v.trim()).filter(Boolean);
            await reply(choices.length >= 2 ? "🎯 Elijo: " + choices[Math.floor(Math.random() * choices.length)] : "Separá al menos dos opciones con |.");
          } else if (custom.action === "calculate") {
            const match = extra.match(/^(-?\\d+(?:[.,]\\d+)?)\\s*([+*/-])\\s*(-?\\d+(?:[.,]\\d+)?)$/);
            if (!match) await reply("Usá el comando con una cuenta, por ejemplo: .comando 12 + 4.");
            else {
              const a = Number(match[1].replace(",", ".")), b = Number(match[3].replace(",", "."));
              const result = match[2] === "+" ? a+b : match[2] === "-" ? a-b : match[2] === "*" ? a*b : b === 0 ? null : a/b;
              await reply(result === null ? "No se puede dividir por cero." : "🧮 Resultado: " + result);
            }
          } else if (custom.action === "groupinfo") {
            if (!jid.endsWith("@g.us")) await reply("Este comando funciona dentro de un grupo.");
            else { const meta = await sock.groupMetadata(jid); await reply("👥 " + meta.subject + "\\nMiembros: " + meta.participants.length); }
          } else await reply("La acción guardada no es compatible todavía.");
          continue;
        }
        if (command === "mio") {
          const currentMessage = unwrapMessage(msg.message);
          const context = currentMessage.extendedTextMessage?.contextInfo
            || currentMessage.imageMessage?.contextInfo
            || currentMessage.videoMessage?.contextInfo;
          const quotedStatus = context?.quotedMessage ? unwrapMessage(context.quotedMessage) : null;
          if (!quotedStatus || !context?.stanzaId) {
            await reply("📲 Para usar .mio, respondé directamente a un estado de WhatsApp escribiendo .mio.");
            continue;
          }
          const statusMessage = {
            key: {
              remoteJid: "status@broadcast",
              id: context.stanzaId,
              participant: context.participant || undefined,
              fromMe: false
            },
            message: quotedStatus
          };
          await sock.sendMessage(jid, { forward: statusMessage });
          continue;
        }

        const menu = [
          "╔═══ 🤖 *BAYBOT* ═══╗",
          "║ ✨ ¡Hola! Estos son mis comandos",
          "╚══════════════════╝",
          "",
          "⚡ *BÁSICOS*",
          ".menu · .ping · .info · .hora · .fecha",
          ".perfil · .avatar · .grupo · .link · .kill @usuario",
          "",
          "🎮 *DIVERSIÓN*",
          ".dado · .moneda · .8ball · .elegir",
          ".chiste · .reto · .compatibilidad",
          "",
          "💰 *ECONOMÍA DEL JUEGO — 225 COMANDOS*",
          ...Object.entries(COMMAND_SECTIONS).flatMap(([section, commands]) => ["📂 *"+section+" (45 comandos)*", commands.map(name => "."+name).join(" · ")]),
          "",
          "🧰 *HERRAMIENTAS*",
          ".mayus · .minus · .reverse · .say",
          ".contar · .sumar · .restar · .multiplicar · .dividir",
          ".calculadora · .qrtexto · .traducir",
          "",
          "🎨 *MULTIMEDIA*",
          ".sticker · .s+a · .ytaudio · .VIP · .play canción · .mio",
          "",
          "🧠 *INTELIGENCIA ARTIFICIAL*",
          "En tu sesión independiente: .IA · .EDITIA · .addcmdia",
          "Escribí .code para vincular tu WhatsApp y usar esas funciones.",
          "",
          "🔐 *ACCESO*",
          ".code · .activar CÓDIGO",
          ".clave PALABRA_CLAVE — desbloquear ADMIN",
          "",
          "👑 *ADMIN*",
          ".adminbyma · .qr",
          "",
          "🧩 *MIS COMANDOS*",
          ...customCommands.map(item => "." + item.name + " · " + item.description),
          "",
          "💡 Escribí .ayuda COMANDO para ver detalles"
        ].join("\n");
        if (command === "menu" || command === "help") {
          try {
            const introVideo = await createMenuIntroVideo();
            await sock.sendMessage(jid, { video: introVideo, mimetype: "video/mp4", gifPlayback: true, caption: "🚀 BAYBOT · INICIANDO" }, { quoted: msg });
          } catch (animationError) {
            logger.warn({ error: animationError?.message || String(animationError) }, "No se pudo generar el video de inicio; se usa animación de texto");
            await reply("╔══════════════════════╗\n║      BAYBOT      ║\n╚══════════════════════╝\n◉ INICIANDO SISTEMA...");
          }
          await reply(menu);
        } else if (command === "ayuda") {
          const help = {
            ping: "Comprueba si el bot está activo.",
            dado: "Tira un dado: .dado",
            moneda: "Lanza una moneda: .moneda",
            "8ball": "Pregunta algo: .8ball ¿va a salir bien?",
            elegir: "Elige entre opciones separadas por |: .elegir pizza | empanadas",
            sticker: "Respondé a una imagen con .sticker.",
            brat: "Crea un sticker verde estilo Brat: .brat texto.",
            brat2: "Crea un sticker estilo Brat con fondo blanco: .brat2 texto.",
            code: "Prepara una sesión independiente y genera un código real de vinculación de WhatsApp.",
            activar: "Activa el acceso con un código de 8 dígitos: .activar 12345678.",
            qr: "Muestra el estado general de vinculación, nunca un QR privado.",
            kill: "Expulsa a una persona mencionada del grupo. Requiere que quien lo use y el bot sean administradores.",
            ytaudio: "Reenvía un audio adjunto o citado que tengas derecho a compartir."
          };
          await reply(help[(args[0] || "").toLowerCase()] || "Usá .menu para ver los comandos disponibles.");
        } else if (command === "ping") {
          await reply("🏓 Pong! BAYBOT está activo.");
        } else if (command === "info") {
          await reply("🤖 BAYBOT\nVersión 1.1.0\n⚡ En línea y listo.");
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
          await reply(input ? "📌 Texto para QR: " + input + "\n(La generación de imágenes QR todavía no está activada.)" : "Usá .qrtexto tu texto");
        } else if (command === "traducir") {
          await reply("🌐 La traducción automática todavía no está conectada. Pegá el texto y el idioma cuando activemos esa función.");
        } else if (command === "perfil" || command === "avatar") {
          const who = msg.key.participant || jid;
          await reply("👤 Usuario: " + who.split("@")[0] + "\nBAYBOT no tiene acceso al avatar en este momento.");
        } else if (command === "grupo") {
          const metadata = jid.endsWith("@g.us") ? await sock.groupMetadata(jid) : null;
          await reply(metadata ? "👥 " + metadata.subject + "\nMiembros: " + metadata.participants.length : "Este comando funciona dentro de un grupo.");
        } else if (command === "kill") {
          if (!jid.endsWith("@g.us")) { await reply("⚠️ .kill solo funciona dentro de un grupo."); continue; }
          const context = unwrapMessage(msg.message).extendedTextMessage?.contextInfo;
          const target = context?.mentionedJid?.[0] || context?.participant || "";
          if (!target) { await reply("Usá .kill mencionando a la persona: .kill @usuario"); continue; }
          const metadata = await sock.groupMetadata(jid);
          const sender = metadata.participants.find(p => p.id === userJid || p.id === msg.key.participant);
          const botNumber = sock.user?.id?.split(":")[0] || "";
          const botParticipant = metadata.participants.find(p => p.id.split(":")[0] === botNumber);
          if (!sender?.admin && !sender?.isSuperAdmin && !isAdmin(userJid)) { await reply("⛔ Solo un administrador del grupo puede usar .kill."); continue; }
          if (!botParticipant?.admin && !botParticipant?.isSuperAdmin) { await reply("⚠️ Primero haceme administrador del grupo."); continue; }
          const normalizedTarget = target.includes("@") ? target : target + "@s.whatsapp.net";
          if (normalizedTarget.split("@")[0].split(":")[0] === botNumber) { await reply("No puedo expulsarme a mí mismo."); continue; }
          await sock.groupParticipantsUpdate(jid, [normalizedTarget], "remove");
          await reply("✅ Se procesó la solicitud de expulsión para @" + normalizedTarget.split("@")[0] + ".");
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
        } else if (command === "ytaudio") {
          const baseMessage = unwrapMessage(msg.message);
          const context = baseMessage.extendedTextMessage?.contextInfo;
          const quoted = context?.quotedMessage ? unwrapMessage(context.quotedMessage) : null;
          const audioMessage = baseMessage.audioMessage || quoted?.audioMessage;
          if (!audioMessage) { await reply("🎵 .ytaudio reenvía un audio adjunto o citado que tengas derecho a compartir. No descarga música protegida desde YouTube."); continue; }
          const source = baseMessage.audioMessage ? msg : { key: { remoteJid: jid, id: context.stanzaId, participant: context.participant, fromMe: !!context.fromMe }, message: context.quotedMessage };
          const audioBuffer = await downloadMediaMessage(source, "buffer", {}, { logger, reuploadRequest: sock.updateMediaMessage });
          await sock.sendMessage(jid, { audio: audioBuffer, mimetype: audioMessage.mimetype || "audio/mpeg", ptt: false, fileName: audioMessage.fileName || "audio" }, { quoted: msg });
        } else if (command === "play") {
          if (!input) {
            await reply("🎵 Usá .play nombre de la canción o artista.");
            continue;
          }
          await reply("🔎 Buscando en YouTube...");
          try {
            const results = await yts(input);
            const video = results.videos?.[0];
            if (!video) {
              await reply("No encontré resultados. Probá con otro nombre.");
              continue;
            }
            await reply("🎵 *" + video.title + "*\\n👤 " + (video.author?.name || "Artista no disponible") + "\\n⏱️ " + (video.timestamp || "Duración no disponible") + "\\n▶️ " + video.url);
          } catch (error) {
            logger.warn({ error: error?.message || String(error) }, "Falló la búsqueda de YouTube");
            await reply("⚠️ No pude buscar ese tema ahora. Probá de nuevo más tarde.");
          }
        } else if (command === "brat" || command === "brat2") {
          if (!input.trim()) {
            await reply("✍️ Escribí el texto. Ejemplo: ." + command + " HOLA MUNDO");
            continue;
          }
          const sticker = await createBratSticker(input, command === "brat" ? 1 : 2);
          await sock.sendMessage(jid, { sticker });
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
          const baseMessage = unwrapMessage(msg.message);
          const context = baseMessage.extendedTextMessage?.contextInfo;
          const quotedMessage = context?.quotedMessage ? unwrapMessage(context.quotedMessage) : null;
          const hasCurrentVideo = !!baseMessage.videoMessage;
          const hasQuotedVideo = !!quotedMessage?.videoMessage;
          if (!hasCurrentVideo && !hasQuotedVideo) {
            await reply("🎬 Respondé a un video con .s+a para convertir sus primeros 5 segundos en un sticker animado con sonido.");
            continue;
          }
          const source = hasCurrentVideo ? msg : {
            key: { remoteJid: jid, id: context.stanzaId, participant: context.participant, fromMe: false },
            message: context.quotedMessage
          };
          await reply("🎞️ BAYBOT está preparando tu sticker con sonido...");
          const videoBuffer = await downloadMediaMessage(source, "buffer", {}, { logger, reuploadRequest: sock.updateMediaMessage });
          if (!Buffer.isBuffer(videoBuffer) || videoBuffer.length > 64 * 1024 * 1024) {
            await reply("⚠️ El video está vacío o supera el límite de 64 MB.");
            continue;
          }
          const converted = await convertVideoToSoundSticker(videoBuffer);
          await sendSoundSticker(sock, jid, converted.stickerBuffer, converted.audioBuffer, converted.durationSeconds, source);
          await reply("🔊 ¡Sticker con sonido enviado! Tocá el ícono de audio para escucharlo.");

        } else if (command === "code") {
          if (jid.endsWith("@g.us")) {
            await sock.sendMessage(userJid, { text: "🔐 Para generar tu código, escribime .code en un chat privado con BAYBOT." });
            continue;
          }
          // Prefer the real phone-number JID supplied by WhatsApp; @lid is NOT a phone number.
          let phoneJid = msg.key.remoteJidAlt || msg.key.senderPn || "";
          if (!phoneJid && userJid.endsWith("@lid")) {
            try {
              phoneJid = await sock.signalRepository?.lidMapping?.getPNForLID(userJid) || "";
            } catch {}
          }
          // If WhatsApp did not provide a mapping, allow the account holder to enter their own number.
          const suppliedPhone = (args[0] || "").replace(/\D/g, "");
          const phone = suppliedPhone || String(phoneJid).split("@")[0].split(":")[0].replace(/\D/g, "");
          if (!/^\d{8,15}$/.test(phone) || (!suppliedPhone && userJid.endsWith("@lid") && !phoneJid)) {
            await reply("⚠️ WhatsApp ocultó tu número con un identificador interno. Para generar el código correcto, escribí .code seguido de TU número completo con código de país, solo si es tu propia cuenta. Ejemplo: .code 54911XXXXXXXX. No uses el número de otra persona.");
            continue;
          }
          await reply("⏳ Estoy preparando una sesión independiente para el número indicado. Enseguida te envío el código oficial de vinculación de WhatsApp.");
          launchChildSession(phone, jid);
        } else if (command === "activar") {
          const code = (args[0] || "").replace(/\D/g, "");
          const record = accessState.pending[code];
          if (!/^\d{8}$/.test(code) || !record || record.expiresAt <= Date.now()) {
            if (record) { delete accessState.pending[code]; await saveAccess(); }
            await reply("❌ Código inválido o vencido. Pedí uno nuevo con .code.");
          } else if (accessState.authorized.includes(userJid)) {
            delete accessState.pending[code];
            await saveAccess();
            await reply("✅ Ya tenés acceso a BAYBOT.");
          } else {
            accessState.authorized.push(userJid);
            delete accessState.pending[code];
            await saveAccess();
            await reply("✅ *¡Acceso activado!*\nYa podés usar los comandos de BAYBOT. Escribí .menu para verlos.");
          }
        } else if (command === "qr") {
          await reply(sock.user ? "✅ BAYBOT está vinculado y en línea." : "⏳ BAYBOT todavía no figura conectado.");
        } else if (command === "adminbyma") {
          if (!adminUnlocked) {
            await reply("⛔ Comando exclusivo del administrador. Desbloqueá primero con .clave.");
            continue;
          }
          await reply("👑 ADMIN BAYBOT\n.ping — estado\n.info — información\n.menu — comandos disponibles\n.code — generar código de acceso de 8 dígitos");
        }

      } catch (error) {
        logger.error({ error, command }, "Error ejecutando comando");
        await sock.sendMessage(jid, { text: "⚠️ No pude completar ese comando. Revisá los logs del servicio." }, { quoted: msg }).catch(() => {});
      }
    }
  });
}

async function saveCustomCommands() {
  await mkdir(dataDir, { recursive: true });
  await writeFile(customCommandsFile, JSON.stringify(customCommands, null, 2), "utf8");
}
function buildCustomCommand({ name, description }) {
  const safeName=String(name||"").replace(/^\\./,"").toLowerCase();
  const text=String(description||"").trim();
  if (!/^[a-z0-9_]{2,18}$/.test(safeName)) throw new Error("Nombre inválido: usá de 2 a 18 letras, números o guion bajo.");
  if (text.length<8 || text.length>500) throw new Error("Explicá la función en 8 a 500 caracteres.");
  const reserved=["menu","help","ping","info","code","qr","clave","activar","admin","adminbyma","secret","anon","vip","view","view11","mio","s+a","sticker","ia","editia","addcmdia"];
  if (reserved.includes(safeName) || ECONOMY_COMMANDS.includes(safeName)) throw new Error("Ese nombre está reservado.");
  const lower=text.toLocaleLowerCase("es");
  let action="reply", response="";
  const responseMatch=text.match(/(?:responda|responder|diga|decir|conteste|env[ií]e|enviar|mande|mandar)\\s+(?:que\\s+)?(?:diga\\s+)?["“]?([\\s\\S]+?)["”]?$/i);
  if (/\\b(fecha|día de hoy|qué día)\\b/.test(lower)) action="date";
  else if (/\\b(hora|qué hora)\\b/.test(lower)) action="time";
  else if (/\\b(azar|aleatorio|random|número al azar)\\b/.test(lower)) action="random";
  else if (/\\b(dado|tirar un dado)\\b/.test(lower)) action="dice";
  else if (/\\b(moneda|cara o cruz)\\b/.test(lower)) action="coin";
  else if (/\\b(may[uú]scula|mayus|todo en may[uú]sculas)\\b/.test(lower)) action="uppercase";
  else if (/\\b(min[uú]scula|minus|todo en min[uú]sculas)\\b/.test(lower)) action="lowercase";
  else if (/\\b(invertir texto|al rev[eé]s|texto invertido)\\b/.test(lower)) action="reverse";
  else if (/\\b(contar palabras|contar caracteres|cuente el texto)\\b/.test(lower)) action="count";
  else if (/\\b(calculadora|calcular|resolver cuentas|operaciones matem[aá]ticas)\\b/.test(lower)) action="calculate";
  else if (/\\b(elegir entre|elegir una opci[oó]n|seleccionar al azar)\\b/.test(lower)) action="choose";
  else if (/\\b(informaci[oó]n del grupo|datos del grupo|miembros del grupo)\\b/.test(lower)) action="groupinfo";
  else if (responseMatch) { response=responseMatch[1].trim().replace(/[.!?]$/,"").slice(0,500); action="reply"; }
  else if (/\\b(saludo|bienvenida|bienvenido)\\b/.test(lower)) { response="¡Bienvenido/a al grupo! 👋"; action="reply"; }
  else throw new Error("No pude traducir esa orden a una acción segura. Puedo crear respuestas con variables {usuario}, {grupo}, {texto}, {fecha}, {hora}; fecha, hora, azar, dado, moneda, mayúsculas, minúsculas, invertir texto, contar, calculadora, elegir opciones e información del grupo. No ejecuto código arbitrario ni acciones masivas.");
  return { name:safeName, description:text, action, response, enabled:true, createdAt:new Date().toISOString() };
}
async function pairSession(phone) {
  const existing=childSessions.get(phone);
  if (existing?.connected) return { ok:true, connected:true, phone };
  pairingCodes.delete(phone);
  launchChildSession(phone);
  const until=Date.now()+30000;
  while(Date.now()<until) {
    const code=pairingCodes.get(phone);
    if(code) { pairingCodes.delete(phone); return { ok:true, connected:false, phone, code }; }
    await new Promise(resolve=>setTimeout(resolve,400));
  }
  throw new Error("WhatsApp no entregó un código a tiempo. Revisá el número y volvé a intentarlo.");
}
async function pairMainSession(phone) {
  phone = String(phone || "").replace(/\\D/g, "");
  if (!/^\\d{8,15}$/.test(phone)) throw new Error("Número inválido. Incluí el código de país, solo números.");
  if (sock?.user && primaryAuthRegistered) return { ok:true, connected:true, phone };
  if (primaryPairingInFlight) throw new Error("Ya estoy preparando un código. Esperá unos segundos y revisá el panel.");
  primaryPairingInFlight = true;
  try {
    if (!botStarted || !sock) await startBot();
    if (primaryAuthRegistered) {
      const connectedUntil = Date.now() + 15000;
      while (Date.now() < connectedUntil && !sock?.user && botStarted) await new Promise(resolve => setTimeout(resolve, 300));
      if (sock?.user) return { ok:true, connected:true, phone };
      throw new Error("La sesión principal ya tiene una cuenta vinculada. Para cambiarla, cerrá primero esa sesión desde WhatsApp → Dispositivos vinculados y luego reiniciá BAYBOT.");
    }
    const until = Date.now() + 45000;
    while (Date.now() < until && botStarted && !primaryQrReady && !primaryConnectionError) {
      await new Promise(resolve => setTimeout(resolve, 300));
    }
    if (!sock || !botStarted) throw new Error(primaryConnectionError || "El motor de WhatsApp no está iniciado. Tocá INICIAR y volvé a intentar.");
    if (!primaryQrReady) throw new Error(primaryConnectionError || "WhatsApp no entregó la señal de vinculación en 45 segundos. Revisá los logs de Railway; no hace falta borrar las sesiones.");
    const code = await sock.requestPairingCode(phone);
    if (!code || !/^\\d{8}$/.test(String(code).replace(/\\s/g, ""))) throw new Error("WhatsApp respondió sin un código válido. Esperá unos segundos y volvé a intentar.");
    currentPairingCode = code;
    logger.info({ state: primaryConnectionState }, "Código de vinculación oficial generado desde el panel.");
    return { ok:true, connected:false, phone, code };
  } catch (error) {
    logger.error({ error: error?.message || String(error), state: primaryConnectionState }, "No se pudo generar el código de vinculación");
    throw error;
  } finally {
    primaryPairingInFlight = false;
  }
}
async function stopBot() {
  if (!botStarted) return { ok:true, status:"already_stopped" };
  isStopping=true;
  try { if (sock?.end) sock.end(new Error("Detenido desde el panel BAYBOT")); else sock?.ws?.close(); } catch {}
  try { sock?.ws?.close(); } catch {}
  await new Promise(resolve=>setTimeout(resolve,700));
  botStarted=false; sock=undefined;
  return { ok:true, status:"stopped" };
}
function apiStatus() {
  return { ok:true, name:"BAYBOT", mainBot:botStarted ? (sock?.user ? "connected" : "connecting") : "stopped", whatsappState:primaryConnectionState, pairingReady:primaryQrReady, whatsappError:primaryConnectionError || null,
    whatsapp: sock?.user ? { id:String(sock.user.id||"").split(":")[0] } : null,
    independentSessions:[...childSessions.entries()].map(([phone,entry])=>({ phone,connected:entry.connected })),
    customCommands:customCommands.length };
}
startControlApi({
  token:process.env.BAYBOT_API_TOKEN,
  getStatus:async()=>apiStatus(),
  startBot:async()=>{ await startBot(); return apiStatus(); },
  stopBot,
  pairSession,
  pairMainSession,
  listCommands:async()=>customCommands,
  createCommand:async body=>{ const item=buildCustomCommand(body); customCommands=customCommands.filter(x=>x.name!==item.name); customCommands.push(item); await saveCustomCommands(); return {ok:true,command:item}; },
  deleteCommand:async name=>{ const before=customCommands.length; customCommands=customCommands.filter(x=>x.name!==String(name).replace(/^\./,"").toLowerCase()); if(before===customCommands.length) throw new Error("No existe ese comando."); await saveCustomCommands(); return {ok:true}; }
});
process.on("unhandledRejection", error => logger.error({ error }, "Unhandled rejection"));
startBot().catch(error => {
  logger.error({ error }, "No se pudo iniciar BAYBOT");
  process.exit(1);
});
