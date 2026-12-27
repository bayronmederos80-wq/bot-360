# BOT-360

Bot de WhatsApp basado en Baileys. Incluye vinculación por código, comandos de grupo y stickers.

## Comandos principales

- `.menu`: muestra el menú.
- `.code`: prepara una sesión independiente y envía un código real de vinculación. Usalo solo con tu propio número de WhatsApp; no compartas el código.
- `.s+a`: respondé a un video o enviá uno con el comando para crear un sticker animado con sonido (primeros 5 segundos).
- `.kill @usuario`: expulsa a la persona mencionada del grupo. Solo funciona si quien ejecuta el comando es administrador y el bot también tiene permisos de administrador.
- `.ytaudio`: reenvía como audio un archivo de audio adjunto o citado que tengas derecho a compartir. No descarga canciones protegidas desde YouTube.
- `.play nombre`: busca una canción/video y devuelve información y enlace; no descarga audio.
- `.sticker`: respondé a una imagen para convertirla en sticker.

## Configuración

En Railway ejecutá `npm start` y configurá `ADMIN_NUMBERS` con el número administrador en formato internacional, solo dígitos. Para la vinculación inicial por código, configurá `PAIRING_NUMBER` con el número de tu propia cuenta.

Montá un volumen persistente en `/data` para conservar las credenciales y datos. No compartas los logs ni las carpetas de sesión: contienen información privada de acceso.
