-- Solo cambia los valores por defecto de filas nuevas. No borra ni migra historiales.
ALTER TABLE public.channel_accounts ALTER COLUMN provider SET DEFAULT 'whatsmeow';
ALTER TABLE public.conversations ALTER COLUMN provider SET DEFAULT 'whatsmeow';
ALTER TABLE public.webhook_events ALTER COLUMN provider SET DEFAULT 'whatsmeow';
