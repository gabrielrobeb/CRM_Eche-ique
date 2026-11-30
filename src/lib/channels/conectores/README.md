# Conectores

WhatsApp via wasender.dev (`wasender.ts`) es el único transporte real. `simulador.ts` conserva las pruebas internas sin enviar mensajes externos.

- La salida siempre pasa por `deliverMessage` y persiste el resultado en el hilo.
- WaSender entrega webhooks firmados (`x-wasender-signature`) en `/api/webhooks/wasender` y reintenta los que no reciben 2xx.
- La ingesta solo acepta chats privados, deduplica mensajes y solo encola una respuesta si el bot está activo.
- Configuración → Canales permite vincular por QR, consultar estado, desconectar y cambiar número.
- Los proveedores anteriores no están registrados: sus conversaciones se conservan como historial, sin posibilidad de envío.

Configuración, secretos y operación: [WhatsApp con WaSender](../../../../docs/WASENDER.md).
