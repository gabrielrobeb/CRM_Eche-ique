import { beforeEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  ingest: vi.fn(), identity: vi.fn(), conversation: vi.fn(), bridge: vi.fn(), sync: vi.fn(),
  config: { enabled: true, updatedAt: undefined as Date | undefined },
  contact: { aiEnabled: true, needsHuman: false },
}));
vi.mock("@/db", () => ({ db: { select: () => ({ from: () => ({ where: () => ({ limit: async () => [state.contact] }) }) }) } }));
vi.mock("@/lib/channels/ingest", () => ({ ingestMessage: state.ingest, findOrCreateContactByIdentity: state.identity, upsertConversation: state.conversation }));
vi.mock("@/lib/agent/config", () => ({ getAgentConfig: async () => state.config }));
vi.mock("@/lib/whatsmeow/client", () => ({ bridgeRequest: state.bridge }));
vi.mock("@/lib/whatsmeow/accounts", () => ({ syncBridgeAccount: state.sync }));
import { ingestBridgeEvent } from "@/lib/whatsmeow/ingest";
import type { BridgeEvent } from "@/lib/whatsmeow/protocol";

const event: BridgeEvent = { event: "message", account: "56911111111@s.whatsapp.net", chat: "56922222222@s.whatsapp.net", phone: "56922222222", id: "abc", name: "Cliente", text: "Hola", type: "text", fromMe: false, timestamp: 1796000000 };
beforeEach(() => {
  vi.clearAllMocks(); state.config = { enabled: true, updatedAt: undefined }; state.contact = { aiEnabled: true, needsHuman: false };
  state.bridge.mockResolvedValue({ state: "connected", account: event.account });
  state.sync.mockResolvedValue({ id: "cuenta", tenantId: "tenant" });
  state.identity.mockResolvedValue("contacto");
  state.conversation.mockResolvedValue({ id: "hilo", aiEnabled: true, needsHuman: false });
  state.ingest.mockResolvedValue({ jobId: null });
});

it("guarda y permite responder a un texto nuevo", async () => {
  state.ingest.mockResolvedValue({ jobId: "job" });
  expect(await ingestBridgeEvent(event)).toEqual(["job"]);
  expect(state.ingest).toHaveBeenCalledWith(expect.objectContaining({ enqueueAgent: true, direction: "in" }));
});
it("guarda sin responder mientras el bot está apagado", async () => {
  state.config.enabled = false;
  await ingestBridgeEvent(event);
  expect(state.ingest).toHaveBeenCalledWith(expect.objectContaining({ enqueueAgent: false }));
});
it("no responde al backlog anterior a la reactivación", async () => {
  state.config.updatedAt = new Date(event.timestamp * 1000 + 1000);
  await ingestBridgeEvent(event);
  expect(state.ingest).toHaveBeenCalledWith(expect.objectContaining({ enqueueAgent: false }));
});
it("no responde a un mensaje anterior a reactivar la conversación", async () => {
  state.conversation.mockResolvedValue({ id: "hilo", aiEnabled: true, needsHuman: false,
    metadata: { qrReplyAfter: new Date(event.timestamp * 1000 + 1000).toISOString() } });
  await ingestBridgeEvent(event);
  expect(state.ingest).toHaveBeenCalledWith(expect.objectContaining({ enqueueAgent: false }));
});
it.each(["contacto", "conversación", "humano", "audio", "eco"])("no responde a %s pausado o no elegible", async (reason) => {
  const input = { ...event };
  if (reason === "contacto") state.contact.aiEnabled = false;
  if (reason === "conversación") state.conversation.mockResolvedValue({ id: "hilo", aiEnabled: false });
  if (reason === "humano") state.contact.needsHuman = true;
  if (reason === "audio") input.type = "audio";
  if (reason === "eco") input.fromMe = true;
  await ingestBridgeEvent(input);
  expect(state.ingest).toHaveBeenCalledWith(expect.objectContaining({ enqueueAgent: false }));
});
it("ignora reintentos de un número que ya se cambió", async () => {
  state.bridge.mockResolvedValue({ state: "connected", account: "56999999999@s.whatsapp.net" });
  expect(await ingestBridgeEvent(event)).toEqual([]);
  expect(state.identity).not.toHaveBeenCalled(); expect(state.sync).not.toHaveBeenCalled();
});
it("no responde si la sesión se desconectó", async () => {
  state.bridge.mockResolvedValue({ state: "disconnected", account: null });
  expect(await ingestBridgeEvent(event)).toEqual([]);
  expect(state.ingest).not.toHaveBeenCalled();
});
