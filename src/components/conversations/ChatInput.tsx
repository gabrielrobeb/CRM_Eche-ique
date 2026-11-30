"use client";

import { useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { Loader2, Send } from "lucide-react";
import { toast } from "sonner";
import type { Channel } from "@/lib/channels/types";

interface Props {
  conversationId: string;
  provider?: string;
  channel: Channel;
  contactId: string;
  contactPhone: string;
  lastInboundAt?: Date | string | null;
}

export function ChatInput({ conversationId }: Props) {
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  async function send() {
    const body = text.trim();
    if (!body || sending) return;
    setSending(true);
    toast.message("Enviando…", { id: "sending-msg" });
    try {
      const res = await fetch("/api/messages/send", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ conversationId, text: body }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error ?? "No se pudo enviar el mensaje.");
      setText("");
      toast.success("Enviado", { id: "sending-msg", duration: 2000 });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "No se pudo enviar el mensaje.", { id: "sending-msg" });
    } finally {
      setSending(false);
      window.dispatchEvent(new Event("conversations:refresh"));
      textareaRef.current?.focus();
    }
  }

  function submit(e: FormEvent) { e.preventDefault(); void send(); }
  function keyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void send(); }
  }

  return (
    <div className="shrink-0 border-t border-border bg-card px-3 md:px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
      <form onSubmit={submit} className="max-w-2xl mx-auto flex items-end gap-2.5">
        <textarea ref={textareaRef} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={keyDown}
          placeholder="Escribe un mensaje..." aria-label="Mensaje" rows={1} disabled={sending}
          className="flex-1 resize-none min-h-[40px] max-h-32 bg-muted/30 border border-transparent rounded-2xl px-4 py-2.5 text-base md:text-sm outline-none hover:bg-muted/50 focus:bg-card focus:border-primary/40 focus:ring-2 focus:ring-primary/15 transition-colors"
          style={{ fieldSizing: "content" } as React.CSSProperties} />
        <button type="submit" disabled={sending || !text.trim()} aria-label="Enviar mensaje"
          className="shrink-0 h-10 w-10 inline-flex items-center justify-center rounded-full bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-50 cursor-pointer transition-colors">
          {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
        </button>
      </form>
    </div>
  );
}
