import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/api-auth";
import { desvincular, estaConectado, obtenerEstado, obtenerQr, wasenderConfigured } from "@/lib/wasender/client";
import { syncWasenderAccount } from "@/lib/wasender/accounts";
import { getAgentConfig } from "@/lib/agent/config";

export const runtime = "nodejs";

/** Los QR de WhatsApp rotan cada ~20 s. */
const VIGENCIA_QR_S = 20;

async function result({ conQr = false, desconectar = false } = {}) {
  if (!wasenderConfigured()) return NextResponse.json({ configured: false, active: true });
  try {
    if (desconectar) await desvincular();
    const status = await obtenerEstado();
    await syncWasenderAccount(status);
    const conectado = estaConectado(status.estado);
    const qr = !conectado && conQr ? await obtenerQr() : null;
    const state = conectado ? "connected" : qr ? "qr" : status.estado === "connecting" ? "connecting" : "disconnected";
    const agent = await getAgentConfig("whatsapp");
    return NextResponse.json({
      configured: true, active: true, state, account: status.account,
      qr, qrExpiresAt: qr ? Math.floor(Date.now() / 1000) + VIGENCIA_QR_S : null,
      botEnabled: agent.enabled,
    }, { headers: { "Cache-Control": "no-store, private" } });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "No se pudo conectar con WhatsApp" }, { status: 502 });
  }
}

export async function GET(request: NextRequest) {
  const auth = await requireAdmin();
  if ("response" in auth) return auth.response;
  return result({ conQr: request.nextUrl.searchParams.get("qr") === "1" });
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
  return action === "connect" ? result({ conQr: true }) : result({ desconectar: true });
}
