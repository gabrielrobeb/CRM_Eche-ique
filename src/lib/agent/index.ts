import type OpenAI from "openai";
import { db } from "@/db";
import { contacts, conversations, messages } from "@/db/schema";
import { desc, eq } from "drizzle-orm";
import { deliverMessage, getConversationRow } from "@/lib/channels/deliver";
import { isChannel, type Channel } from "@/lib/channels/types";
import { displayName, listMembers } from "@/lib/team";
import { getConfig } from "@/lib/config";
import { getAgentConfig } from "./config";
import { renderContexto, renderSystemPrompt } from "./prompt";
import { executeTool, getEnabledToolDefinitions, type ToolContext } from "./tools";
import { getAgentClient, getAgentModel, hasAgentKey, opcionesRazonamiento } from "./provider";
import { evitarAceptacionRepetida, formatearRespuesta, mensajeDeDerivacion, respuestaParaAgendar, solicitaAgendar, yaPreguntoAceptacion } from "./respuesta";
import { getBookingUrl } from "./agenda";
import { registrarDatosConfirmados } from "./registro";
import { asistenciaAgenda, REGLAS_ASISTENCIA_AGENDA, respuestaCuotasConsulta } from "./asistencia-agenda";
import { programarSeguimientoAgenda } from "./seguimiento-agenda";
import { detectarUrgencia } from "./urgencias";

const MAX_TOOL_ROUNDS = 6;
const HISTORY_LIMIT = 30;

export interface RunAgentResult {
  ok: boolean;
  reason?: string;
  reply?: string;
  toolCalls?: number;
}

/**
 * Ejecuta el agente para UNA conversacion:
 * 1. Carga el historial de ese hilo (no del contacto: WhatsApp e Instagram no se mezclan)
 * 2. Resuelve prompt, tools y modelo del canal; agrega CONTEXTO (cliente, pipeline,
 *    datos a averiguar) y EQUIPO (si puede asignar)
 * 3. Loop de tool_calls hasta finish_reason=stop (o hasta una tool con `stop`)
 * 4. Responde por `deliverMessage`, el unico camino de salida: el conector de la
 *    conversacion decide si eso es WhatsApp por QR o el simulador.
 */
