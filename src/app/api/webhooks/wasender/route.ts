import { after, NextRequest, NextResponse } from "next/server";
import { esEventoDeMensajes, normalizarMensaje, verifyWasenderSignature, webhookSchema, type WasenderMessage } from "@/lib/wasender/protocol";
import { ingestWasenderMessages } from "@/lib/wasender/ingest";
import { getWorkerBaseUrl, triggerAgentWorker } from "@/lib/agent/trigger";
import { descargarMedia } from "@/lib/wasender/client";
import { guardarArchivoRecibido } from "@/lib/documents";

export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  const raw = await request.text();
  if (!verifyWasenderSignature(raw, request.headers)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  let value: unknown;
  try { value = JSON.parse(raw); } catch { return NextResponse.json({ error: "Invalid JSON" }, { status: 400 }); }
  const parsed = webhookSchema.safeParse(value);
  if (!parsed.success) return NextResponse.json({ error: "Invalid payload" }, { status: 400 });
  if (!esEventoDeMensajes(parsed.data)) return NextResponse.json({ ignored: true });

  // Grupos, estados y formatos desconocidos se descartan uno a uno.
  const mensajes = (parsed.data.messages ?? []).map(normalizarMensaje).filter((m): m is WasenderMessage => m !== null);
  if (mensajes.length === 0) return NextResponse.json({ ignored: true });
  try {
    // Confirmar solo después de persistir: WaSender reintenta si la respuesta no es 2xx.
    const { jobs, archivos } = await ingestWasenderMessages(mensajes);
    const base = getWorkerBaseUrl(request.headers);
    after(async () => {
      if (jobs.length) await triggerAgentWorker(jobs, base, "wasender");
      // Los archivos se descargan fuera del webhook: WaSender no espera a que se suban.
      for (const archivo of archivos) {
        try {
          await guardarArchivoRecibido({
            contactId: archivo.contactId, claveExterna: archivo.claveExterna,
            name: archivo.media.name, mime: archivo.media.mime,
            data: await descargarMedia(archivo.media.id),
          });
        } catch (error) {
          console.error("[wasender] No se pudo guardar el archivo recibido", error);
        }
      }
    });
    return NextResponse.json({ received: true });
  } catch (error) {
    console.error("[wasender] No se pudo persistir el mensaje", error);
    return NextResponse.json({ error: "No se pudo guardar el mensaje" }, { status: 503 });
  }
}
