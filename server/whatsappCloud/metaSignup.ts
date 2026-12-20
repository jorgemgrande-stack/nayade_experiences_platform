/**
 * «Conectar con Meta» (Embedded Signup v4 con Facebook Login for Business): la empresa autoriza su número en la ventana
 * de Meta y Elephant hace el resto con la app de Big Elephant.
 *
 *  - Apagado salvo que el servidor tenga ES_WA_APP_ID, ES_WA_APP_SECRET y ES_WA_SIGNUP_CONFIG_ID y la empresa esté en
 *    ES_WA_SIGNUP_TENANTS (lista separada por comas; vacía = ninguna; `*` = todas las que tengan el módulo). El secreto de la app solo vive en el servidor.
 *  - El progreso se guarda cifrado en la bóveda de la empresa (campos ocultos de `whatsapp_cloud`): reintentar retoma el
 *    paso que falló sin volver a autorizar, sin registrar dos veces el número y sin crear otra conexión.
 *  - Un número que nuestra app ya envía a la dirección de OTRA empresa no se conecta ni se toca.
 *  - La conexión manual no se sobrescribe: hay que quitarla antes.
 */
import { normalizeHost } from "../_core/tenantRegistry/host";
import { createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import type { MetaSignupProgress } from "../../shared/whatsappCloud";
import { GraphError, NUMBER_UNVERIFIED_CODE, PHONE_ID_RE, WABA_ID_RE, accountHasPhone, exchangeSignupCode, registerPhone, subscribeApp, subscribedApps, type GraphFetch } from "./graph";
import type { WhatsappActivity } from "./store";

export interface MetaPlatform {
  appId: string;
  appSecret: string;
  configId: string;
  tenants: ReadonlySet<string>;
  /** Dominio único donde se abre la ventana de Meta; sin él, el de la propia empresa. */
  origin: string | null;
}

export function metaPlatform(env: Record<string, string | undefined> = process.env): MetaPlatform | null {
  const t = (k: string) => (env[k] ?? "").trim();
  const appId = t("ES_WA_APP_ID");
  const appSecret = t("ES_WA_APP_SECRET");
  const configId = t("ES_WA_SIGNUP_CONFIG_ID");
  if (!/^\d{5,30}$/.test(appId) || !appSecret || !/^\d{5,30}$/.test(configId)) return null;
  const origin = t("ES_WA_SIGNUP_ORIGIN").replace(/\/+$/, "");
  return { appId, appSecret, configId, tenants: new Set(t("ES_WA_SIGNUP_TENANTS").split(",").map((s) => s.trim()).filter(Boolean)), origin: /^https:\/\/[^/]+$/.test(origin) ? origin : null };
}

/**
 * Host del origen central de la ventana de Meta (ES_WA_SIGNUP_ORIGIN), ya normalizado. Es el único host, fuera de las
 * empresas, donde se sirve la ventana: sin origen central o sin app configurada, ninguno.
 */
export function signupCentralHost(p: MetaPlatform | null): string | null {
  if (!p?.origin) return null;
  try {
    return normalizeHost(new URL(p.origin).host);
  } catch {
    return null;
  }
}

/** `*` abre el botón a cualquier empresa: así una compra nueva no necesita que toquemos la configuración. */
export const signupEnabledFor = (p: MetaPlatform, tenantId: string): boolean => p.tenants.has("*") || p.tenants.has(tenantId);

/**
 * En las conexiones hechas con el botón, Meta firma los mensajes con el secreto de NUESTRA app: se añade en memoria,
 * nunca se guarda en la bóveda de la empresa. Una clave secreta propia (conexión manual) tiene preferencia.
 */
export function withPlatformSecret(v: Record<string, string>, p: MetaPlatform | null = metaPlatform()): Record<string, string> {
  return p && v.connectionMode === "platform" && !(v.appSecret ?? "").trim() ? { ...v, appSecret: p.appSecret } : v;
}

// ── Estado firmado de la ventana de Meta ─────────────────────────────────────

export interface SignupState {
  tenantId: string;
  userId: number;
  /** Único origen al que la ventana devuelve la autorización. */
  returnOrigin: string;
  expiresAt: number;
}

export const SIGNUP_STATE_MINUTES = 30;
const mac = (p: MetaPlatform, body: string) => createHmac("sha256", `wa-signup-state:${p.appSecret}`).update(body).digest("base64url");

export function signState(p: MetaPlatform, s: Omit<SignupState, "expiresAt">, now = new Date()): string {
  const body = Buffer.from(JSON.stringify({ ...s, expiresAt: now.getTime() + SIGNUP_STATE_MINUTES * 60_000, n: randomBytes(8).toString("hex") })).toString("base64url");
  return `${body}.${mac(p, body)}`;
}

export function readState(p: MetaPlatform, token: unknown, now = new Date()): SignupState | null {
  if (typeof token !== "string" || token.length > 1000) return null;
  const [body, signature, extra] = token.split(".");
  if (!body || !signature || extra !== undefined) return null;
  const expected = Buffer.from(mac(p, body));
  const given = Buffer.from(signature);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    const s = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    if (typeof s.tenantId !== "string" || !Number.isInteger(s.userId) || typeof s.returnOrigin !== "string" || !(s.expiresAt > now.getTime())) return null;
    return { tenantId: s.tenantId, userId: s.userId, returnOrigin: s.returnOrigin, expiresAt: s.expiresAt };
  } catch {
    return null;
  }
}

