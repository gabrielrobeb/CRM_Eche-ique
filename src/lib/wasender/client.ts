import "server-only";

/**
 * Cliente de wasender.dev (WhatsApp por QR como servicio). Cada número conectado tiene
 * su propio token de canal (`wsk_…`): con él se envía, se consulta el estado y se pide
 * el QR. La documentación oficial está en https://docs.wasender.dev.
 */

export type WasenderEstado =
  | "pending" | "connecting" | "connected" | "disconnected"
  | "hibernated" | "suspended" | "logged_out";

export interface WasenderStatus {
  /** Estado tal como lo informa `GET /health`. */
  estado: WasenderEstado;
  /** Número conectado, solo dígitos (sin `+` ni `@s.whatsapp.net`). */
  account: string | null;
}

const API_URL = "https://api.wasender.dev";

export function wasenderConfigured(): boolean {
  return Boolean(process.env.WASENDER_TOKEN && process.env.WASENDER_WEBHOOK_SECRET);
}

/** `hibernated` es una sesión sana estacionada: despierta sola con el próximo envío. */
export function estaConectado(estado: WasenderEstado): boolean {
  return estado === "connected" || estado === "hibernated";
}

/** "56911111111@s.whatsapp.net" o "56911111111" -> "56911111111". */
export function soloDigitos(id: string | null | undefined): string | null {
  const digits = id?.split("@")[0]?.split(":")[0]?.replace(/\D/g, "") ?? "";
  return digits.length >= 5 ? digits : null;
}

async function llamar(path: string, init: { method?: string; body?: unknown; accept?: string } = {}): Promise<Response> {
  const token = process.env.WASENDER_TOKEN;
  if (!token) throw new Error("La conexión con WaSender todavía no está configurada en el servidor.");
  const base = (process.env.WASENDER_API_URL || API_URL).replace(/\/$/, "");
  return fetch(`${base}${path}`, {
    method: init.method ?? (init.body === undefined ? "GET" : "POST"),
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: init.accept ?? "application/json",
      ...(init.body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    cache: "no-store",
    signal: AbortSignal.timeout(20_000),
  }).catch(() => {
    throw new Error("No se pudo contactar con WaSender. Revisa la conexión e intenta de nuevo.");
  });
}

async function mensajeDeError(response: Response): Promise<string> {
  const data = await response.json().catch(() => null) as { error?: { message?: string } } | null;
  if (response.status === 401) return "El token de WaSender no es válido o fue revocado.";
  if (response.status === 402) return "El número está pausado en WaSender (suscripción vencida).";
  if (response.status === 503) return "WhatsApp se está reconectando. Intenta de nuevo en unos segundos.";
  return data?.error?.message ?? `WaSender respondió ${response.status}.`;
}

export async function wasenderRequest<T>(path: string, body?: unknown, method?: string): Promise<T> {
  const response = await llamar(path, { body, method });
  if (!response.ok) throw new Error(await mensajeDeError(response));
  return response.json() as Promise<T>;
}

export async function obtenerEstado(): Promise<WasenderStatus> {
  const data = await wasenderRequest<{ status?: { text?: WasenderEstado }; user?: { id?: string } }>("/health");
  const estado = data.status?.text ?? "disconnected";
  return { estado, account: estaConectado(estado) ? soloDigitos(data.user?.id) : null };
}

/** PNG del QR en base64, o null si el número ya está conectado (409). */
export async function obtenerQr(): Promise<string | null> {
  const response = await llamar("/users/login/image?size=300", { accept: "image/png" });
  if (response.status === 409) return null;
  if (!response.ok) throw new Error(await mensajeDeError(response));
  return Buffer.from(await response.arrayBuffer()).toString("base64");
}

/** Descarga un archivo recibido (`GET /media/{id}`). */
export async function descargarMedia(id: string): Promise<Uint8Array> {
  const response = await llamar(`/media/${encodeURIComponent(id)}`, { accept: "*/*" });
  if (!response.ok) throw new Error(await mensajeDeError(response));
  return new Uint8Array(await response.arrayBuffer());
}

export async function desvincular(): Promise<void> {
  const response = await llamar("/users/logout", { method: "POST" });
  // 409: ya estaba desvinculado, que es lo que se pedía.
  if (!response.ok && response.status !== 409) throw new Error(await mensajeDeError(response));
}
