import "server-only";
import { db } from "@/db";
import { agentJobs, conversations } from "@/db/schema";
import { and, eq, inArray } from "drizzle-orm";

/** Reactivar no debe rescatar los mensajes que quedaron pendientes al pausar. */
export async function discardPendingQrReplies(conversationId?: string) {
  await db.update(agentJobs).set({ status: "done", error: "qr_bot_paused", updatedAt: new Date() }).where(and(
    eq(agentJobs.status, "pending"),
    inArray(agentJobs.conversationId, db.select({ id: conversations.id }).from(conversations).where(and(
      eq(conversations.provider, "whatsmeow"),
      ...(conversationId ? [eq(conversations.id, conversationId)] : []),
    ))),
  ));
}
