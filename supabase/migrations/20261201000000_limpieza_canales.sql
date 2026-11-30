-- Esta instancia solo usa WhatsApp por wasender.dev. Se retiran las tablas y columnas de
-- los proveedores anteriores (Meta Cloud API, Zernio) y de las plantillas de WhatsApp,
-- que ningun codigo usa ya.
--
-- APLICAR DESPUES de desplegar la version que la trae: la version anterior todavia
-- escribe template_name y to_phone al enviar, y fallaria si las columnas ya no estan.
-- La version nueva funciona con o sin estas columnas.

DROP TABLE IF EXISTS public.whatsapp_templates;
DROP TABLE IF EXISTS public.whatsapp_accounts;
DROP TABLE IF EXISTS public.webhook_events;

ALTER TABLE public.channel_accounts DROP COLUMN IF EXISTS zernio_account_id;
ALTER TABLE public.channel_accounts DROP COLUMN IF EXISTS zernio_profile_id;

ALTER TABLE public.messages DROP COLUMN IF EXISTS meta_message_id;
ALTER TABLE public.messages DROP COLUMN IF EXISTS template_name;
ALTER TABLE public.messages DROP COLUMN IF EXISTS from_phone;
ALTER TABLE public.messages DROP COLUMN IF EXISTS to_phone;
ALTER TABLE public.messages ALTER COLUMN provider SET DEFAULT 'wasender';

-- Configuraciones del agente de canales que ya no existen.
DELETE FROM public.agent_configs WHERE channel <> 'whatsapp';

-- Seguimiento automatico de agenda retirado: el agente solo entrega el enlace.
DROP TABLE IF EXISTS public.booking_followups;
