import "server-only";

export interface BridgeStatus {
  state: "disconnected" | "connecting" | "qr" | "connected";
  account: string | null;
  qr: string | null;
  qrExpiresAt: number | null;
}

export function bridgeConfigured(): boolean {
  return Boolean(process.env.WHATSMEOW_BRIDGE_URL && process.env.WHATSMEOW_BRIDGE_SECRET);
}

export async function bridgeRequest<T>(path: string, body?: unknown): Promise<T> {
  if (!bridgeConfigured()) throw new Error("La conexión por QR todavía no está preparada en el servidor.");
  const response = await fetch(`${process.env.WHATSMEOW_BRIDGE_URL!.replace(/\/$/, "")}${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      Authorization: `Bearer ${process.env.WHATSMEOW_BRIDGE_SECRET}`,
      "Content-Type": "application/json",
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    cache: "no-store",
    signal: AbortSignal.timeout(20_000),
  }).catch(() => { throw new Error("No se pudo contactar con el servicio de WhatsApp. Vuelve a consultar o revisa que esté encendido."); });
  if (!response.ok) {
    const result = await response.json().catch(() => null);
    throw new Error(result?.error ?? "No se pudo contactar con WhatsApp. Revisa la conexión e intenta de nuevo.");
  }
  return response.json() as Promise<T>;
}
