# BAYBOT

BAYBOT is the evolution of BOT 360: a WhatsApp bot based on Baileys, with a persistent data volume, independent sessions, economy game commands and media utilities.

## Android app

The Android app is in `android/`. It connects to the authenticated control API over HTTPS and provides:
- Start/stop control for the main bot process.
- WhatsApp pairing for an independent session using the official phone-number pairing code.
- Create/list/delete custom commands.
- Command descriptions in Spanish, translated by a restricted local interpreter into supported actions (reply, date, time, random). It does not execute arbitrary code.

## Control API

The HTTP API is implemented in `control-api.js` and shares the bot process/port.

Set these Railway service variables:
- `BAYBOT_API_TOKEN`: private random token of at least 32 characters.
- `DATA_DIR=/data`: persistent storage directory (the existing volume is mounted there).
- `PORT`: supplied automatically by Railway.

Authenticated endpoints use `Authorization: Bearer <BAYBOT_API_TOKEN>`:
- `GET /health`
- `GET /api/status`
- `POST /api/bot/start`
- `POST /api/bot/stop`
- `POST /api/bot/pair` with `{"phone":"54911..."}` to relink the main bot session.
- `POST /api/sessions/pair` with `{"phone":"54911..."}` to create an independent session.
- `GET /api/commands`
- `POST /api/commands` with `{"name":".saludo","description":"..."}`
- `DELETE /api/commands/<name>`

The local command interpreter supports reply text, date, time, random number and predefined greetings. It rejects unsupported requests instead of executing generated code. A full natural-language AI model needs a separately configured provider/API key; no such key is included in this repository.

## Build the APK

GitHub Actions builds a debug APK on pushes to `baybot-migration` and validates JavaScript syntax. Download the `BAYBOT-Android-debug` artifact from the Actions run. Debug APKs are for testing, not Play Store release signing.

## Server

Requires Node.js 20 or newer.

```bash
npm install
npm start
```

The original `main` branch is preserved. Migration and testing take place on `baybot-migration`.
