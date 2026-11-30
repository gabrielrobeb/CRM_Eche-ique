import { NextResponse } from "next/server";
import { requireMember } from "@/lib/api-auth";

/** Los envíos se hacen por hilo en /api/messages/send, nunca iniciando conversaciones. */
export async function POST() {
  const auth = await requireMember();
  if ("response" in auth) return auth.response;
  return NextResponse.json({ error: "Abre la conversación en la bandeja para responder. Esta conexión no inicia conversaciones ni envía plantillas." }, { status: 409 });
}
