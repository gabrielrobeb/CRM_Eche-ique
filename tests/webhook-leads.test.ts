import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

/**
 * El webhook de leads es publico por el prefijo /api/webhooks. Si queda abierto, nadie
 * lo nota: cualquiera con la URL crea contactos. Tiene que fallar cerrado.
 */
const state = vi.hoisted(() => ({ guardado: "", local: false }));
vi.mock("@/db", () => ({ db: { select: () => ({ from: () => ({ where: () => ({ limit: async () => state.guardado ? [{ value: state.guardado }] : [] }) }) }) } }));
vi.mock("@/lib/modo-local", () => ({ modoLocal: () => state.local }));
vi.mock("@/lib/contacts/events", () => ({ emitContactCreated: vi.fn() }));
import { POST } from "@/app/api/webhooks/leads/route";

const pedir = (headers: Record<string, string> = {}) => POST(new NextRequest("https://crm.ejemplo.com/api/webhooks/leads", {
  method: "POST", headers: { "content-type": "application/json", ...headers }, body: "{",
}));

beforeEach(() => { state.guardado = ""; state.local = false; });
afterEach(() => vi.unstubAllEnvs());

it("sin secreto configurado rechaza todo (503)", async () => {
  vi.stubEnv("LEADS_WEBHOOK_SECRET", "");
  expect((await pedir()).status).toBe(503);
});

it("con secreto exige el header correcto", async () => {
  vi.stubEnv("LEADS_WEBHOOK_SECRET", "s".repeat(32));
  expect((await pedir()).status).toBe(401);
  expect((await pedir({ "x-webhook-secret": "otro" })).status).toBe(401);
  // Secreto correcto: pasa la guarda y falla recien al leer el JSON invalido.
  expect((await pedir({ "x-webhook-secret": "s".repeat(32) })).status).toBe(400);
});

it("acepta el secreto guardado en la configuracion", async () => {
  vi.stubEnv("LEADS_WEBHOOK_SECRET", "");
  state.guardado = "guardado-123";
  expect((await pedir({ "x-webhook-secret": "guardado-123" })).status).toBe(400);
});

it("en modo local queda abierto para probar", async () => {
  vi.stubEnv("LEADS_WEBHOOK_SECRET", "");
  state.local = true;
  expect((await pedir()).status).toBe(400);
});
