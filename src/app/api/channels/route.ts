import { NextResponse } from "next/server";
import { requireMember } from "@/lib/api-auth";
import { listAccounts } from "@/lib/channels/accounts";
import { estadoConectores } from "@/lib/channels/conectores";
import { resolveDefaultTenantId } from "@/lib/tenants";

export const dynamic = "force-dynamic";
export async function GET() {
  const auth = await requireMember();
  if ("response" in auth) return auth.response;
  const tenantId = await resolveDefaultTenantId();
  const [accounts, conectores] = await Promise.all([listAccounts(tenantId), estadoConectores()]);
  return NextResponse.json({ accounts, conectores, config: { whatsappProvider: "whatsmeow" } });
}
