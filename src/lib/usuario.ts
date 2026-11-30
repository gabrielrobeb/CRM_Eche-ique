/**
 * Cuentas con nombre de usuario en vez de correo.
 *
 * Supabase Auth exige un email, así que un usuario "astrid" se guarda como
 * `astrid@usuarios.invalid`. El dominio `.invalid` está reservado (RFC 2606): nunca
 * recibe correo, así que estas cuentas no tienen invitación ni "olvidé mi contraseña";
 * la contraseña la define o cambia un administrador desde Equipo.
 *
 * Sin `server-only`: lo usan tanto el login como la pantalla de Equipo.
 */
export const DOMINIO_USUARIOS = "usuarios.invalid";

const USUARIO = /^[a-z0-9][a-z0-9._-]{1,31}$/;

/** "Astrid " -> "astrid"; null si no es un nombre de usuario válido. */
export function normalizarUsuario(valor: string): string | null {
  const v = valor.trim().toLowerCase();
  return USUARIO.test(v) ? v : null;
}

export function esCuentaSinCorreo(email: string | null | undefined): boolean {
  return Boolean(email && /\.invalid$/i.test(email.trim()));
}

export function correoDeUsuario(usuario: string): string {
  return `${usuario}@${DOMINIO_USUARIOS}`;
}

/** Lo que se muestra como acceso: el usuario si no tiene correo, si no el email. */
export function etiquetaDeAcceso(email: string): string {
  return esCuentaSinCorreo(email) ? `Usuario: ${email.split("@")[0]}` : email;
}
