# BOT-360

Bot de WhatsApp basado en Baileys. Incluye comandos, stickers normales y stickers con sonido mediante un formato no oficial.

## Comandos
- .menu, .ping, .info
- .sticker: responde a una imagen para convertirla en sticker WebP.
- .s+a: informa sobre stickers con sonido. El formato combinado no tiene una API pública estable en Baileys, así que no se simula el envío.
- .code y .qr: muestran el estado de vinculación. La primera vinculación se inicia al arrancar el servicio: configura PAIRING_NUMBER y revisa los logs privados de Railway para obtener el código de ocho dígitos. Sin ese número, se mostrará un QR.
- .adminbyma: menú privado para los números indicados en ADMIN_NUMBERS.

## Configuración
En Railway configura ADMIN_NUMBERS con el número administrador en formato internacional, solo dígitos. Para vincular por código, configura PAIRING_NUMBER con el número que vas a vincular.

Railway debe ejecutar npm start. Monta un volumen persistente en /app/auth_info para conservar la sesión. No compartas los logs ni la carpeta auth_info: contienen información privada de acceso.
