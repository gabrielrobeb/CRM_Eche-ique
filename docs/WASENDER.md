# WhatsApp con wasender.dev

El CRM se conecta a WhatsApp a través de [wasender.dev](https://wasender.dev): un servicio
que vincula un número normal escaneando un QR (como WhatsApp Web) y lo expone por HTTP.
No hay que desplegar nada aparte: el CRM llama a la API de WaSender para enviar y WaSender
llama al CRM por webhook cuando entra un mensaje.

> WaSender usa un cliente no oficial de WhatsApp. Usa un número dedicado y responde solo a
> quien escribe primero: el CRM nunca inicia conversaciones ni manda seguimientos por esta
> conexión.

## 1. Crear el número en WaSender

1. Crea una cuenta en https://app.wasender.dev (USD 4 por número al mes, 7 días de prueba).
2. Crea un canal (número). Copia el **token del canal** (`wsk_…`): se muestra una sola vez.

## 2. Configurar el webhook en WaSender

En el panel de WaSender, en el webhook del número:

- **URL**: `https://<dominio-del-crm>/api/webhooks/wasender`
- **Eventos**: `messages`
- Copia el **secreto de firma** del webhook. El CRM rechaza (401) todo lo que no venga firmado
  con él (`x-wasender-signature: sha256=<hex>`, HMAC-SHA256 del cuerpo).

## 3. Variables del CRM

| Variable | Valor |
|---|---|
| `WASENDER_TOKEN` | Token del canal (`wsk_…`). Da control total del número: trátalo como contraseña. |
| `WASENDER_WEBHOOK_SECRET` | Secreto de firma del webhook. |
| `WASENDER_API_URL` | Opcional. Por defecto `https://api.wasender.dev`. |

En Coolify van como variables de runtime. Reinicia la app después de cambiarlas.

## 4. Vincular el teléfono

Como administrador, en **Configuración → Canales → WhatsApp**, toca **Conectar con QR** y
escanéalo desde el teléfono (WhatsApp → Dispositivos vinculados → Vincular un dispositivo).
El QR se renueva solo cada ~20 s. Al conectar, el número aparece en la tarjeta.

**Desconectar** desvincula el teléfono en WaSender (el token sigue sirviendo para volver a
escanear). **Cambiar número** desvincula y muestra un QR nuevo; las conversaciones del número
anterior se conservan como historial.

## Cómo funciona

```
Cliente -> WhatsApp -> WaSender -> POST /api/webhooks/wasender (firma HMAC)
  -> src/lib/wasender/ingest.ts (contacto, conversación, mensaje, job del agente)
  -> agente -> deliverMessage -> conector wasender -> POST api.wasender.dev/messages/text
```

- Solo chats privados: grupos, estados y canales se descartan.
- Idempotencia: cada mensaje se guarda con `wasender:<numero>:<id>`. El eco de lo que envía el
  CRM trae el mismo id y no se duplica; lo que escribes desde el teléfono entra como saliente.
- Si WaSender no informa un número conectado, el webhook responde 503 y WaSender reintenta.
- El bot responde solo a textos nuevos, con el bot encendido, y no al historial anterior a
  encenderlo o a reactivar la conversación.
