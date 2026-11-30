import "server-only";
import { db } from "@/db";
import { channelAccounts } from "@/db/schema";
import { and, asc, eq } from "drizzle-orm";
import type { Channel, Provider } from "./types";

export interface ChannelAccount {
  id: string;
  tenantId: string;
  provider: Provider;
  platform: Channel;
  username: string | null;
  displayName: string | null;
  externalRef: string | null;
  status: string;
}

function mapRow(row: typeof channelAccounts.$inferSelect): ChannelAccount {
  return { id: row.id, tenantId: row.tenantId, provider: row.provider as Provider,
    platform: row.platform as Channel, username: row.username,
    displayName: row.displayName, externalRef: row.externalRef, status: row.status };
}

export async function getAccountById(id: string | null | undefined): Promise<ChannelAccount | null> {
  if (!id) return null;
  const [row] = await db.select().from(channelAccounts).where(eq(channelAccounts.id, id)).limit(1);
  return row ? mapRow(row) : null;
}

/** Solo cuentas del conector activo; las antiguas permanecen en la base. */
export async function listAccounts(tenantId?: string | null): Promise<ChannelAccount[]> {
  const rows = await db.select().from(channelAccounts).where(and(
    eq(channelAccounts.provider, "whatsmeow"),
    ...(tenantId ? [eq(channelAccounts.tenantId, tenantId)] : []),
  )).orderBy(asc(channelAccounts.createdAt));
  return rows.map(mapRow);
}
