# WhatsApp por QR

Bridge propio con whatsmeow. Una sesión de WhatsApp por instancia del CRM. El administrador administra la sesión en **Configuración → Canales → WhatsApp por QR**: conectar, consultar estado, desconectar o cambiar de número. El QR se genera dentro del bridge, nunca con un servicio externo.

## Despliegue con Docker Compose

1. Aplicar las migraciones del CRM: `npm run db:migrar` (incluye el índice de identidad por número).
2. Configurar en `.env`:

   ```dotenv
   WHATSMEOW_BRIDGE_SECRET=una-clave-aleatoria-de-al-menos-32-caracteres
   ```

   Generar la clave con `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`.
3. Ejecutar `docker compose up -d --build`. El compose conecta ambos servicios por la red interna, sin publicar el puerto del bridge.
4. Abrir Configuración → Canales, pulsar **Conectar con QR** y escanear desde WhatsApp → Dispositivos vinculados → Vincular un dispositivo.

La sesión y la cola de mensajes viven en el volumen `whatsmeow_data`. Reiniciar o reconstruir conserva la sesión; no ejecutar `docker compose down -v` para un reinicio normal.

## Fuera de Docker

Requiere Go 1.27 o posterior. En el CRM configurar `WHATSMEOW_BRIDGE_URL=http://127.0.0.1:8080` y `WHATSMEOW_BRIDGE_SECRET`. En el proceso del bridge configurar el mismo secreto y:

```dotenv
WHATSMEOW_WEBHOOK_URL=http://127.0.0.1:3000/api/webhooks/whatsmeow
WHATSMEOW_DATA_DIR=./data
WHATSMEOW_LISTEN=127.0.0.1:8080
```

Desde esta carpeta: `go run .`. Mantener el proceso con un supervisor y almacenamiento persistente. Si el CRM está alojado en Vercel, el bridge requiere otro servidor persistente y una URL HTTPS protegida con el secreto. `WHATSMEOW_WEBHOOK_URL` debe ser alcanzable desde el bridge. Nunca exponerlo sin autenticación.

## Alcance

- Respuestas de texto a mensajes privados nuevos. Sin grupos, campañas, plantillas ni seguimientos automáticos.
- Mensajes multimedia aparecen como tipo/caption en la bandeja; esta primera versión no descarga adjuntos ni responde automáticamente a audios, imágenes o documentos.
- Los números nuevos pueden escribir. El bridge solo permite enviar a chats que escribieron primero, dentro de la misma cuenta.
- El bot se enciende/apaga con la configuración existente de Agente de IA para WhatsApp y se pausa por conversación. Apagarlo mantiene la recepción; los mensajes recibidos mientras está apagado no disparan una respuesta al reactivarlo. No hay reactivación por inactividad para este conector.
- Cambiar de número cierra la sesión anterior antes de generar otro QR. Los hilos anteriores conservan su cuenta: no se envían desde el nuevo número. Volver a vincular el mismo número recupera sus hilos.
- El bridge firma los webhooks y conserva una cola SQLite con reintentos hasta que el CRM confirma la persistencia. El CRM deduplica por cuenta e ID de mensaje. El worker habitual del CRM debe seguir configurado para recuperar jobs pendientes si se interrumpe el proceso.
- Los proveedores anteriores están retirados. Sus historiales permanecen en la base y no se reutilizan para enviar desde el número nuevo.
- Solo administradores pueden ver el QR y administrar la conexión.

Whatsmeow usa el protocolo no oficial de WhatsApp Web. Requiere mantener actualizada la librería y puede sufrir desconexiones o restricciones. Probar con un número secundario antes de usar el principal.

## Verificación

`go test ./...` y `go build .`. Para validación real: escanear QR, enviar un texto desde otro teléfono, confirmar una respuesta; apagar bot, enviar otro mensaje y comprobar que solo aparece en la bandeja; reactivar y comprobar que no responde al pendiente; enviar uno nuevo y confirmar respuesta. Repetir con pausa individual, reinicio del bridge, desconexión y cambio de número. Estas pruebas necesitan acceso a los teléfonos y no se simulan como una vinculación exitosa.
