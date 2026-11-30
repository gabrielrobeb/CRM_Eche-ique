import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";

const jid = z.string().regex(/^\d+@(s\.whatsapp\.net|lid)$/);
export const bridgeEventSchema = z.object({
  event: z.literal("message"),
  account: z.string().regex(/^\d+@s\.whatsapp\.net$/),
  id: z.string().min(1).max(200),
  chat: jid,
  phone: z.string().regex(/^\d{5,20}$/).nullable(),
  name: z.string().max(256),
  text: z.string().max(65536),
  type: z.enum(["text", "image", "audio", "video", "document", "sticker", "other"]),
  fromMe: z.boolean(),
  timestamp: z.number().int().positive(),
});
export type BridgeEvent = z.infer<typeof bridgeEventSchema>;

export function verifyBridgeSignature(body: string, headers: Headers, secret = process.env.WHATSMEOW_BRIDGE_SECRET): boolean {
  if (!secret) return false;
  const stamp = headers.get("x-bridge-timestamp") ?? "";
  if (!/^\d+$/.test(stamp) || Math.abs(Date.now() / 1000 - Number(stamp)) > 300) return false;
  const signature = headers.get("x-bridge-signature") ?? "";
  if (!/^[a-f0-9]{64}$/.test(signature)) return false;
  const expected = createHmac("sha256", secret).update(`${stamp}.${body}`).digest();
  return timingSafeEqual(expected, Buffer.from(signature, "hex"));
}

export function bridgeMessageId(account: string, id: string): string {
  return `whatsmeow:${account}:${id}`;
}
