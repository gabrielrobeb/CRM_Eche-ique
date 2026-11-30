"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Loader2, QrCode, RefreshCw, Unplug } from "lucide-react";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";

interface Status {
  configured: boolean;
  state?: "disconnected" | "connecting" | "qr" | "connected";
  account?: string | null;
  qr?: string | null;
  qrExpiresAt?: number | null;
  botEnabled?: boolean;
}

const labels = { disconnected: "Sin conexión", connecting: "Conectando…", qr: "Esperando escaneo", connected: "Conectado" };

export function WhatsAppQrSettings() {
  const [status, setStatus] = useState<Status | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirmChange, setConfirmChange] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const pending = useRef(false);
  const version = useRef(0);
  /** Pedir QR solo después de tocar Conectar: cada QR consulta a WaSender. */
  const wantQr = useRef(false);

  const load = useCallback(async () => {
    if (pending.current) return;
    pending.current = true;
    const current = version.current;
    try {
      const res = await fetch(`/api/channels/wasender${wantQr.current ? "?qr=1" : ""}`, { cache: "no-store" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "No se pudo consultar la conexión.");
      if (current !== version.current) return;
      if (data.state === "connected") wantQr.current = false;
      setStatus(data);
      setError("");
    } catch (e) {
      if (current !== version.current) return;
      setError(e instanceof Error ? e.message : "No se pudo consultar la conexión.");
      setStatus(null); // No mostrar un QR o un estado conectado desactualizado.
    } finally { pending.current = false; }
  }, []);

  useEffect(() => {
    const initial = setTimeout(() => void load(), 0);
    const timer = setInterval(() => { if (!document.hidden) void load(); }, 4000);
    const clock = setInterval(() => setNow(Date.now()), 1000);
    return () => { clearTimeout(initial); clearInterval(timer); clearInterval(clock); };
  }, [load]);

  async function action(kind: "connect" | "disconnect") {
    version.current++;
    wantQr.current = kind === "connect";
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/channels/wasender", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: kind }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "No se pudo actualizar la conexión.");
      setStatus(data);
      setConfirmChange(false);
      if (kind === "disconnect") toast.success("Número desvinculado. El historial sigue disponible.");
    } catch (e) { setError(e instanceof Error ? e.message : "No se pudo actualizar la conexión."); }
    finally { setBusy(false); }
  }

  async function changeNumber() {
    version.current++;
    // Solo pedir otro QR después de confirmar que la sesión anterior se cerró.
    setBusy(true);
    try {
      const res = await fetch("/api/channels/wasender", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "disconnect" }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "No se pudo desvincular el número anterior.");
      setStatus(data);
      setConfirmChange(false);
      await action("connect");
    } catch (e) { setError(e instanceof Error ? e.message : "No se pudo cambiar de número."); }
    finally { setBusy(false); }
  }

  const connected = status?.state === "connected";
  const qrValid = status?.qr && status.qrExpiresAt && status.qrExpiresAt * 1000 > now;

  return (
    <section aria-labelledby="whatsapp-qr-title" className="rounded-lg border border-border bg-card p-4 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h3 id="whatsapp-qr-title" className="text-sm font-medium">WhatsApp</h3>
          <p className="text-sm text-muted-foreground">Conecta tu número escaneando un QR (vía WaSender) y recibe los mensajes en la bandeja.</p>
        </div>
        <p className="text-sm font-medium" role="status" aria-live="polite">
          {status?.state ? labels[status.state] : error ? "No disponible" : "Consultando…"}
        </p>
      </div>

      {error && <div role="alert" className="space-y-2"><p className="text-sm text-destructive">{error}</p><Button variant="outline" size="sm" disabled={busy} onClick={() => void load()}>Volver a consultar</Button></div>}
      {status && !status.configured && <p className="text-sm text-muted-foreground">La conexión aún no está disponible. Faltan WASENDER_TOKEN y WASENDER_WEBHOOK_SECRET en el servidor.</p>}
      {status?.configured && <>
        {connected && <div className="space-y-1">
          <p className="text-base font-medium tabular-nums">+{status.account}</p>
          <p className="text-sm text-muted-foreground">{status.botEnabled ? "Bot encendido: responde a mensajes nuevos." : "Bot apagado: los mensajes llegan a la bandeja sin respuesta automática."}</p>
        </div>}
        {status.state === "qr" && <div className="flex flex-col sm:flex-row items-start gap-5">
          {qrValid ? (
            // El PNG lo genera WaSender y pasa por el servidor del CRM; no se guarda.
            // eslint-disable-next-line @next/next/no-img-element
            <img src={`data:image/png;base64,${status.qr}`} alt="Código QR para vincular WhatsApp" width={256} height={256} className="w-56 max-w-full h-auto rounded-lg bg-white p-2" />
          ) : <p role="status" className="text-sm text-muted-foreground">El QR venció. Esperando un código nuevo…</p>}
          <div className="space-y-2 text-sm">
            <p>En el teléfono que quieres conectar:</p>
            <ol className="list-decimal pl-5 space-y-1 text-muted-foreground"><li>Abre WhatsApp.</li><li>Entra a Dispositivos vinculados.</li><li>Toca Vincular un dispositivo y escanea este QR.</li></ol>
            {qrValid && <p className="text-muted-foreground tabular-nums">El código se renueva automáticamente. Vence en {Math.max(0, Math.ceil((status.qrExpiresAt! * 1000 - now) / 1000))} s.</p>}
          </div>
        </div>}
        {confirmChange ? <div className="space-y-3 rounded-lg bg-muted/40 p-3">
          <p className="text-sm">Se desvinculará el número actual. Podrás escanear otro QR con el nuevo teléfono. Las conversaciones anteriores se conservarán asociadas al número anterior.</p>
          <div className="flex flex-wrap gap-2"><Button size="sm" disabled={busy} onClick={() => void changeNumber()}>Desvincular y mostrar QR</Button><Button size="sm" variant="outline" disabled={busy} onClick={() => setConfirmChange(false)}>Cancelar</Button></div>
        </div> : <div className="flex flex-wrap gap-2">
          {connected ? <>
            <Button size="sm" variant="outline" disabled={busy} onClick={() => setConfirmChange(true)}><QrCode className="h-4 w-4" />Cambiar número</Button>
            <Button size="sm" variant="outline" disabled={busy} onClick={() => void action("disconnect")}><Unplug className="h-4 w-4" />Desconectar</Button>
          </> : <>
            <Button size="sm" disabled={busy || status.state === "connecting"} onClick={() => void action("connect")}>{busy || status.state === "connecting" ? <Loader2 className="h-4 w-4 animate-spin" /> : <QrCode className="h-4 w-4" />}{status.state === "qr" ? "Renovar QR" : "Conectar con QR"}</Button>
            <Button size="sm" variant="outline" disabled={busy} onClick={() => void load()}><RefreshCw className="h-4 w-4" />Actualizar estado</Button>
          </>}
        </div>}
      </>}
      <p className="text-sm text-muted-foreground">Solo mensajes privados, sin seguimientos ni grupos. Puedes encender o apagar el bot en Agente de IA y pausarlo en cada conversación. Apagar el bot mantiene WhatsApp conectado.</p>
    </section>
  );
}
