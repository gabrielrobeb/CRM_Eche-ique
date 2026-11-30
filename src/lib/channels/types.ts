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

/**
 * Horas desde el último mensaje del cliente en las que se le puede escribir sin que lo
 * haya pedido. WhatsApp por QR no lo exige técnicamente, pero escribir a quien no habló
 * hace mucho es lo que hace que WhatsApp restrinja un número: los seguimientos lo respetan.
 */
const VENTANA_HORAS = 24;

/** true si ya pasaron más horas que la ventana desde el último mensaje entrante. */
export function isOutsideFreeFormWindow(
  _channel: Channel,
  lastInboundAt: Date | string | null | undefined,
  now: Date = new Date()
): boolean {
  if (!lastInboundAt) return true;
  const last = new Date(lastInboundAt).getTime();
  if (Number.isNaN(last)) return true;
  return now.getTime() - last > VENTANA_HORAS * 60 * 60 * 1000;
}
