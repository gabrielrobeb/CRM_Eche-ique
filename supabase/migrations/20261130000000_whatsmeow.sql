-- Identidad estable por número: conserva el historial al cambiar la conexión.
CREATE UNIQUE INDEX IF NOT EXISTS channel_accounts_tenant_provider_external_key
ON public.channel_accounts (tenant_id, provider, external_ref);
