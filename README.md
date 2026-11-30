# CRM de Echenique Abogados

CRM de atención inicial del estudio, construido sobre **Builder CRM**. Una bandeja de
**WhatsApp** conectada por QR a través de [wasender.dev](https://wasender.dev) y un
**agente de IA** que atiende la primera consulta: entiende el caso, informa el valor de la
consulta, envía el enlace de agenda, guarda los archivos que manda la persona en su ficha
y deriva al equipo los casos urgentes.

- Producción: Netlify (`crm-eche-ique.netlify.app`) + Supabase.
- Reglas del negocio: [`specs/echenique/spec.md`](specs/echenique/spec.md).
- Prompt del agente: [`config/echenique-agente.ts`](config/echenique-agente.ts).
- Marca, pipeline y campos: [`config/cliente.ts`](config/cliente.ts).

## Qué hace

- **Bandeja de WhatsApp**: una sola lista de conversaciones; se responde desde el CRM o
  desde el teléfono y todo queda en el hilo.
- **Agente**: califica la consulta, informa tarifas ($50.000 familia/civil, $70.000 penal),
  entrega el enlace de agenda y, 30 minutos después, pregunta una vez si pudo agendar.
  Amenazas o audiencias inminentes se derivan al equipo con un aviso de seguridad.
- **Archivos**: PDF, Word o fotos que la persona manda por WhatsApp se guardan solos en
  Documentos de su ficha (requiere el almacén configurado, ver abajo).
- **Contactos, pipeline de consultas, actividades, reportes** y app instalable (PWA).
- **Equipo** con roles admin / asesor. Las cuentas pueden tener nombre de usuario sin
  correo (por ejemplo `astrid`); la contraseña la define un administrador.
- **Simulador** y enlace de testeo compartible (vale 24 horas).

## Variables (Netlify → Keys and secrets)

| Variable | Para qué |
|---|---|
| `DATABASE_URL`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` | Base y autenticación (Supabase). |
| `APP_BASE_URL`, `NEXT_PUBLIC_APP_URL` | URL pública del CRM. |
| `AGENT_WORKER_SECRET` | Obligatoria. Protege el worker del agente y los barridos. |
| `AGENT_PROVIDER`, `AGENT_MODEL`, `OPENAI_API_KEY` | Modelo del agente. |
| `AGENDA_URL` | Enlace de agenda que entrega el agente. |
| `WASENDER_TOKEN`, `WASENDER_WEBHOOK_SECRET` | WhatsApp. Ver [`docs/WASENDER.md`](docs/WASENDER.md). |
| `S3_ENDPOINT`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_REGION` | Almacén de documentos (Supabase Storage por S3). Sin esto no se guardan archivos. |

Todas van en runtime. Explicación de cada una en [`.env.example`](.env.example).

## Operación

- **Desplegar**: el deploy en Netlify se hace a mano desde su panel.
- **Migraciones**: Netlify **no** las aplica al desplegar. Después de un deploy que trae
  una migración nueva: `npm run db:status` y `npm run db:migrar` (con `.env.local`
  apuntando a la base de producción).
- **Barridos**: la función programada [`netlify/functions/barridos.mts`](netlify/functions/barridos.mts)
  corre cada 5 minutos: reintenta mensajes sin responder, envía el seguimiento de agenda
  y procesa automatizaciones.
- **Salud**: `GET /api/health` → `{"ok":true,...,"db":"ok"}`.

## Desarrollo

```bash
npm install
npm run local        # Postgres embebido + datos demo, sin login (no toca producción)
npm run dev          # contra el Supabase de .env.local
npm test && npm run typecheck && npm run lint && npm run build
```

Guía para trabajar con Claude Code: [`CLAUDE.md`](CLAUDE.md). Secretos, roles y RLS:
[`SEGURIDAD.md`](SEGURIDAD.md). Cambios: [`CHANGELOG.md`](CHANGELOG.md).

## Licencia

**MIT.** Builder CRM es Copyright (c) 2026 Diego Vásquez; se conserva su aviso de
copyright. Sin garantía: quien despliega una instancia es responsable de sus datos, de
sus credenciales y de lo que el agente le responda a las personas que escriben. El texto
completo está en [`LICENSE`](LICENSE).

Builder CRM nació como fork de [auto-crm](https://github.com/Hainrixz/auto-crm), también
MIT; su aviso se conserva en [`NOTICE`](NOTICE), junto con el de las dependencias.
