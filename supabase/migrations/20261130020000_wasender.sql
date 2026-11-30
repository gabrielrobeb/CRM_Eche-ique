-- WhatsApp pasa a conectarse por wasender.dev. Solo cambia los valores por defecto de
-- filas nuevas: las conversaciones anteriores conservan su proveedor como historial.
ALTER TABLE public.channel_accounts ALTER COLUMN provider SET DEFAULT 'wasender';
ALTER TABLE public.conversations ALTER COLUMN provider SET DEFAULT 'wasender';
ALTER TABLE public.webhook_events ALTER COLUMN provider SET DEFAULT 'wasender';
