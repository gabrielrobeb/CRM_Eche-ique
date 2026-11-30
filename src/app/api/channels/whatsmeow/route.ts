import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/api-auth";
import { bridgeConfigured, bridgeRequest, type BridgeStatus } from "@/lib/whatsmeow/client";
import { syncBridgeAccount } from "@/lib/whatsmeow/accounts";
import { whatsappProvider } from "@/lib/channels/provider";
import { getAgentConfig } from "@/lib/agent/config";

export const runtime = "nodejs";

async function result(path = "/status", body?: object) {
  if (whatsappProvider() !== "whatsmeow") return NextResponse.json({ configured: false, active: false });
  if (!bridgeConfigured()) return NextResponse.json({ configured: false, active: true });
  try {
    const status = await bridgeRequest<BridgeStatus>(path, body);
    await syncBridgeAccount(status);
    const agent = await getAgentConfig("whatsapp");
    return NextResponse.json({ configured: true, active: true, ...status, botEnabled: agent.enabled }, {
      headers: { "Cache-Control": "no-store, private" },
    });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "No se pudo conectar con WhatsApp" }, { status: 502 });
  }
}

export async function GET() {
  const auth = await requireAdmin();
  if ("response" in auth) return auth.response;
  return result();
}

export async function POST(request: NextRequest) {
  const auth = await requireAdmin();
  if ("response" in auth) return auth.response;
  // Las cookies de sesión no autorizan acciones iniciadas desde otro sitio.
  const origin = request.headers.get("origin");
  if (origin) {
    let sameHost = false;
    try { sameHost = new URL(origin).host === request.headers.get("host"); } catch { /* origen inválido */ }
    if (!sameHost) return NextResponse.json({ error: "Origen inválido" }, { status: 403 });
  }
  let action: unknown;
  try { action = (await request.json()).action; } catch { /* se valida abajo */ }
  if (action !== "connect" && action !== "disconnect") return NextResponse.json({ error: "Acción inválida" }, { status: 400 });
  return result(action === "connect" ? "/connect" : "/logout", {});
}
