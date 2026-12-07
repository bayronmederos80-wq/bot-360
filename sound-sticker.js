import { createCipheriv, createHash, createHmac, timingSafeEqual } from "node:crypto";
import {
  getMediaKeys,
  generateWAMessageFromContent,
  prepareWAMessageMedia,
  proto
} from "@whiskeysockets/baileys";

const SOUND_MARK = Symbol.for("bayron-bot.sound-sticker");
const SOUND_WRAPPER_FIELD = 134;
const STICKER_FIELD = 26;
const AUDIO_FIELD = 26;

function varint(value) {
  const bytes = [];
  do {
    let byte = value % 128;
    value = Math.floor(value / 128);
    if (value) byte |= 0x80;
    bytes.push(byte);
  } while (value);
  return Buffer.from(bytes);
}

function lengthField(field, payload) {
  return Buffer.concat([varint(field * 8 + 2), varint(payload.length), payload]);
}

function buildSoundWrapper(sticker, audio) {
  const stickerBytes = Buffer.concat([
    proto.Message.StickerMessage.encode(sticker).finish(),
    lengthField(AUDIO_FIELD, proto.Message.AudioMessage.encode(audio).finish())
  ]);
  const innerMessage = lengthField(STICKER_FIELD, stickerBytes);
  return lengthField(1, innerMessage);
}

let encoderInstalled = false;

function installSoundStickerEncoder() {
  if (encoderInstalled) return;
  const originalEncode = proto.Message.encode;
  proto.Message.encode = function (message, writer) {
    const wrapper = message?.[SOUND_MARK];
    if (!wrapper) return originalEncode.call(proto.Message, message, writer);
    const { stickerMessage: visibleStickerOnly, ...rest } = message;
    const out = originalEncode.call(proto.Message, rest, writer);
    out.uint32(SOUND_WRAPPER_FIELD * 8 + 2).bytes(wrapper);
    return out;
  };
  encoderInstalled = true;
}

async function createStreamingSidecar(audio, mediaKey, fileEncSha256) {
  const { iv, cipherKey, macKey } = await getMediaKeys(Buffer.from(mediaKey), "audio");
  if (!iv || !cipherKey || !macKey) throw new Error("No se pudieron derivar las claves del audio.");
  const cipher = createCipheriv("aes-256-cbc", cipherKey, iv);
  const encrypted = Buffer.concat([cipher.update(audio), cipher.final()]);
  const mac = createHmac("sha256", macKey).update(iv).update(encrypted).digest().subarray(0, 10);
  const hash = createHash("sha256").update(encrypted).update(mac).digest();
  if (!fileEncSha256 || hash.length !== fileEncSha256.length || !timingSafeEqual(hash, Buffer.from(fileEncSha256))) {
    throw new Error("La comprobación del audio cifrado no coincide.");
  }
  const parts = [];
  for (let start = 0; start < encrypted.length; start += 64 * 1024) {
    const previous = start === 0 ? iv : encrypted.subarray(start - 16, start);
    const chunk = encrypted.subarray(start, start + 64 * 1024);
    parts.push(createHmac("sha256", macKey).update(previous).update(chunk).digest().subarray(0, 10));
  }
  return Buffer.concat(parts);
}

async function uploadStickerAudio(sock, audio, durationSeconds) {
  const prepared = await prepareWAMessageMedia(
    { audio, mimetype: "audio/ogg; codecs=opus", seconds: durationSeconds },
    { upload: sock.waUploadToServer, mediaUploadTimeoutMs: 60000 }
  );
  const audioMessage = prepared.audioMessage;
  if (!audioMessage?.mediaKey || !audioMessage.fileEncSha256) {
    throw new Error("No se pudo preparar el audio para el sticker.");
  }
  audioMessage.seconds = durationSeconds;
  audioMessage.streamingSidecar = await createStreamingSidecar(audio, audioMessage.mediaKey, audioMessage.fileEncSha256);
  return audioMessage;
}

export async function sendSoundSticker(sock, jid, stickerBuffer, audioBuffer, durationSeconds, quotedMessage) {
  if (!sock.user?.id) throw new Error("El bot todavía no está conectado.");
  const uploadOptions = { upload: sock.waUploadToServer, mediaUploadTimeoutMs: 60000 };
  const [visual, audioMessage] = await Promise.all([
    prepareWAMessageMedia(
      { sticker: stickerBuffer, isAnimated: true, width: 512, height: 512 },
      uploadOptions
    ),
    uploadStickerAudio(sock, audioBuffer, durationSeconds)
  ]);
  if (!visual.stickerMessage) throw new Error("No se pudo preparar la animación.");
  visual.stickerMessage.isAnimated = true;

  const generated = generateWAMessageFromContent(jid, visual, {
    userJid: sock.user.id,
    quoted: quotedMessage
  });
  const content = generated.message;
  if (!content?.stickerMessage || !generated.key?.id) throw new Error("No se pudo construir el sticker.");
  content.stickerMessage.isAnimated = true;
  content[SOUND_MARK] = buildSoundWrapper(content.stickerMessage, audioMessage);

  installSoundStickerEncoder();
  await sock.relayMessage(jid, content, { messageId: generated.key.id });
  return generated.key.id;
}
