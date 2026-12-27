/**
 * voiceWebTest.ts — «Probar mi asistente»: conversación de voz desde el navegador con el SDK web oficial de Vapi.
 *
 * La clave privada de Vapi NUNCA sale del servidor. Cada prueba recibe un JWT público de vida corta (HS256, firmado con
 * la clave privada de la empresa, según https://docs.vapi.ai/customization/jwt-authentication) restringido a:
 *   - el dominio desde el que se pide (`allowedOrigins`),
 *   - el asistente que la empresa ha conectado (`allowedAssistantIds`),
 *   - sin asistentes transitorios (`allowTransientAssistant: false`).
 * Con esas restricciones el navegador solo puede abrir una llamada con ESE asistente y, como mucho, rellenar variables.
 *
 * No hace ninguna llamada de voz ni consume nada: solo emite el token (y lee el asistente conectado para obtener el id de su organización).
 */
import { createHmac } from "node:crypto";
import { VoiceSetupError, VAPI_API, VAPI_PROVIDER, VAPI_TIMEOUT_MS, type VoiceSetupDeps } from "./voiceSetup";

export const WEB_TOKEN_TTL_SECONDS = 600;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const b64url = (v: Buffer | string) => Buffer.from(v).toString("base64url");

/** JWT HS256 sin dependencias (el SDK web de Vapi solo necesita el token ya firmado). */
export function signVapiJwt(payload: Record<string, unknown>, secret: string): string {
  const head = b64url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const body = b64url(JSON.stringify(payload));
  const sig = createHmac("sha256", secret).update(`${head}.${body}`).digest("base64url");
  return `${head}.${body}.${sig}`;
}

/** Origen (esquema + host + puerto) de una petición; solo http(s). */
export function cleanOrigin(raw: string | null | undefined): string | null {
  try {
    const u = new URL(String(raw ?? ""));
    return u.protocol === "https:" || u.protocol === "http:" ? u.origin : null;
  } catch {
    return null;
  }
}

/**
 * Organización y asistente, leídos del propio asistente conectado (GET /assistant/{id}: `orgId` es un campo obligatorio de
 * la respuesta, ver https://docs.vapi.ai/api-reference/assistants/get). No se usa GET /org: no está en la API pública de
 * Vapi y con una clave privada válida podía responder 401/403, lo que se tomaba por «clave rechazada».
 * Errores distintos y sin valores: clave rechazada (401), permisos insuficientes (403), asistente que no está en esa
 * cuenta (404), cuenta/respuesta inesperada y fallo de conexión.
 */
export async function assistantOrg(deps: VoiceSetupDeps, apiKey: string, assistantId: string): Promise<{ orgId: string; name: string | null; latestVersion: string | null }> {
  let res: Response;
  try {
    res = await deps.vapiFetch(`${VAPI_API}/assistant/${encodeURIComponent(assistantId)}`, { method: "GET", headers: { Authorization: `Bearer ${apiKey}` }, signal: AbortSignal.timeout(VAPI_TIMEOUT_MS) });
  } catch {
    throw new VoiceSetupError("BAD_GATEWAY", "No se ha podido conectar con Vapi. Inténtalo de nuevo en unos minutos.");
  }
  if (res.status === 401) throw new VoiceSetupError("PRECONDITION_FAILED", "Vapi no reconoce la clave guardada (401): vuelve a pegar la clave privada de tu cuenta.");
  if (res.status === 403) throw new VoiceSetupError("PRECONDITION_FAILED", "La clave guardada no tiene permiso para leer el asistente (403): usa la clave privada de la cuenta.");
  if (res.status === 404) throw new VoiceSetupError("PRECONDITION_FAILED", "El asistente conectado no existe en esta cuenta de Vapi (404): vuelve a elegir tu asistente.");
  if (!res.ok) throw new VoiceSetupError("BAD_GATEWAY", `Vapi ha respondido con un error (${res.status}) al leer el asistente. Inténtalo de nuevo en unos minutos.`);
  const j: any = await res.json().catch(() => null);
  const orgId = typeof j?.orgId === "string" && UUID_RE.test(j.orgId) ? j.orgId : null;
  if (!orgId) throw new VoiceSetupError("BAD_GATEWAY", "Vapi no ha devuelto el identificador de la organización del asistente.");
  return { orgId, name: typeof j?.name === "string" ? j.name : null, latestVersion: typeof j?.latestVersion === "string" ? j.latestVersion : null };
}

export interface WebTestToken {
  token: string;
  assistantId: string;
  assistantName: string | null;
  expiresInSeconds: number;
}

export async function mintWebTestToken(deps: VoiceSetupDeps, origin: string | null, actor: { id: number }): Promise<WebTestToken> {
  if (!deps.multi()) throw new VoiceSetupError("PRECONDITION_FAILED", "Disponible solo en empresas con su propia cuenta de Vapi.");
  const allowed = cleanOrigin(origin);
  if (!allowed) throw new VoiceSetupError("BAD_REQUEST", "No se ha podido identificar el dominio desde el que se hace la prueba.");
  const v = await deps.vault().resolve(VAPI_PROVIDER);
  if (!v.apiKey) throw new VoiceSetupError("PRECONDITION_FAILED", "Guarda antes la clave privada de tu cuenta de Vapi.");
  const assistantId = v.setupAssistantId;
  if (!assistantId || !UUID_RE.test(assistantId)) throw new VoiceSetupError("PRECONDITION_FAILED", "Conecta antes un asistente de Vapi (paso «Elige tu asistente»).");
  if (!deps.allow(`web-token:${deps.tenantId()}`)) throw new VoiceSetupError("TOO_MANY_REQUESTS", "Demasiadas pruebas seguidas. Espera unos minutos.");
  await deps.beforeVapi();
  const { orgId } = await assistantOrg(deps, v.apiKey, assistantId);
  const now = Math.floor(deps.now().getTime() / 1000);
  const token = signVapiJwt(
    {
      orgId,
      exp: now + WEB_TOKEN_TTL_SECONDS,
      token: { tag: "public", restrictions: { enabled: true, allowedOrigins: [allowed], allowedAssistantIds: [assistantId], allowTransientAssistant: false } },
    },
    v.apiKey,
  );
  // Auditoría sin valores
  console.warn(JSON.stringify({ ctx: "VoiceSetup", event: "web_test_token", user: actor.id, assistantId }));
  return { token, assistantId, assistantName: v.setupAssistantName || null, expiresInSeconds: WEB_TOKEN_TTL_SECONDS };
}
