import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { teamMembers } from "@/db/schema";
import { eq } from "drizzle-orm";
import { requireAdmin } from "@/lib/api-auth";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

/**
 * Un administrador define una contraseña nueva para un miembro. Es el único camino para
 * las cuentas con nombre de usuario (sin correo, no tienen "olvidé mi contraseña") y
 * sirve también cuando la instancia no manda correos.
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireAdmin();
  if ("response" in auth) return auth.response;
  const { id } = await params;

  let password = "";
  try {
    password = String((await request.json()).password ?? "");
  } catch {
    return NextResponse.json({ error: "JSON invalido" }, { status: 400 });
  }
  if (password.length < 8) {
    return NextResponse.json({ error: "La contrasena debe tener al menos 8 caracteres" }, { status: 400 });
  }

  const [target] = await db.select({ id: teamMembers.id }).from(teamMembers).where(eq(teamMembers.id, id)).limit(1);
  if (!target) return NextResponse.json({ error: "Miembro no encontrado" }, { status: 404 });

  const { error } = await createAdminClient().auth.admin.updateUserById(id, { password });
  if (error) return NextResponse.json({ error: error.message }, { status: 502 });
  return NextResponse.json({ ok: true });
}
