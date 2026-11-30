import "server-only";
import type { Conector } from "../conector";
import { bridgeConfigured, bridgeRequest } from "@/lib/whatsmeow/client";
import { bridgeMessageId } from "@/lib/whatsmeow/protocol";

export const whatsmeow: Conector = {
  id: "whatsmeow", nombre: "WhatsApp por QR", canales: ["whatsapp"],
  async enviar(ctx, msg) {
    if (msg.template || !msg.text?.trim()) return { success: false, error: { message: "Esta conexión permite respuestas de texto, sin plantillas." } };
    if (ctx.account?.provider !== "whatsmeow" || !ctx.account.externalRef || ctx.account.status !== "active") {
      return { success: false, error: { message: "Este número está desconectado. Revisa Configuración > Canales." } };
    }
    try {
      const result = await bridgeRequest<{ id: string }>("/send", {
        account: ctx.account.externalRef,
        chat: ctx.conversation.participantHandle,
        text: msg.text.trim(),
      });
      return { success: true, externalId: bridgeMessageId(ctx.account.externalRef, result.id) };
    } catch (error) {
      return { success: false, error: { message: error instanceof Error ? error.message : "No se pudo enviar" } };
    }
  },
  async estado() {
    const { listAccounts } = await import("../accounts");
    const accounts = (await listAccounts()).filter((a) => a.provider === "whatsmeow");
    return {
      id: "whatsmeow", nombre: "WhatsApp por QR", configurado: bridgeConfigured(),
      faltan: ["WHATSMEOW_BRIDGE_URL", "WHATSMEOW_BRIDGE_SECRET"].filter((key) => !process.env[key]),
      cuentas: accounts.map((a) => ({ id: a.id, canal: "whatsapp" as const, nombre: a.username ?? "WhatsApp", estado: a.status })),
      notas: ["Respuestas a mensajes privados. Sin seguimientos ni grupos."],
    };
  },
};
