import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { getTableConfig } from "drizzle-orm/pg-core";
import { readFileSync } from "node:fs";
import { channelAccounts } from "@/db/schema";

const state = vi.hoisted(() => ({ db: null as unknown as ReturnType<typeof drizzle> }));
vi.mock("@/db", () => ({ get db() { return state.db; } }));
vi.mock("@/lib/tenants", () => ({ resolveDefaultTenantId: async () => "00000000-0000-4000-8000-000000000001" }));
import { syncBridgeAccount } from "@/lib/whatsmeow/accounts";
let pg: PGlite;
beforeEach(async () => {
  pg = new PGlite(); state.db = drizzle(pg);
  const config = getTableConfig(channelAccounts);
  await pg.exec(`CREATE TABLE channel_accounts (${config.columns.map((c) => `"${c.name}" ${c.getSQLType()}${c.name === "id" ? " PRIMARY KEY DEFAULT gen_random_uuid()" : ""}`).join(", ")})`);
  await pg.exec(readFileSync("supabase/migrations/20261130000000_whatsmeow.sql", "utf8"));
});
afterEach(async () => { await pg.close(); });
const connected = (account: string) => syncBridgeAccount({ state: "connected", account, qr: null, qrExpiresAt: null });

it("reconectar el mismo número conserva su cuenta y sus referencias", async () => {
  const first = await connected("56911111111@s.whatsapp.net");
  await syncBridgeAccount({ state: "disconnected", account: null, qr: null, qrExpiresAt: null });
  const again = await connected("56911111111@s.whatsapp.net");
  expect(again?.id).toBe(first?.id);
  expect(await state.db.select().from(channelAccounts)).toHaveLength(1);
});
it("cambiar número crea otra cuenta y desactiva la anterior sin borrarla", async () => {
  const first = await connected("56911111111@s.whatsapp.net");
  const second = await connected("56922222222@s.whatsapp.net");
  expect(second?.id).not.toBe(first?.id);
  const rows = await state.db.select().from(channelAccounts);
  expect(rows).toHaveLength(2);
  expect(rows.find((r) => r.id === first?.id)?.status).toBe("disconnected");
  expect(rows.find((r) => r.id === second?.id)?.status).toBe("active");
});
