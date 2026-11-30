import { createHmac } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { bridgeEventSchema, bridgeMessageId, verifyBridgeSignature } from "@/lib/whatsmeow/protocol";
import { whatsappProvider } from "@/lib/channels/provider";
import { listarConectores, obtenerConector } from "@/lib/channels/conectores";
import { ACTIVE_CHANNELS } from "@/lib/channels/types";

const secret = "x".repeat(64);
const event = { event: "message", account: "56911111111@s.whatsapp.net", chat: "56922222222@s.whatsapp.net", phone: "56922222222", id: "abc", name: "Cliente", text: "Hola", type: "text", fromMe: false, timestamp: 1796000000 };
const headers = (body: string, stamp = String(Math.floor(Date.now() / 1000))) => new Headers({
  "x-bridge-timestamp": stamp,
  "x-bridge-signature": createHmac("sha256", secret).update(`${stamp}.${body}`).digest("hex"),
});

afterEach(() => vi.unstubAllEnvs());

describe("bridge de WhatsApp", () => {
  it("solo registra WhatsApp por QR y el simulador interno", () => {
    expect(listarConectores().map((c) => c.id).sort()).toEqual(["simulador", "whatsmeow"]);
    expect(obtenerConector("zernio")).toBeNull();
    expect(obtenerConector("meta")).toBeNull();
    expect(ACTIVE_CHANNELS).toEqual(["whatsapp"]);
  });
  it("acepta solo firmas del bridge sobre cuerpo y timestamp", () => {
    const body = JSON.stringify(event);
    expect(verifyBridgeSignature(body, headers(body), secret)).toBe(true);
    expect(verifyBridgeSignature(body + " ", headers(body), secret)).toBe(false);
    expect(verifyBridgeSignature(body, headers(body), "otra-clave")).toBe(false);
    expect(verifyBridgeSignature(body, headers(body), "")).toBe(false);
    expect(verifyBridgeSignature(body, new Headers(), secret)).toBe(false);
    expect(verifyBridgeSignature(body, headers(body, String(Math.floor(Date.now()/1000)-301)), secret)).toBe(false);
  });
  it("rechaza grupos, estados y formatos inválidos también en el CRM", () => {
    expect(bridgeEventSchema.safeParse(event).success).toBe(true);
    expect(bridgeEventSchema.safeParse({ ...event, chat: "123@g.us" }).success).toBe(false);
    expect(bridgeEventSchema.safeParse({ ...event, chat: "status@broadcast" }).success).toBe(false);
    expect(bridgeEventSchema.safeParse({ ...event, phone: null, chat: "123456@lid" }).success).toBe(true);
    expect(bridgeEventSchema.safeParse({ ...event, timestamp: "ayer" }).success).toBe(false);
  });
  it("separa los IDs de mensaje por número conectado", () => {
    expect(bridgeMessageId(event.account, "abc")).not.toBe(bridgeMessageId("56933333333@s.whatsapp.net", "abc"));
  });
  it("permite elegir QR y apaga la entrada paralela de Meta", () => {
    vi.stubEnv("WHATSAPP_PROVIDER", "whatsmeow");
    expect(whatsappProvider()).toBe("whatsmeow");
    vi.stubEnv("WHATSAPP_PROVIDER", "meta");
    expect(whatsappProvider()).toBe("whatsmeow");
  });
});
