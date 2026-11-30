import "server-only";
import { db } from "@/db";
import { contacts } from "@/db/schema";
import { eq } from "drizzle-orm";
import { findOrCreateContactByIdentity, ingestMessage, upsertConversation } from "@/lib/channels/ingest";
import { getAgentConfig } from "@/lib/agent/config";
import { wasenderMessageId, type WasenderMessage } from "./protocol";
import { obtenerEstado } from "./client";
import { syncWasenderAccount } from "./accounts";

/**
 * Persiste los mensajes de un webhook y devuelve los jobs del agente a disparar.
 * Si WaSender no informa un número conectado lanza error: la ruta responde 503 y
 * WaSender reintenta, en vez de perder el mensaje durante una reconexión.
 */
export async function ingestWasenderMessages(mensajes: WasenderMessage[]): Promise<string[]> {
  if (mensajes.length === 0) return [];
  const status = await obtenerEstado();
  const account = await syncWasenderAccount(status);
  if (!account || !status.account) throw new Error("WaSender no informa un número conectado.");
  const config = await getAgentConfig("whatsapp");
  const jobs: string[] = [];

  for (const event of mensajes) {
    const identity = event.phone ?? event.chat;
    const contactId = await findOrCreateContactByIdentity({
      tenantId: account.tenantId, channel: "whatsapp", externalId: identity,
      name: event.fromMe ? null : event.name || null, handle: event.chat,
    });
    const conv = await upsertConversation({
      tenantId: account.tenantId, contactId, accountId: account.id,
      channel: "whatsapp", provider: "wasender",
      externalId: `${status.account}:${event.chat}`, participantId: event.phone,
      participantHandle: event.chat, participantName: event.fromMe ? null : event.name || null,
    });
    const [contact] = await db.select({ aiEnabled: contacts.aiEnabled, needsHuman: contacts.needsHuman })
      .from(contacts).where(eq(contacts.id, contactId)).limit(1);
    const metadata = conv.metadata as { qrReplyAfter?: string } | null;
    const replyAfter = metadata?.qrReplyAfter ? new Date(metadata.qrReplyAfter).getTime() : 0;
    // No responder al backlog anterior a encender el bot o a reactivar la conversación.
    const enabled = config.enabled
      && (!config.updatedAt || event.timestamp >= Math.floor(config.updatedAt.getTime() / 1000))
      && (!replyAfter || event.timestamp >= Math.floor(replyAfter / 1000));
    const result = await ingestMessage({
      conversation: conv, direction: event.fromMe ? "out" : "in",
      externalId: wasenderMessageId(status.account, event.id),
      body: event.text || `[${event.type}]`, type: event.type,
      sentAt: new Date(event.timestamp * 1000),
      enqueueAgent: !event.fromMe && event.type === "text" && Boolean(event.text.trim()) && enabled
        && Boolean(contact?.aiEnabled) && !contact?.needsHuman && conv.aiEnabled && !conv.needsHuman,
    });
    if (result.jobId) jobs.push(result.jobId);
  }
  return jobs;
}
