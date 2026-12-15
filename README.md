# BAYBOT

BAYBOT es la evolución del proyecto BOT 360: un bot de WhatsApp basado en Baileys, con comandos, economía de juego, herramientas multimedia y sesiones independientes.

## Estado del proyecto

- Motor de WhatsApp existente conservado.
- Identidad y mensajes visibles migrados a BAYBOT.
- Rama de trabajo: `baybot-migration`.
- La rama principal no se modifica durante esta migración.

## Próximas etapas

1. Panel web de administración adaptable a Android.
2. Aplicación Android instalable (APK) para iniciar/detener y administrar el bot.
3. API segura para vinculación y estado de sesiones.
4. Constructor de comandos asistido por IA: describe el comportamiento, revisa el comando generado y actívalo.
5. Pruebas de compatibilidad y despliegue.

## Desarrollo

Requiere Node.js 20 o superior.

```bash
npm install
npm start
```

Configura las variables de entorno según `.env.example`. No publiques credenciales, códigos de vinculación ni archivos de sesión.