export async function runAgentForConversation(conversationId: string): Promise<RunAgentResult> {
  const conversation = await getConversationRow(conversationId);
  if (!conversation) return { ok: false, reason: "conversation_not_found" };
  if (!conversation.contactId) return { ok: false, reason: "conversation_without_contact" };

  const [contact] = await db.select().from(contacts).where(eq(contacts.id, conversation.contactId)).limit(1);
  if (!contact) return { ok: false, reason: "contact_not_found" };

  // El contacto es el kill-switch global; la conversacion pausa solo este hilo.
  if (!contact.aiEnabled) return { ok: false, reason: "ai_disabled" };
  if (contact.needsHuman) return { ok: false, reason: "needs_human" };
  if (!conversation.aiEnabled) return { ok: false, reason: "ai_disabled_conversation" };
  if (conversation.needsHuman) return { ok: false, reason: "needs_human_conversation" };

  const channel: Channel = isChannel(conversation.channel) ? conversation.channel : "whatsapp";

  const config = await getAgentConfig(channel);
  if (!config.enabled) return { ok: false, reason: `agent_disabled_for_${channel}` };
  const replyOnly = conversation.provider === "whatsmeow";
  const reglasAgenda = replyOnly
    ? REGLAS_ASISTENCIA_AGENDA.replace(/Enviar el enlace activa[^`]*$/, "No se envían seguimientos ni recordatorios. Responde únicamente cuando el cliente escribe.")
    : REGLAS_ASISTENCIA_AGENDA;
  const instrucciones = config.systemPrompt + (getConfig().agente.agenda?.asistenciaEquipo ? `\n\n${reglasAgenda}` : "")
    + (replyOnly ? "\n\nEsta conexión solo responde a mensajes entrantes. No programes seguimientos ni prometas escribir más tarde." : "");

  const collapsed = await loadHistory(conversationId);
  if (collapsed === "empty") return { ok: false, reason: "no_history" };
  if (collapsed === "no_user") return { ok: false, reason: "no_user_messages" };
  if (collapsed === "already_replied") return { ok: false, reason: "last_message_is_assistant" };

  const tools = await getEnabledToolDefinitions(config.enabledTools);
  const client = getAgentClient();
  const ctx: ToolContext = {
    contactId: contact.id, contactPhone: contact.phone,
    conversationId: conversation.id, channel,
  };
  const urgente = detectarUrgencia(collapsed.at(-1)?.content ?? "");
  if (urgente && getConfig().agente.mensajesDerivacion?.[urgente.tipo]) {
    if (!config.enabledTools.includes("derivar_asesor")) return { ok: false, reason: "handoff_tool_disabled" };
    const result = await executeTool("derivar_asesor", urgente, ctx);
    if (!result.ok) return { ok: false, reason: result.error ?? "handoff_failed", toolCalls: 1 };
    const reply = formatearRespuesta(mensajeDeDerivacion(getConfig().agente, urgente.tipo), channel);
    const entrega = await deliverMessage(conversation.id, { text: reply }, "agent");
    return { ok: entrega.ok, reply, toolCalls: 1,
      reason: entrega.ok ? "handoff" : `send_failed: ${entrega.error ?? "unknown"}` };
  }
  const toolRegistro = tools.find((t) => t.type === "function" && t.function.name === "actualizar_contacto");
  const registro = toolRegistro?.type === "function" ? await registrarDatosConfirmados({
    client, model: config.model, tool: toolRegistro, historial: collapsed,
    contexto: await renderContexto(contact.id), instrucciones,
    guardar: (args) => executeTool("actualizar_contacto", args, ctx),
    guardarResumen: config.enabledTools.includes("resumen_lead")
      ? (resumen) => executeTool("resumen_lead", { resumen }, ctx) : undefined,
  }) : null;
  if (registro && !registro.ok) console.error("[agente] fallo registrando datos confirmados:", registro.error);
  const puedeAsignar = tools.some((t) => t.type === "function" && t.function.name === "asignar_asesor");

  const [contexto, equipo] = await Promise.all([
    renderContexto(contact.id),
    puedeAsignar ? renderTeamBlock(contact.ownerId) : Promise.resolve(""),
  ]);

  const llmMessages: OpenAI.Chat.Completions.ChatCompletionMessageParam[] = [
    {
      role: "system",
      content: renderSystemPrompt(instrucciones, { channel: conversation.provider === "simulador" ? "simulador" : channel }) + contexto + equipo,
    },
    ...collapsed,
    ...(yaPreguntoAceptacion(collapsed) ? [{ role: "system" as const, content: "Ya invitaste a avanzar y agendar. Responde a su última duda SIN repetir la invitación ni pedir aprobación del precio. Si ahora quiere agendar, entrega el enlace sin más barreras. Si todavía no decide, no insistas." }] : []),
    ...(registro && !registro.ok ? [{ role: "system" as const, content: "El registro previo no se completo. Guarda los datos confirmados con actualizar_contacto antes de responder; no afirmes haberlos guardado hasta que la herramienta confirme exito." }] : []),
  ];
  let toolCalls = registro?.guardado ? 1 : 0;

  // Las dificultades de horario o reserva pasan directamente al equipo.
  const asistencia = getConfig().agente.agenda?.asistenciaEquipo
    ? asistenciaAgenda(collapsed.at(-1)?.content ?? "") : null;
  if (asistencia) {
    if (!config.enabledTools.includes("derivar_asesor")) {
      return { ok: false, reason: "handoff_tool_disabled", toolCalls };
    }
    const result = await executeTool("derivar_asesor", { motivo: asistencia.motivo, tipo: "general" }, ctx);
    toolCalls++;
    if (!result.ok) return { ok: false, reason: result.error ?? "handoff_failed", toolCalls };
    const reply = asistencia.respuesta;
    const entrega = await deliverMessage(conversation.id, { text: reply }, "agent");
    return { ok: entrega.ok, reply, toolCalls,
      reason: entrega.ok ? "handoff" : `send_failed: ${entrega.error ?? "unknown"}` };
  }

  for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
    const completion = await client.chat.completions.create({
      model: config.model,
      ...opcionesRazonamiento(config.model),
      messages: llmMessages,
      tools: tools.length > 0 ? tools : undefined,
      tool_choice: tools.length > 0 ? "auto" : undefined,
      max_completion_tokens: 1024,
    });

    const choice = completion.choices[0];
    const assistantMsg = choice.message;

    if (choice.finish_reason === "tool_calls" && assistantMsg.tool_calls?.length) {
      llmMessages.push(assistantMsg);
      let detenido = false;
      let tipoDerivacion: unknown;

      for (const tc of assistantMsg.tool_calls) {
        if (tc.type !== "function") continue;
        toolCalls++;

        let args: unknown = {};
        try {
          args = JSON.parse(tc.function.arguments);
        } catch {
          // si no parsea, la tool recibe {} y responde su propio error
        }

        const result = await executeTool(tc.function.name, args, ctx);
        if (result.ok && result.stop) {
          detenido = true;
          const tipo = (result.data as { tipoDerivacion?: unknown } | undefined)?.tipoDerivacion;
          // Nunca degradar un aviso de riesgo por otra herramienta del mismo turno.
          if (tipoDerivacion !== "riesgo_personal") tipoDerivacion = tipo;
        }

        llmMessages.push({ role: "tool", tool_call_id: tc.id, content: JSON.stringify(result) });
      }

      if (detenido) {
        const mensaje = formatearRespuesta(mensajeDeDerivacion(getConfig().agente, tipoDerivacion), channel);
        const entrega = await deliverMessage(conversation.id, { text: mensaje }, "agent");
        return {
          ok: entrega.ok,
          reply: mensaje,
          reason: entrega.ok ? "handoff" : `send_failed: ${entrega.error ?? "unknown"}`,
          toolCalls,
        };
      }
      continue;
    }

    const cuotas = getConfig().agente.agenda?.asistenciaEquipo
      ? respuestaCuotasConsulta(collapsed.at(-1)?.content ?? "") : null;
    let reply = cuotas ?? formatearRespuesta(evitarAceptacionRepetida(assistantMsg.content?.trim() ?? "", collapsed), channel);
    if (!reply) return { ok: false, reason: "empty_reply", toolCalls };

    const agenda = getConfig().agente.agenda;
    const ultimoMensaje = collapsed.at(-1)?.content ?? "";
    if (!cuotas && agenda && solicitaAgendar(ultimoMensaje, collapsed.slice(0, -1)) && !/no podemos ayudarte/i.test(reply)) {
      const [actual] = await db.select({ campos: contacts.customFields }).from(contacts).where(eq(contacts.id, contact.id)).limit(1);
      const campos = actual?.campos as Record<string, unknown> | null;
      // Las urgencias conservan el flujo de atención prioritaria, no se cierran con agenda.
      if (campos?.urgencia !== "Urgente") {
        reply = respuestaParaAgendar({ mensaje: ultimoMensaje, area: campos?.[agenda.campoArea], tarifas: agenda.tarifas, enlace: getBookingUrl(), historial: collapsed }) ?? reply;
      }
    }

    const entrega = await deliverMessage(conversation.id, { text: reply }, "agent");
    if (!entrega.ok) {
      return { ok: false, reason: `send_failed: ${entrega.error ?? "unknown"}`, toolCalls };
    }

    if (!replyOnly && getConfig().agente.agenda?.seguimiento && entrega.messageId) {
      try {
        await programarSeguimientoAgenda(conversation.id, entrega.messageId, reply);
      } catch (error) {
        console.error("[agente] no se pudo programar el seguimiento de agenda", error);
      }
    }

    await db.update(contacts).set({ updatedAt: new Date() }).where(eq(contacts.id, contact.id));
    return { ok: true, reply, toolCalls };
  }

  return { ok: false, reason: "max_tool_rounds_exceeded", toolCalls };
}

/**
 * Compatibilidad: resuelve la conversacion mas reciente del contacto y delega. Lo usan
 * los jobs viejos que solo traen contacto.
 */
export async function runAgentForContact(contactId: string): Promise<RunAgentResult> {
  const [conv] = await db
    .select({ id: conversations.id })
    .from(conversations)
    .where(eq(conversations.contactId, contactId))
    .orderBy(desc(conversations.lastMessageAt))
    .limit(1);
  if (!conv) return { ok: false, reason: "no_conversation" };
  return runAgentForConversation(conv.id);
}

type CollapsedHistory = Array<{ role: "user" | "assistant"; content: string }> | "empty" | "no_user" | "already_replied";

/** Seccion EQUIPO: a quien puede asignar y quien tiene hoy el contacto. */
async function renderTeamBlock(currentOwnerId: string | null): Promise<string> {
  const members = await listMembers({ onlyActive: true });
  if (members.length === 0) return "";
  const etiqueta = getConfig().roles.etiquetaAsesor;
  const lines = members.map((m) => `- ${displayName(m)}${m.role === "admin" ? " (admin)" : ""}`);
  const actual = currentOwnerId ? members.find((m) => m.id === currentOwnerId) : null;
  return (
    `\n\n# EQUIPO\n${etiqueta}es a los que podes asignar este contacto con asignar_asesor:\n` +
    lines.join("\n") +
    (actual ? `\nEste contacto ya esta asignado a ${displayName(actual)}.` : "\nEste contacto todavia no tiene asignacion.")
  );
}

async function loadHistory(conversationId: string): Promise<CollapsedHistory> {
  const rows = await db
    .select({ direction: messages.direction, body: messages.body })
    .from(messages)
    .where(eq(messages.conversationId, conversationId))
    .orderBy(desc(messages.createdAt))
    .limit(HISTORY_LIMIT);

  if (rows.length === 0) return "empty";

  const collapsed: Array<{ role: "user" | "assistant"; content: string }> = [];
  for (const m of rows.reverse()) {
    const role: "user" | "assistant" = m.direction === "in" ? "user" : "assistant";
    const text = m.body?.trim();
    if (!text) continue;
    const last = collapsed[collapsed.length - 1];
    if (last && last.role === role) last.content = `${last.content}\n${text}`;
    else collapsed.push({ role, content: text });
  }

  while (collapsed.length > 0 && collapsed[0].role === "assistant") collapsed.shift();
  if (collapsed.length === 0) return "no_user";
  if (collapsed[collapsed.length - 1].role !== "user") return "already_replied";
  return collapsed;
}

export const agentConfig = {
  hasApiKey: hasAgentKey(),
  model: getAgentModel(),
  maxToolRounds: MAX_TOOL_ROUNDS,
  historyLimit: HISTORY_LIMIT,
};
