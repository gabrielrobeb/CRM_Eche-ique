// Barridos programados de Netlify. Netlify no mantiene un proceso vivo, asi que lo que en
// Coolify hace src/lib/barridos.ts aqui lo hace esta funcion cada 5 minutos:
//  - /api/agent/process: responde mensajes cuyo disparo del agente fallo.
//  - /api/agent/seguimiento-agenda: envia el "¿Pudiste agendar?" a los 30 min del enlace.
//  - /api/automations/process: corridas de automatizaciones pendientes.
// Sin dependencias adicionales: Netlify inyecta estas variables al ejecutar la funcion.
declare const Netlify: { env: { get(name: string): string | undefined } };

const RUTAS = ["/api/agent/process", "/api/agent/seguimiento-agenda", "/api/automations/process"];

export default async function barridos() {
  const base = Netlify.env.get("APP_BASE_URL") || Netlify.env.get("NEXT_PUBLIC_APP_URL");
  const secret = Netlify.env.get("AGENT_WORKER_SECRET");
  if (!base || !secret) throw new Error("Faltan APP_BASE_URL o AGENT_WORKER_SECRET para los barridos");
  // En paralelo: la funcion programada tiene ~30 s y cada ruta corre en su propia funcion.
  const resultados = await Promise.all(RUTAS.map(async (ruta) => {
    try {
      const res = await fetch(new URL(ruta, base), {
        headers: { authorization: `Bearer ${secret}` }, signal: AbortSignal.timeout(25_000), redirect: "error",
      });
      return `${ruta} ${res.status}`;
    } catch (error) {
      return `${ruta} ${error instanceof Error ? error.message : "error"}`;
    }
  }));
  console.info("[barridos]", resultados.join(" | "));
}

export const config = { schedule: "*/5 * * * *" };
