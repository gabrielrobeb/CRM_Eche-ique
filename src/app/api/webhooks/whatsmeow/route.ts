import { after, NextRequest, NextResponse } from "next/server";
import { bridgeEventSchema, verifyBridgeSignature } from "@/lib/whatsmeow/protocol";
import { ingestBridgeEvent } from "@/lib/whatsmeow/ingest";
import { whatsappProvider } from "@/lib/channels/provider";
import { getWorkerBaseUrl, triggerAgentWorker } from "@/lib/agent/trigger";

export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  const raw = await request.text();
  if (!verifyBridgeSignature(raw, request.headers)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (whatsappProvider() !== "whatsmeow") return NextResponse.json({ ignored: true });
  let value: unknown;
  try { value = JSON.parse(raw); } catch { return NextResponse.json({ error: "Invalid JSON" }, { status: 400 }); }
  const parsed = bridgeEventSchema.safeParse(value);
  if (!parsed.success) return NextResponse.json({ error: "Invalid message" }, { status: 400 });
  try {
    // Confirmar solo después de persistir: el bridge conserva y reintenta si falla.
    const jobs = await ingestBridgeEvent(parsed.data);
    const base = getWorkerBaseUrl(request.headers);
    after(async () => { if (jobs.length) await triggerAgentWorker(jobs, base, "whatsmeow"); });
    return NextResponse.json({ received: true });
  } catch (error) {
    console.error("[whatsmeow] No se pudo persistir el mensaje", error);
    return NextResponse.json({ error: "No se pudo guardar el mensaje" }, { status: 503 });
  }
}
