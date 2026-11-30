import { NextRequest, NextResponse } from "next/server";
import { deliverMessage } from "@/lib/channels/deliver";
import { db } from "@/db";
import { conversations } from "@/db/schema";
import { eq } from "drizzle-orm";
import { canAccessContactId } from "@/lib/team";
import { requireMember } from "@/lib/api-auth";

/**
 * Envio por conversacion de WhatsApp (o del simulador), siempre por deliverMessage.
 */

export const dynamic = "force-dynamic";

interface SendBody {
  conversationId?: string;
  text?: string;
}

export async function POST(request: NextRequest) {
  const auth = await requireMember();
  if ("response" in auth) return auth.response;
  const { member } = auth;
  let body: SendBody;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "JSON invalido" }, { status: 400 });
  }

  if (!body.conversationId) {
    return NextResponse.json(
      { error: "Campo 'conversationId' requerido" },
      { status: 400 }
    );
  }
  if (!body.text?.trim()) {
    return NextResponse.json(
      { error: "Campo 'text' requerido" },
      { status: 400 }
    );
  }

  // Un asesor solo escribe en hilos de sus contactos (404: no se confirma que exista).
  const [conv] = await db
    .select({ contactId: conversations.contactId })
    .from(conversations)
    .where(eq(conversations.id, body.conversationId))
    .limit(1);
  if (!conv || (conv.contactId && !(await canAccessContactId(member, conv.contactId)))) {
    return NextResponse.json({ error: "conversation_not_found" }, { status: 404 });
  }

  const result = await deliverMessage(
    body.conversationId,
    { text: body.text },
    "human"
  );

  if (!result.ok) {
    const status = result.error === "conversation_not_found" ? 404 : 502;
    return NextResponse.json(
      {
        success: false,
        error: result.error,
        hint: result.hint,
        messageId: result.messageId,
      },
      { status }
    );
  }

  return NextResponse.json({
    success: true,
    messageId: result.messageId,
    externalId: result.externalId,
  });
}
