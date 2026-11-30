import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";

/**
 * Formato de los webhooks de wasender.dev (compatible con whapi.cloud):
 * `{ "messages": [ { id, type, chat_id, from, from_me, from_name, timestamp, text: { body } } ],
 *    "event": { "type": "messages", "event": "post" }, "channel_id": "…" }`.
 *
 * Se valida mensaje por mensaje: uno con forma inesperada se descarta sin tirar el resto.
 */
export const webhookSchema = z.object({
  messages: z.array(z.unknown()).optional(),
  event: z.object({ type: z.string().optional(), event: z.string().optional() }).optional(),
}).passthrough();
export type WasenderWebhook = z.infer<typeof webhookSchema>;

const media = z.object({ caption: z.string().optional() }).passthrough().optional();
const mensajeSchema = z.object({
  id: z.string().min(1).max(200),
  type: z.string(),
  chat_id: z.string(),
  from: z.string().optional(),
  from_me: z.boolean(),
  from_name: z.string().optional(),
  chat_name: z.string().optional(),
  phone: z.string().optional(),
  timestamp: z.number().int().positive(),
  text: z.object({ body: z.string().optional() }).passthrough().optional(),
  link_preview: z.object({ body: z.string().optional() }).passthrough().optional(),
  image: media, video: media, gif: media, document: media,
}).passthrough();

export type TipoMensaje = "text" | "image" | "audio" | "video" | "document" | "sticker" | "other";

export interface WasenderMessage {
  id: string;
  /** Chat privado: `<numero>@s.whatsapp.net` o `<id>@lid`. */
  chat: string;
  phone: string | null;
  name: string;
  text: string;
  type: TipoMensaje;
  fromMe: boolean;
  timestamp: number;
}

/** Solo chats privados: fuera grupos (@g.us), estados (status@broadcast) y canales. */
const CHAT_PRIVADO = /^\d{5,30}@(s\.whatsapp\.net|c\.us|lid)$/;

const TIPOS: Record<string, TipoMensaje> = {
  text: "text", link_preview: "text",
  image: "image", video: "video", gif: "video",
  audio: "audio", voice: "audio",
  document: "document", sticker: "sticker",
};

export function normalizarMensaje(raw: unknown): WasenderMessage | null {
  const parsed = mensajeSchema.safeParse(raw);
  if (!parsed.success) return null;
  const m = parsed.data;
  const chat = m.chat_id.replace(/@c\.us$/, "@s.whatsapp.net");
  if (!CHAT_PRIVADO.test(chat)) return null;
  const type = TIPOS[m.type] ?? "other";
  const text = (m.text?.body ?? m.link_preview?.body ?? m.image?.caption ?? m.video?.caption
    ?? m.gif?.caption ?? m.document?.caption ?? "").slice(0, 65536);
  const phoneFromChat = chat.endsWith("@s.whatsapp.net") ? chat.split("@")[0] : null;
  const phoneField = m.phone?.replace(/\D/g, "") || null;
  return {
    id: m.id, chat,
    phone: phoneFromChat ?? (phoneField && phoneField.length >= 5 ? phoneField : null),
    name: (m.from_me ? "" : m.from_name ?? m.chat_name ?? "").slice(0, 256),
    text, type, fromMe: m.from_me, timestamp: m.timestamp,
  };
}

/** Los eventos que no son mensajes nuevos (recibos, ediciones) no entran a la bandeja. */
export function esEventoDeMensajes(payload: WasenderWebhook): boolean {
  const { type, event } = payload.event ?? {};
  return (!type || type === "messages") && (!event || event === "post");
}

/**
 * `x-wasender-signature: sha256=<hex>`, HMAC-SHA256 del cuerpo CRUDO con el secreto del
 * webhook (Panel de WaSender -> webhook del número). Re-serializar el JSON rompe la firma.
 */
export function verifyWasenderSignature(body: string, headers: Headers, secret = process.env.WASENDER_WEBHOOK_SECRET): boolean {
  if (!secret) return false;
  const header = (headers.get("x-wasender-signature") ?? "").trim().replace(/^sha256=/i, "").toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(header)) return false;
  const expected = createHmac("sha256", secret).update(body).digest();
  return timingSafeEqual(expected, Buffer.from(header, "hex"));
}

/** Clave de idempotencia: el eco de un envío propio trae el mismo id y se deduplica. */
export function wasenderMessageId(account: string, id: string): string {
  return `wasender:${account}:${id}`;
}
