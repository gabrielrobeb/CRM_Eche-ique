import { NextResponse } from "next/server";
import { requireMember } from "@/lib/api-auth";

export async function GET() {
  const auth = await requireMember();
  if ("response" in auth) return auth.response;
  return NextResponse.json({ templates: [], supported: false });
}
export async function POST() {
  const auth = await requireMember();
  if ("response" in auth) return auth.response;
  return NextResponse.json({ error: "WhatsApp por QR no utiliza plantillas aprobadas. Responde desde la bandeja." }, { status: 409 });
}
