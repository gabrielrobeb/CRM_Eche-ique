import { beforeEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  ingest: vi.fn(), identity: vi.fn(), conversation: vi.fn(), estado: vi.fn(), sync: vi.fn(),
  config: { enabled: true, updatedAt: undefined as Date | undefined },
  contact: { aiEnabled: true, needsHuman: false },
  almacen: true,
}));
vi.mock("@/db", () => ({ db: { select: () => ({ from: () => ({ where: () => ({ limit: async () => [state.contact] }) }) }) } }));
vi.mock("@/lib/channels/ingest", () => ({ ingestMessage: state.ingest, findOrCreateContactByIdentity: state.identity, upsertConversation: state.conversation }));
vi.mock("@/lib/agent/config", () => ({ getAgentConfig: async () => state.config }));
vi.mock("@/lib/wasender/client", () => ({ obtenerEstado: state.estado }));
vi.mock("@/lib/wasender/accounts", () => ({ syncWasenderAccount: state.sync }));
vi.mock("@/lib/storage", () => ({ storageConfigured: () => state.almacen, MAX_FILE_BYTES: 20 * 1024 * 1024,
  ALLOWED_MIME: { "application/pdf": "pdf", "image/jpeg": "jpg" } }));
import { ingestWasenderMessages } from "@/lib/wasender/ingest";
import type { WasenderMessage } from "@/lib/wasender/protocol";

const event: WasenderMessage = { id: "abc", chat: "56922222222@s.whatsapp.net", phone: "56922222222", name: "Cliente", text: "Hola", type: "text", fromMe: false, timestamp: 1796000000, media: null };
beforeEach(() => {
  vi.clearAllMocks(); state.almacen = true; state.config = { enabled: true, updatedAt: undefined }; state.contact = { aiEnabled: true, needsHuman: false };
  state.estado.mockResolvedValue({ estado: "connected", account: "56911111111" });
  state.sync.mockResolvedValue({ id: "cuenta", tenantId: "tenant" });
  state.identity.mockResolvedValue("contacto");
  state.conversation.mockResolvedValue({ id: "hilo", aiEnabled: true, needsHuman: false });
  state.ingest.mockResolvedValue({ jobId: null });
});

it("guarda y permite responder a un texto nuevo", async () => {
  state.ingest.mockResolvedValue({ jobId: "job" });
  expect((await ingestWasenderMessages([event])).jobs).toEqual(["job"]);
  expect(state.ingest).toHaveBeenCalledWith(expect.objectContaining({
    enqueueAgent: true, direction: "in", externalId: "wasender:56911111111:abc",
  }));
  expect(state.conversation).toHaveBeenCalledWith(expect.objectContaining({ provider: "wasender", externalId: "56911111111:56922222222@s.whatsapp.net" }));
});
it("guarda sin responder mientras el bot está apagado", async () => {
  state.config.enabled = false;
  await ingestWasenderMessages([event]);
  expect(state.ingest).toHaveBeenCalledWith(expect.objectContaining({ enqueueAgent: false }));
});
it("no responde al backlog anterior a la reactivación", async () => {
  state.config.updatedAt = new Date(event.timestamp * 1000 + 1000);
  await ingestWasenderMessages([event]);
  expect(state.ingest).toHaveBeenCalledWith(expect.objectContaining({ enqueueAgent: false }));
});
it("no responde a un mensaje anterior a reactivar la conversación", async () => {
  state.conversation.mockResolvedValue({ id: "hilo", aiEnabled: true, needsHuman: false,
    metadata: { qrReplyAfter: new Date(event.timestamp * 1000 + 1000).toISOString() } });
  await ingestWasenderMessages([event]);
  expect(state.ingest).toHaveBeenCalledWith(expect.objectContaining({ enqueueAgent: false }));
});
it.each(["contacto", "conversación", "humano", "audio", "eco", "vacío"])("no responde a %s pausado o no elegible", async (reason) => {
  const input = { ...event };
  if (reason === "contacto") state.contact.aiEnabled = false;
  if (reason === "conversación") state.conversation.mockResolvedValue({ id: "hilo", aiEnabled: false });
  if (reason === "humano") state.contact.needsHuman = true;
  if (reason === "audio") input.type = "audio";
  if (reason === "eco") input.fromMe = true;
  if (reason === "vacío") input.text = "  ";
  await ingestWasenderMessages([input]);
  expect(state.ingest).toHaveBeenCalledWith(expect.objectContaining({ enqueueAgent: false }));
});
it("falla (para que WaSender reintente) si no hay número conectado", async () => {
  state.estado.mockResolvedValue({ estado: "connecting", account: null });
  state.sync.mockResolvedValue(null);
  await expect(ingestWasenderMessages([event])).rejects.toThrow();
  expect(state.ingest).not.toHaveBeenCalled();
});
it("no consulta a WaSender si no hay mensajes", async () => {
  expect(await ingestWasenderMessages([])).toEqual({ jobs: [], archivos: [] });
  expect(state.estado).not.toHaveBeenCalled();
});

const pdf = { ...event, type: "document" as const, text: "", media: { id: "med1", mime: "application/pdf", name: "contrato.pdf", size: 1024 } };
it("guarda el PDF que manda el cliente y deja que el agente acuse recibo", async () => {
  state.ingest.mockResolvedValue({ jobId: "job" });
  const r = await ingestWasenderMessages([pdf]);
  expect(r.archivos).toEqual([{ contactId: "contacto", claveExterna: "wasender:56911111111:abc", media: pdf.media }]);
  expect(state.ingest).toHaveBeenCalledWith(expect.objectContaining({ body: "📎 contrato.pdf", enqueueAgent: true }));
});
it("sin almacén configurado no promete guardar el archivo", async () => {
  state.almacen = false;
  const r = await ingestWasenderMessages([pdf]);
  expect(r.archivos).toEqual([]);
  expect(state.ingest).toHaveBeenCalledWith(expect.objectContaining({ enqueueAgent: false }));
});
it("no guarda tipos que la ficha no acepta ni archivos propios", async () => {
  const zip = { ...pdf, media: { ...pdf.media, mime: "application/zip", name: "a.zip" } };
  expect((await ingestWasenderMessages([zip])).archivos).toEqual([]);
  expect((await ingestWasenderMessages([{ ...pdf, fromMe: true }])).archivos).toEqual([]);
});
