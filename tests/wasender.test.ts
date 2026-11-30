import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { esEventoDeMensajes, normalizarMensaje, verifyWasenderSignature, wasenderMessageId } from "@/lib/wasender/protocol";
import { whatsappProvider } from "@/lib/channels/provider";
import { listarConectores, obtenerConector } from "@/lib/channels/conectores";
import { ACTIVE_CHANNELS } from "@/lib/channels/types";

const secret = "s".repeat(40);
const mensaje = {
  id: "ABGGFlA5FpafAgo6tHcNPtFw6r0", type: "text", chat_id: "56922222222@s.whatsapp.net",
  from: "56922222222", from_me: false, from_name: "Cliente", timestamp: 1796000000, text: { body: "Hola" },
};
const firmar = (body: string, s = secret) => new Headers({
  "x-wasender-signature": `sha256=${createHmac("sha256", s).update(body).digest("hex")}`,
});

describe("WhatsApp via wasender.dev", () => {
  it("solo registra WaSender y el simulador interno", () => {
    expect(listarConectores().map((c) => c.id).sort()).toEqual(["simulador", "wasender"]);
    expect(obtenerConector("whatsmeow")).toBeNull();
    expect(obtenerConector("zernio")).toBeNull();
    expect(ACTIVE_CHANNELS).toEqual(["whatsapp"]);
    expect(whatsappProvider()).toBe("wasender");
  });

  it("acepta solo firmas HMAC del cuerpo crudo", () => {
    const body = JSON.stringify({ messages: [mensaje] });
    expect(verifyWasenderSignature(body, firmar(body), secret)).toBe(true);
    const sinPrefijo = new Headers({ "x-wasender-signature": createHmac("sha256", secret).update(body).digest("hex") });
    expect(verifyWasenderSignature(body, sinPrefijo, secret)).toBe(true);
    expect(verifyWasenderSignature(body + " ", firmar(body), secret)).toBe(false);
    expect(verifyWasenderSignature(body, firmar(body, "otra-clave"), secret)).toBe(false);
    expect(verifyWasenderSignature(body, firmar(body), "")).toBe(false);
    expect(verifyWasenderSignature(body, new Headers(), secret)).toBe(false);
  });

  it("normaliza un texto privado", () => {
    expect(normalizarMensaje(mensaje)).toEqual({
      id: mensaje.id, chat: "56922222222@s.whatsapp.net", phone: "56922222222", name: "Cliente",
      text: "Hola", type: "text", fromMe: false, timestamp: 1796000000, media: null,
    });
  });

  it("descarta grupos, estados, canales y formatos inválidos", () => {
    expect(normalizarMensaje({ ...mensaje, chat_id: "1203630@g.us" })).toBeNull();
    expect(normalizarMensaje({ ...mensaje, chat_id: "status@broadcast" })).toBeNull();
    expect(normalizarMensaje({ ...mensaje, chat_id: "1203630@newsletter" })).toBeNull();
    expect(normalizarMensaje({ ...mensaje, timestamp: "ayer" })).toBeNull();
    expect(normalizarMensaje(null)).toBeNull();
  });

  it("acepta contactos con id privado (@lid) sin inventar teléfono", () => {
    const m = normalizarMensaje({ ...mensaje, chat_id: "123456789@lid", from: "123456789@lid" });
    expect(m?.chat).toBe("123456789@lid");
    expect(m?.phone).toBeNull();
  });

  it("clasifica medios y conserva su texto", () => {
    expect(normalizarMensaje({ ...mensaje, type: "voice", text: undefined })?.type).toBe("audio");
    const imagen = normalizarMensaje({ ...mensaje, type: "image", text: undefined, image: { caption: "mi contrato" } });
    expect(imagen).toMatchObject({ type: "image", text: "mi contrato" });
    expect(normalizarMensaje({ ...mensaje, type: "poll" })?.type).toBe("other");
  });

  it("los ecos propios no llevan nombre del cliente", () => {
    expect(normalizarMensaje({ ...mensaje, from_me: true })).toMatchObject({ fromMe: true, name: "" });
  });

  it("solo procesa eventos de mensajes nuevos", () => {
    expect(esEventoDeMensajes({ messages: [] })).toBe(true);
    expect(esEventoDeMensajes({ event: { type: "messages", event: "post" } })).toBe(true);
    expect(esEventoDeMensajes({ event: { type: "statuses", event: "post" } })).toBe(false);
    expect(esEventoDeMensajes({ event: { type: "messages", event: "patch" } })).toBe(false);
  });

  it("separa los IDs de mensaje por número conectado", () => {
    expect(wasenderMessageId("56911111111", "abc")).not.toBe(wasenderMessageId("56933333333", "abc"));
  });
});

describe("archivos recibidos por WhatsApp", () => {
  it("extrae el adjunto de un documento con su nombre", () => {
    const m = normalizarMensaje({ ...mensaje, type: "document", text: undefined,
      document: { id: "med1", mime_type: "application/pdf", file_name: "contrato.pdf", file_size: 2048, caption: "mi contrato" } });
    expect(m?.media).toEqual({ id: "med1", mime: "application/pdf", name: "contrato.pdf", size: 2048 });
    expect(m?.text).toBe("mi contrato");
  });
  it("nombra las fotos sin nombre por tipo y fecha", () => {
    const m = normalizarMensaje({ ...mensaje, type: "image", text: undefined, image: { id: "med2", mime_type: "image/jpeg" } });
    expect(m?.media?.name).toBe("imagen-whatsapp-2026-11-30.jpg");
  });
  it("los audios y textos no traen adjunto", () => {
    expect(normalizarMensaje({ ...mensaje, type: "voice", text: undefined, voice: { id: "v", mime_type: "audio/ogg" } })?.media).toBeNull();
    expect(normalizarMensaje(mensaje)?.media).toBeNull();
  });
});
