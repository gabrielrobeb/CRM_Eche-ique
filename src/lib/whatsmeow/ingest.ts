import "server-only";
import { db } from "@/db";
import { contacts } from "@/db/schema";
import { eq } from "drizzle-orm";
import { findOrCreateContactByIdentity, ingestMessage, upsertConversation } from "@/lib/channels/ingest";
import { getAgentConfig } from "@/lib/agent/config";
import { bridgeMessageId, type BridgeEvent } from "./protocol";
import { bridgeRequest, type BridgeStatus } from "./client";
import { syncBridgeAccount } from "./accounts";

export async function ingestBridgeEvent(event: BridgeEvent): Promise<string[]> {
  const status = await bridgeRequest<BridgeStatus>("/status");
  // Un reintento del número anterior no puede activar una respuesta desde el nuevo.
  if (status.state !== "connected" || status.account !== event.account) return [];
  const account = await syncBridgeAccount(status);
  if (!account) return [];
  const identity = event.phone ?? event.chat;
  const contactId = await findOrCreateContactByIdentity({
    tenantId: account.tenantId, channel: "whatsapp", externalId: identity,
    name: event.fromMe ? null : event.name, handle: event.chat,
  });
  const conv = await upsertConversation({
    tenantId: account.tenantId, contactId, accountId: account.id,
    channel: "whatsapp", provider: "whatsmeow",
    externalId: `${event.account}:${event.chat}`, participantId: event.phone,
    participantHandle: event.chat, participantName: event.fromMe ? null : event.name,
  });
  const [contact] = await db.select({ aiEnabled: contacts.aiEnabled, needsHuman: contacts.needsHuman })
    .from(contacts).where(eq(contacts.id, contactId)).limit(1);
  const config = await getAgentConfig("whatsapp");
  const metadata = conv.metadata as { qrReplyAfter?: string } | null;
  const replyAfter = metadata?.qrReplyAfter ? new Date(metadata.qrReplyAfter).getTime() : 0;
  const enabled = config.enabled && (!config.updatedAt || event.timestamp >= Math.floor(config.updatedAt.getTime() / 1000))
    && (!replyAfter || event.timestamp >= Math.floor(replyAfter / 1000));
  const result = await ingestMessage({
    conversation: conv, direction: event.fromMe ? "out" : "in",
    externalId: bridgeMessageId(event.account, event.id),
    body: event.text || `[${event.type}]`, type: event.type,
    sentAt: new Date(event.timestamp * 1000),
    enqueueAgent: !event.fromMe && event.type === "text" && enabled && Boolean(contact?.aiEnabled)
      && !contact?.needsHuman && conv.aiEnabled && !conv.needsHuman,
  });
  return result.jobId ? [result.jobId] : [];
}