// ── Alta ─────────────────────────────────────────────────────────────────────

export interface SignupDeps {
  platform: MetaPlatform;
  fetch: GraphFetch;
  credentials: () => Promise<Record<string, string>>;
  /** Guarda en la bóveda de la empresa; un valor "" borra el campo. */
  save: (values: Record<string, string>) => Promise<void>;
  webhookUrl: () => string;
  activity: (phoneNumberId: string) => Promise<WhatsappActivity>;
  /** La respuesta automática queda apagada mientras se prueba la conexión nueva. */
  pauseAutoReplies: () => Promise<void>;
}

export class SignupError extends Error {
  constructor(
    message: string,
    readonly fix: string,
  ) {
    super(message);
    this.name = "SignupError";
  }
}

const AGAIN = "Pulsa «Conectar con Meta» y autoriza de nuevo.";
const RETRY = "Pulsa «Continuar conexión»: lo ya hecho se conserva.";
const VERIFY = "Verifícalo en tu Administrador de WhatsApp (Números de teléfono) y pulsa «Continuar conexión». Si no ves la opción de verificarlo, escríbenos.";
const manualInUse = (v: Record<string, string>) => !!(v.accessToken ?? "").trim() && v.connectionMode !== "platform";

/** El número tiene que ser de la cuenta autorizada y no estar sirviendo a otra empresa de Elephant. */
async function assertUsable(d: SignupDeps, c: { accessToken: string; wabaId: string; phoneNumberId: string }): Promise<void> {
  if (!(await accountHasPhone(d.fetch, c))) throw new SignupError("El número elegido no pertenece a la cuenta de WhatsApp Business autorizada.", AGAIN);
  const url = d.webhookUrl();
  const other = (await subscribedApps(d.fetch, c)).some((a) => a.appId === d.platform.appId && a.callbackUrl && a.callbackUrl !== url);
  if (other) throw new SignupError("Esta cuenta de WhatsApp Business ya está conectada a otra empresa en Elephant.", "Desconéctala allí (Configuración › Integraciones › WhatsApp Business › Quitar datos) o elige otro número.");
}

export async function signupProgress(d: SignupDeps, failure: MetaSignupProgress["failure"] = null): Promise<MetaSignupProgress> {
  const v = await d.credentials();
  const platform = v.connectionMode === "platform" && !!v.accessToken;
  const connected = platform && !!v.phoneNumberId && v.connectedPhoneId === v.phoneNumberId;
  const activity = connected ? await d.activity(v.phoneNumberId) : null;
  return {
    stage: connected ? "connected" : platform ? "in_progress" : "not_started",
    manualInUse: manualInUse(v),
    numberConnected: connected,
    needsVerification: platform && !connected && !!v.phoneNumberId && v.pendingVerificationPhoneId === v.phoneNumberId,
    firstMessageReceived: !!activity?.lastInboundAt,
    replyDelivered: !!activity?.lastDeliveredAt,
    failure,
  };
}

