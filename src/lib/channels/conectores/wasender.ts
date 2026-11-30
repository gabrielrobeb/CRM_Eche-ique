import "server-only";
import type { Conector } from "../conector";
import { wasenderConfigured, wasenderRequest } from "@/lib/wasender/client";
import { wasenderMessageId } from "@/lib/wasender/protocol";

export const wasender: Conector = {
  id: "wasender", nombre: "WhatsApp (WaSender)", canales: ["whatsapp"],
  async enviar(ctx, msg) {
    if (msg.template || !msg.text?.trim()) return { success: false, error: { message: "Esta conexión permite respuestas de texto, sin plantillas." } };
    if (ctx.account?.provider !== "wasender" || !ctx.account.externalRef || ctx.account.status !== "active") {
      return { success: false, error: { message: "Este número está desconectado. Revisa Configuración > Canales." } };
    }
    const to = ctx.conversation.participantHandle ?? ctx.conversation.participantId;
    if (!to) return { success: false, error: { message: "La conversación no tiene destinatario." } };
    try {
      const result = await wasenderRequest<{ sent?: boolean; message?: { id?: string } }>("/messages/text", {
        to, body: msg.text.trim(),
      });
      if (!result.sent || !result.message?.id) return { success: false, error: { message: "WaSender no aceptó el mensaje." } };
      return { success: true, externalId: wasenderMessageId(ctx.account.externalRef, result.message.id) };
    } catch (error) {
      return { success: false, error: { message: error instanceof Error ? error.message : "No se pudo enviar" } };
    }
  },
  async estado() {
    const { listAccounts } = await import("../accounts");
    const accounts = (await listAccounts()).filter((a) => a.provider === "wasender");
    return {
      id: "wasender", nombre: "WhatsApp (WaSender)", configurado: wasenderConfigured(),
      faltan: ["WASENDER_TOKEN", "WASENDER_WEBHOOK_SECRET"].filter((key) => !process.env[key]),
      cuentas: accounts.map((a) => ({ id: a.id, canal: "whatsapp" as const, nombre: a.username ?? "WhatsApp", estado: a.status })),
      notas: ["Respuestas a mensajes privados. Sin seguimientos ni grupos."],
    };
  },
};
