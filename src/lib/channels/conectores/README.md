# Conectores

WhatsApp por QR (`whatsmeow.ts`) es el único transporte real. `simulador.ts` conserva las pruebas internas sin enviar mensajes externos.

- La salida siempre pasa por `deliverMessage` y persiste el resultado en el hilo.
- El bridge recibe chats privados y entrega webhooks firmados en `/api/webhooks/whatsmeow`; conserva su propia cola persistente de reintentos.
- La ingesta deduplica mensajes y solo encola una respuesta si el bot está activo.
- Configuración → Canales permite vincular por QR, consultar estado, desconectar y cambiar número.
- Los proveedores anteriores no están registrados: sus conversaciones se conservan como historial, sin posibilidad de envío.

Despliegue, secretos y operación: [bridge de WhatsApp](../../../../services/whatsmeow/README.md).
