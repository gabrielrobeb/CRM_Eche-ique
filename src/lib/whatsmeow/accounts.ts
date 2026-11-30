import "server-only";
import { db } from "@/db";
import { channelAccounts } from "@/db/schema";
import { and, eq } from "drizzle-orm";
import { resolveDefaultTenantId } from "@/lib/tenants";
import type { BridgeStatus } from "./client";

// Una fila por número. Cambiar de número nunca redirige los hilos del anterior.
export async function syncBridgeAccount(status: BridgeStatus) {
  const tenantId = await resolveDefaultTenantId();
  if (!tenantId) throw new Error("No existe la configuración de esta instancia.");
  return db.transaction(async (tx) => {
    await tx.update(channelAccounts).set({ status: "disconnected", updatedAt: new Date() }).where(and(
      eq(channelAccounts.tenantId, tenantId), eq(channelAccounts.provider, "whatsmeow"),
    ));
    if (status.state !== "connected" || !status.account) return null;
    const [account] = await tx.insert(channelAccounts).values({
      tenantId, provider: "whatsmeow", platform: "whatsapp", externalRef: status.account,
      username: `+${status.account.split("@")[0]}`, displayName: "WhatsApp por QR",
      status: "active", connectedAt: new Date(),
    }).onConflictDoUpdate({
      target: [channelAccounts.tenantId, channelAccounts.provider, channelAccounts.externalRef],
      set: { status: "active", updatedAt: new Date() },
    }).returning();
    return account;
  });
}
