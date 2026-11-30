/** Canal identifica la red; proveedor identifica el transporte. Esta instancia solo usa
 * WhatsApp (via wasender.dev); el simulador es el transporte interno de pruebas. */

export const CHANNELS = ["whatsapp"] as const;
export type Channel = (typeof CHANNELS)[number];
export const ACTIVE_CHANNELS: readonly Channel[] = CHANNELS;

export const PROVIDERS = ["wasender", "simulador"] as const;
export type Provider = (typeof PROVIDERS)[number];

export const CHANNEL_LABELS: Record<Channel, string> = {
  whatsapp: "WhatsApp",
};

export function isChannel(value: unknown): value is Channel {
  return (
    typeof value === "string" && (CHANNELS as readonly string[]).includes(value)
  );
}

export function isProvider(value: unknown): value is Provider {
  return (
    typeof value === "string" &&
    (PROVIDERS as readonly string[]).includes(value)
  );
}

