import "server-only";
import { db } from "@/db";
import { contacts } from "@/db/schema";
import { eq } from "drizzle-orm";
import { findOrCreateContactByIdentity, ingestMessage, upsertConversation } from "@/lib/channels/ingest";
import { getAgentConfig } from "@/lib/agent/config";
import { ALLOWED_MIME, MAX_FILE_BYTES, storageConfigured } from "@/lib/storage";
import { wasenderMessageId, type AdjuntoWasender, type WasenderMessage } from "./protocol";
import { obtenerEstado } from "./client";
import { syncWasenderAccount } from "./accounts";

/** Archivo que el cliente mandó y que se guarda después de responder al webhook. */
export interface ArchivoPendiente {
  contactId: string;
  claveExterna: string;
  media: AdjuntoWasender;
}

export interface ResultadoIngesta {
  jobs: string[];
  archivos: ArchivoPendiente[];
}

/** Solo se guardan los tipos que acepta la sección de documentos. */
export function archivoGuardable(media: AdjuntoWasender | null): media is AdjuntoWasender {
  return Boolean(media && ALLOWED_MIME[media.mime] && (media.size === null || media.size <= MAX_FILE_BYTES));
}

/** Lo que se ve en el chat (y lo que lee el agente) cuando llega un archivo. */
export function cuerpoMensaje(event: WasenderMessage): string {
  if (event.media) return event.text ? `📎 ${event.media.name}\n${event.text}` : `📎 ${event.media.name}`;
  return event.text || `[${event.type}]`;
}

/**
 * Persiste los mensajes de un webhook y devuelve los jobs del agente a disparar y los
 * archivos a guardar en la ficha. Si WaSender no informa un número conectado lanza
 * error: la ruta responde 503 y WaSender reintenta, en vez de perder el mensaje.
 */
export async function ingestWasenderMessages(mensajes: WasenderMessage[]): Promise<ResultadoIngesta> {
  if (mensajes.length === 0) return { jobs: [], archivos: [] };
  const status = await obtenerEstado();
  const account = await syncWasenderAccount(status);
  if (!account || !status.account) throw new Error("WaSender no informa un número conectado.");
  const config = await getAgentConfig("whatsapp");
  const conAlmacen = storageConfigured();
  const jobs: string[] = [];
  const archivos: ArchivoPendiente[] = [];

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
    const externalId = wasenderMessageId(status.account, event.id);
    const guardable = !event.fromMe && conAlmacen && archivoGuardable(event.media);
    const respondible = (event.type === "text" && Boolean(event.text.trim())) || guardable;
    const result = await ingestMessage({
      conversation: conv, direction: event.fromMe ? "out" : "in",
      externalId, body: cuerpoMensaje(event), type: event.type,
      sentAt: new Date(event.timestamp * 1000),
      enqueueAgent: !event.fromMe && respondible && enabled
        && Boolean(contact?.aiEnabled) && !contact?.needsHuman && conv.aiEnabled && !conv.needsHuman,
    });
    if (result.jobId) jobs.push(result.jobId);
    if (guardable && event.media) archivos.push({ contactId, claveExterna: externalId, media: event.media });
  }
  return { jobs, archivos };
}