function failureOf(e: unknown): NonNullable<MetaSignupProgress["failure"]> {
  if (e instanceof SignupError) return { message: e.message, fix: e.fix };
  if (e instanceof GraphError) return { message: e.message, fix: e.code === NUMBER_UNVERIFIED_CODE ? VERIFY : e.kind === "rejected" ? AGAIN : RETRY };
  throw e;
}

/** Pasos que faltan tras la autorización: comprobar, suscribir la app y registrar el número. Repetible. */
export async function continueSignup(d: SignupDeps): Promise<MetaSignupProgress> {
  const v = await d.credentials();
  if (v.connectionMode !== "platform" || !v.accessToken || !v.wabaId || !v.phoneNumberId) return signupProgress(d);
  const c = { accessToken: v.accessToken, wabaId: v.wabaId, phoneNumberId: v.phoneNumberId };
  try {
    await assertUsable(d, c);
    const url = d.webhookUrl();
    if (!(await subscribedApps(d.fetch, c)).some((a) => a.appId === d.platform.appId && a.callbackUrl === url)) {
      await subscribeApp(d.fetch, c, { callbackUrl: url, verifyToken: v.verifyToken });
    }
    if (v.registeredPhoneId !== c.phoneNumberId) {
      // El PIN se guarda antes de usarlo: un reintento registra con el mismo
      const pin = /^\d{6}$/.test(v.signupPin ?? "") ? v.signupPin : String(randomInt(0, 1_000_000)).padStart(6, "0");
      await d.save({ signupPin: pin });
      try {
        await registerPhone(d.fetch, c, pin);
      } catch (e) {
        // Se recuerda para mostrar el estado también al volver a la pantalla
        if (e instanceof GraphError && e.code === NUMBER_UNVERIFIED_CODE) await d.save({ pendingVerificationPhoneId: c.phoneNumberId });
        throw e;
      }
      await d.save({ registeredPhoneId: c.phoneNumberId, pendingVerificationPhoneId: "" });
    }
    await d.save({ connectedPhoneId: c.phoneNumberId });
  } catch (e) {
    return signupProgress(d, failureOf(e));
  }
  return signupProgress(d);
}

/** La ventana de Meta ha terminado: canjea el código (caduca a los 5 minutos), guarda la conexión y la completa. */
export async function completeSignup(d: SignupDeps, input: { code: string; wabaId: string; phoneNumberId: string }): Promise<MetaSignupProgress> {
  if (!WABA_ID_RE.test(input.wabaId) || !PHONE_ID_RE.test(input.phoneNumberId)) return signupProgress(d, { message: "Meta no ha devuelto la cuenta y el número.", fix: AGAIN });
  const v = await d.credentials();
  if (manualInUse(v)) return signupProgress(d, { message: "Ya tienes una conexión configurada a mano.", fix: "Para usar «Conectar con Meta», quita antes sus datos en Configuración › Integraciones › WhatsApp Business." });
  let accessToken: string;
  try {
    accessToken = await exchangeSignupCode(d.fetch, { appId: d.platform.appId, appSecret: d.platform.appSecret, code: input.code });
  } catch (e) {
    if (!(e instanceof GraphError)) throw e;
    return signupProgress(d, { message: "La autorización ha caducado o Meta no la ha aceptado.", fix: AGAIN });
  }
  try {
    await assertUsable(d, { accessToken, wabaId: input.wabaId, phoneNumberId: input.phoneNumberId });
  } catch (e) {
    // Si Meta no responde, la autorización se guarda y se comprueba al continuar; cualquier otro fallo no guarda nada
    if (!(e instanceof GraphError && e.kind === "unavailable")) return signupProgress(d, failureOf(e));
  }
  const sameNumber = v.phoneNumberId === input.phoneNumberId;
  await d.save({
    connectionMode: "platform",
    accessToken,
    wabaId: input.wabaId,
    phoneNumberId: input.phoneNumberId,
    verifyToken: (v.verifyToken ?? "").length >= 24 ? v.verifyToken : randomBytes(24).toString("hex"),
    connectedPhoneId: "",
    ...(sameNumber ? {} : { registeredPhoneId: "", signupPin: "", pendingVerificationPhoneId: "" }),
  });
  await d.pauseAutoReplies();
  return continueSignup(d);
}
