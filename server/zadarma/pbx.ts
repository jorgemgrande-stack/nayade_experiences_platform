/**
 * Elephant Centralita: número principal, extensiones, grupo de atención, saludo y destino si nadie responde.
 *
 * Lo que la API de Zadarma permite (docs/zadarma/REFERENCIA_API.md) y lo que no:
 *  - Extensiones: crear (`/v1/pbx/internal/create/`), consultar, grabación y desvío. NO hay método para ponerles nombre:
 *    el nombre de la persona es de Elephant Connect y en el panel de Zadarma sigue como «Extensión N».
 *  - Grupo de atención: escenario IVR (`/v1/pbx/ivr/scenario/create/`) con las extensiones; la estrategia de cola
 *    (`queue_strategy`) y los retardos se fijan en la EDICIÓN, que usa cuerpo JSON cuya firma no está confirmada →
 *    «pendiente de validar con una cuenta real».
 *  - Destino si nadie responde: desvío de la extensión (`/v1/pbx/redirection/`, condición «noanswer») a buzón, teléfono o SIP.
 *  - Saludo: solo se puede subir un audio (mp3/wav) al menú de voz; Zadarma no sintetiza texto → «solo en el panel de Zadarma».
 *  - Horarios: el horario del autorespondedor del menú de voz se lee, pero no hay método documentado para crearlo → panel.
 */
import crypto from "node:crypto";
import { MODULE_LIMITS } from "../../shared/zadarma";
import { ZadarmaError } from "./client";
import { ZadarmaServiceError, assertRealActions, type ZadarmaDeps } from "./deps";

export const QUEUE_STRATEGIES = ["off", "random", "roundrobin", "leastrecent", "rrmemory", "fewestcalls"] as const;
export type QueueStrategy = (typeof QUEUE_STRATEGIES)[number];

export interface PbxConfig {
  /** Número de empresa que entra por esta centralita (de «Mis números»). */
  mainNumber: string | null;
  greeting: { text: string };
  extensions: Array<{ number: string; name: string }>;
  groups: Array<{ id: string; name: string; members: string[]; strategy: QueueStrategy; ringSeconds: number }>;
  /** Qué pasa si nadie responde. */
  fallback: { type: "voicemail" | "phone" | "extension" | "hangup"; destination: string | null };
  /** Destino humano al que Voice transfiere una conversación (extensión o teléfono). */
  voiceTransfer: { destination: string | null; message: string | null };
}

/**
 * Autorización del titular de la cuenta de Zadarma para que Elephant Connect configure su centralita por la API.
 * Es un registro, no un permiso nuevo: quien podía configurar la centralita sigue siendo el mismo (módulo «pbx», administrador)
 * y quien no podía, sigue sin poder. Se guarda dentro de la propia configuración de la centralita (sin migración) y la
 * revocación la puede hacer el mismo administrador desde la interfaz. No contiene ninguna credencial.
 */
export interface PbxAuthorization { holderName: string; grantedAt: string; grantedBy: number | null }
export interface PbxAuthorizationEvent { action: "granted" | "revoked"; at: string; by: number | null; holderName: string }
export interface PbxAuthorizationState { current: PbxAuthorization | null; history: PbxAuthorizationEvent[] }
const AUTH_HISTORY_MAX = 20;
const EMPTY_AUTH: PbxAuthorizationState = { current: null, history: [] };
function parseAuth(v: unknown): PbxAuthorizationState {
  const a = (v ?? {}) as Partial<PbxAuthorizationState>;
  return { current: a.current ?? null, history: Array.isArray(a.history) ? a.history.slice(-AUTH_HISTORY_MAX) : [] };
}

export const EMPTY_PBX: PbxConfig = { mainNumber: null, greeting: { text: "" }, extensions: [], groups: [], fallback: { type: "voicemail", destination: null }, voiceTransfer: { destination: null, message: null } };

export function validatePbx(c: PbxConfig): string[] {
  const out: string[] = [];
  const L = MODULE_LIMITS;
  if (c.greeting.text.length > L.greetingMax) out.push(`El saludo no puede superar ${L.greetingMax} caracteres.`);
  if (c.extensions.length > L.extensionsMax) out.push(`Como máximo ${L.extensionsMax} extensiones.`);
  if (c.groups.length > L.groupsMax) out.push(`Como máximo ${L.groupsMax} grupos.`);
  const nums = new Set<string>();
  for (const e of c.extensions) {
    if (!/^\d{3}$/.test(e.number)) out.push(`La extensión «${e.number}» debe tener tres cifras (100-999).`);
    if (nums.has(e.number)) out.push(`La extensión ${e.number} está repetida.`);
    nums.add(e.number);
    if (!e.name.trim() || e.name.length > 60) out.push(`La extensión ${e.number} necesita un nombre de hasta 60 caracteres.`);
  }
  const ids = new Set<string>();
  for (const g of c.groups) {
    if (!g.name.trim() || g.name.length > 60) out.push("Cada grupo necesita un nombre de hasta 60 caracteres.");
    if (ids.has(g.id)) out.push(`El grupo «${g.name}» está repetido.`);
    ids.add(g.id);
    if (!g.members.length) out.push(`El grupo «${g.name}» no tiene miembros.`);
    for (const m of g.members) if (!nums.has(m)) out.push(`El grupo «${g.name}» incluye la extensión ${m}, que no existe.`);
    if (!(QUEUE_STRATEGIES as readonly string[]).includes(g.strategy)) out.push(`Estrategia no válida en «${g.name}».`);
    if (!Number.isInteger(g.ringSeconds) || g.ringSeconds < 5 || g.ringSeconds > 120) out.push(`El tiempo de llamada de «${g.name}» debe estar entre 5 y 120 segundos.`);
  }
  const f = c.fallback;
  if (f.type === "phone" && !/^\+\d{8,15}$/.test(f.destination ?? "")) out.push("El teléfono de desvío debe estar en formato internacional (+34...).");
  if (f.type === "extension" && !nums.has(f.destination ?? "")) out.push("La extensión de desvío no existe.");
  const v = c.voiceTransfer.destination;
  if (v && !/^\+\d{8,15}$/.test(v) && !nums.has(v)) out.push("El destino humano de Voice debe ser una extensión de la lista o un teléfono internacional.");
  return out;
}

/** Recursos que ya se crearon en Zadarma: aplicar la misma configuración otra vez los reutiliza (nada se duplica) y un fallo a medias se retoma. */
export interface PbxRefs {
  extensions: string[];
  ivrMenuId: string | null;
  scenarios: Record<string, { id: string; sig: string }>;
  redirects: Record<string, string>;
}
export const EMPTY_REFS: PbxRefs = { extensions: [], ivrMenuId: null, scenarios: {}, redirects: {} };
const sha = (v: unknown) => crypto.createHash("sha1").update(JSON.stringify(v)).digest("hex");
/** Lo que importa para Zadarma de una configuración (no el texto del saludo ni el destino humano de Voice, que no se aplican allí). */
export const applySignature = (c: PbxConfig) => sha({ main: c.mainNumber, ext: c.extensions, groups: c.groups, fb: c.fallback });

export type ApplyState = "applied" | "simulated" | "panel_only" | "pending_validation" | "skipped" | "error";
export interface ApplyItem { item: string; state: ApplyState; note: string }

/** Login SIP completo de una extensión a partir de la lista de la cuenta: «<cuenta>-100»; si solo hay la cuenta, se compone. */
/**
 * Login SIP completo de una extensión. Orden: (1) un login ya listado por el proveedor que acabe en «-<extensión>»;
 * (2) la cuenta que fija la administración («<cuenta>-<extensión>»). Nunca se compone a partir de una línea SIP suelta:
 * una línea numérica del listado NO es el prefijo de las extensiones de la centralita.
 */
export function pickSipLogin(logins: string[], extension: string, account?: string | null): string | null {
  const exact = logins.find((l) => l.endsWith(`-${extension}`));
  if (exact) return exact;
  return account && /^\d{4,10}$/.test(account) ? `${account}-${extension}` : null;
}

export class PbxService {
  constructor(private readonly d: ZadarmaDeps) {}

  async get(): Promise<{ config: PbxConfig; appliedAt: string | null; mainNumberOptions: string[] }> {
    const [saved, nums] = await Promise.all([this.d.store.pbxConfig(), this.d.store.numbers()]);
    const options = nums.filter((n) => n.status === "active" && n.capabilities.voiceIn).map((n) => n.e164);
    const assigned = nums.find((n) => n.assignments.some((a) => a.module === "pbx"));
    const { authorization: _auth, webPhone: _wp, ...rest } = (saved?.config ?? {}) as Partial<PbxConfig> & { authorization?: unknown; webPhone?: unknown };
    const config: PbxConfig = { ...EMPTY_PBX, ...rest, mainNumber: (rest.mainNumber ?? assigned?.e164) ?? null };
    return { config, appliedAt: saved?.appliedAt ?? null, mainNumberOptions: options };
  }

  async save(config: PbxConfig, actor: number | null) {
    const problems = validatePbx(config);
    if (problems.length) throw new ZadarmaServiceError("invalid_input", problems[0]);
    if (config.mainNumber) {
      const n = await this.d.store.numberByE164(config.mainNumber);
      if (!n || n.status !== "active" || !n.capabilities.voiceIn) throw new ZadarmaServiceError("precondition", "El número principal debe ser uno de tus números activos con llamadas entrantes.");
      await this.d.store.assign(n.id, "pbx", null, actor);
    }
    await this.persist(config, actor);
  }

  /** Guarda la configuración conservando siempre el registro de autorización (que el cliente nunca envía ni puede sobrescribir). */
  private async persist(config: PbxConfig, actor: number | null) {
    const cur = (await this.d.store.pbxConfig())?.config as { authorization?: unknown; webPhone?: unknown } | undefined;
    await this.d.store.savePbxConfig({ ...config, authorization: parseAuth(cur?.authorization), webPhone: cur?.webPhone }, actor);
  }

  async authorization(): Promise<PbxAuthorizationState & { requiredForRealApply: boolean }> {
    const saved = await this.d.store.pbxConfig();
    return { ...parseAuth((saved?.config as { authorization?: unknown } | undefined)?.authorization), requiredForRealApply: this.d.mode() !== "simulated" };
  }

  /** El titular (o quien actúa con su autorización escrita) declara que Elephant Connect puede configurar su centralita. */
  async authorize(holderName: string, actor: number | null): Promise<PbxAuthorizationState> {
    const name = holderName.trim();
    if (name.length < 2 || name.length > 120) throw new ZadarmaServiceError("invalid_input", "Indica el nombre del titular de la cuenta de Zadarma (2 a 120 caracteres).");
    const { config } = await this.get();
    const st = parseAuth(((await this.d.store.pbxConfig())?.config as { authorization?: unknown } | undefined)?.authorization);
    const at = new Date().toISOString();
    const next: PbxAuthorizationState = { current: { holderName: name, grantedAt: at, grantedBy: actor }, history: [...st.history, { action: "granted" as const, at, by: actor, holderName: name }].slice(-AUTH_HISTORY_MAX) };
    await this.d.store.savePbxConfig({ ...config, authorization: next, webPhone: ((await this.d.store.pbxConfig())?.config as { webPhone?: unknown } | undefined)?.webPhone }, actor);
    return next;
  }

  async revokeAuthorization(actor: number | null): Promise<PbxAuthorizationState> {
    const { config } = await this.get();
    const st = parseAuth(((await this.d.store.pbxConfig())?.config as { authorization?: unknown } | undefined)?.authorization);
    if (!st.current) return st;
    const next: PbxAuthorizationState = { current: null, history: [...st.history, { action: "revoked" as const, at: new Date().toISOString(), by: actor, holderName: st.current.holderName }].slice(-AUTH_HISTORY_MAX) };
    await this.d.store.savePbxConfig({ ...config, authorization: next, webPhone: ((await this.d.store.pbxConfig())?.config as { webPhone?: unknown } | undefined)?.webPhone }, actor);
    return next;
  }

  /** Destino humano al que Voice transfiere una conversación: una extensión de la centralita o un teléfono internacional. */
  async saveVoiceTransfer(destination: string | null, message: string | null, actor: number | null) {
    const { config } = await this.get();
    const next: PbxConfig = { ...config, voiceTransfer: { destination: destination?.trim() || null, message: message?.trim().slice(0, 200) || null } };
    const problems = validatePbx(next);
    if (problems.length) throw new ZadarmaServiceError("invalid_input", problems[0]);
    await this.persist(next, actor);
    return next.voiceTransfer;
  }

  /**
   * Aplica lo que la API permite y devuelve, elemento a elemento, qué quedó hecho y qué no. Es REPETIBLE: los recursos creados se
   * guardan en cuanto existen (menú de voz, escenarios, extensiones) y una segunda aplicación los reutiliza; si una aplicación se
   * corta a medias, la siguiente continúa donde quedó. Lo que Zadarma no deja crear o editar por la API se dice aparte.
   */
  async apply(): Promise<ApplyItem[]> {
    const { config } = await this.get();
    if (!config.mainNumber) throw new ZadarmaServiceError("precondition", "Elige primero el número principal.");
    assertRealActions(this.d, "La aplicación de la centralita en Zadarma", "pbx_apply");
    if (this.d.mode() !== "simulated" && !(await this.authorization()).current) throw new ZadarmaServiceError("precondition", "Falta la autorización del titular de la cuenta de Zadarma. Regístrala en Centralita antes de aplicar cambios.");
    const sim = this.d.mode() === "simulated";
    const done: ApplyState = sim ? "simulated" : "applied";
    const out: ApplyItem[] = [];
    const api = await this.d.api().catch((e) => { throw e instanceof ZadarmaError ? new ZadarmaServiceError("precondition", "Falta la cuenta de telefonía activa.") : e; });
    const stored = await this.d.store.pbxRefs();
    const refs: PbxRefs = { ...EMPTY_REFS, ...(stored.refs as Partial<PbxRefs> | null), extensions: [...((stored.refs as PbxRefs | null)?.extensions ?? [])], scenarios: { ...((stored.refs as PbxRefs | null)?.scenarios ?? {}) }, redirects: { ...((stored.refs as PbxRefs | null)?.redirects ?? {}) } };
    const hash = applySignature(config);
    const save = () => this.d.store.savePbxRefs(refs);
    // Centralita que ya funciona y que Elephant no creó: aplicar crearía otra encima y cambiaría cómo entran las llamadas.
    if (!refs.ivrMenuId) {
      const running = await api.ivrMenus().catch((e) => { throw e instanceof ZadarmaError ? new ZadarmaServiceError("unavailable", "No se ha podido comprobar qué centralita hay hoy en Zadarma: no se ha cambiado nada.") : e; });
      if (running.length) throw new ZadarmaServiceError("precondition", "Tu cuenta de Zadarma ya tiene una centralita en funcionamiento (menú de voz) que Elephant no ha creado. No se ha cambiado nada para no sobrescribirla: gestiona los cambios en el panel de Zadarma.");
    }
    let failed = false;
    try {
      const existing = new Set(await api.listExtensions());
      for (const e of config.extensions) {
        const label = `Extensión ${e.number} (${e.name})`;
        if (existing.has(e.number)) { out.push({ item: label, state: "skipped", note: "Ya existe en Zadarma: se reutiliza." }); continue; }
        await api.createExtensions(Number(e.number), 1);
        existing.add(e.number);
        if (!refs.extensions.includes(e.number)) refs.extensions.push(e.number);
        await save();
        out.push({ item: label, state: done, note: "Creada en Zadarma. El nombre «" + e.name + "» se muestra en Elephant Connect; Zadarma no permite ponerlo por la API." });
      }
      if (config.groups.length) {
        if (!refs.ivrMenuId) { refs.ivrMenuId = (await api.createIvr()).menuId; await save(); }
        for (const g of config.groups) {
          const sig = sha({ name: g.name, members: g.members, strategy: g.strategy, ring: g.ringSeconds, main: config.mainNumber });
          const prev = refs.scenarios[g.id];
          if (prev && prev.sig === sig) out.push({ item: `Grupo «${g.name}»`, state: "skipped", note: "Ya está creado en Zadarma: se reutiliza el mismo escenario." });
          else if (prev) out.push({ item: `Grupo «${g.name}»`, state: "pending_validation", note: "El grupo cambió. Editar un escenario ya creado usa un cuerpo JSON cuya firma Zadarma no documenta: se valida con una cuenta real. No se crea otro escenario para no duplicar." });
          else {
            const sc = await api.createScenario(refs.ivrMenuId, 0, { title: g.name, queueStrategy: g.strategy, members: g.members.map((m, i) => ({ extension: m, delay: g.strategy === "off" ? i * g.ringSeconds : 0, duration: g.ringSeconds })) }, [config.mainNumber]);
            refs.scenarios[g.id] = { id: sc.scenarioId, sig };
            await save();
            out.push({ item: `Grupo «${g.name}»`, state: done, note: "Escenario creado con sus extensiones." });
          }
          out.push({ item: `Reparto del grupo «${g.name}» (${g.strategy})`, state: "pending_validation", note: "La estrategia de cola y los retardos se fijan editando el escenario con un cuerpo JSON cuya firma Zadarma no documenta: se valida con una cuenta real." });
        }
        for (const id of Object.keys(refs.scenarios)) if (!config.groups.some((g) => g.id === id)) out.push({ item: "Grupo retirado de la configuración", state: "pending_validation", note: "El escenario sigue en Zadarma: su borrado por API no está confirmado. Quítalo en el panel de Zadarma si ya no lo quieres." });
      }
      const f = config.fallback;
      const target = config.groups[0]?.members ?? config.extensions.map((e) => e.number);
      if (f.type !== "hangup") {
        const sig = sha({ f, main: config.mainNumber });
        let applied = 0;
        const kept: string[] = [];
        for (const ext of target) {
          if (refs.redirects[ext] === sig) continue;
          // Extensión que ya existía y Elephant no creó: su desvío actual no se puede leer, así que no se sustituye.
          if (!refs.redirects[ext] && !refs.extensions.includes(ext)) { kept.push(ext); continue; }
          await api.setRedirection({ extension: ext, status: "on", type: f.type === "extension" ? "sip" : f.type, destination: f.destination ?? undefined, condition: "noanswer" });
          refs.redirects[ext] = sig;
          applied++;
          await save();
        }
        if (kept.length) out.push({ item: `Desvío de ${kept.join(", ")}`, state: "panel_only", note: "Estas extensiones ya existían en Zadarma: su desvío actual no se puede leer y no se sustituye. Ajústalo en el panel de Zadarma." });
        if (applied || !kept.length) out.push({ item: "Si nadie responde", state: applied ? done : "skipped", note: applied ? (f.type === "voicemail" ? "Buzón de voz de Zadarma." : `Desvío a ${f.destination}.`) : "Ya estaba aplicado." });
      } else out.push({ item: "Si nadie responde", state: "skipped", note: "Se cuelga: no hay desvío que configurar." });
    } catch (e) {
      if (e instanceof ZadarmaError) {
        failed = true;
        out.push({ item: "Aplicación en Zadarma", state: "error", note: (e.providerMessage ?? e.message) + " Lo ya creado se conserva: al volver a aplicar se continúa sin duplicar." });
      } else throw e;
    }
    out.push({ item: "Saludo", state: "panel_only", note: "Zadarma solo admite un audio (mp3 o wav) subido al menú de voz; no sintetiza texto. Sube el audio en su panel: «Centralita → Menú de voz»." });
    out.push({ item: "Horarios", state: "panel_only", note: "El horario del menú de voz no tiene método documentado para crearse por la API: se configura en el panel de Zadarma." });
    if (!failed) await this.d.store.markPbxApplied(hash);
    return out;
  }

  /**
   * Trae a la centralita de Big Elephant las extensiones que YA existen en Zadarma y faltan aquí. Solo lee del proveedor y solo añade
   * en local: nunca modifica ni borra nada de Zadarma ni pisa lo guardado. Así ambas configuraciones se parecen sin sobrescribir la operativa.
   */
  async importExtensionsFromProvider(actor: number | null) {
    assertRealActions(this.d, "La lectura de las extensiones de Zadarma", "webphone_key");
    const { config } = await this.get();
    let remote: string[];
    try {
      remote = await (await this.d.api()).listExtensions();
    } catch (e) {
      throw e instanceof ZadarmaError ? new ZadarmaServiceError("unavailable", e.message) : e;
    }
    const known = new Set(config.extensions.map((e) => e.number));
    const added = remote.filter((n) => /^\d{3}$/.test(n) && !known.has(n)).sort();
    if (added.length) await this.persist({ ...config, extensions: [...config.extensions, ...added.map((n) => ({ number: n, name: `Extensión ${n}` }))] }, actor);
    return { added, total: known.size + added.length };
  }

  /** Aviso de llamadas de Zadarma: dirección actual y si es la de esta empresa (solo lectura). */
  async callWebhookStatus() {
    assertRealActions(this.d, "La lectura del aviso de llamadas", "webphone_key");
    const mine = this.d.webhookUrl();
    try {
      const i = await (await this.d.api()).callWebhookInfo();
      return { ...i, expected: mine, registered: !!mine && i.url === mine, foreign: !!i.url && i.url !== mine };
    } catch (e) {
      throw e instanceof ZadarmaError ? new ZadarmaServiceError("unavailable", e.message) : e;
    }
  }

  /** Registra el aviso de llamadas SOLO si la cuenta no tiene ninguno (o ya es el de esta empresa): nunca sustituye uno ajeno. */
  async registerCallWebhook() {
    const mine = this.d.webhookUrl();
    if (!mine || !/^https:\/\//.test(mine)) throw new ZadarmaServiceError("invalid_input", "La empresa no tiene una dirección pública para los avisos.");
    assertRealActions(this.d, "El registro del aviso de llamadas", "pbx_apply");
    const before = await this.callWebhookStatus();
    if (before.foreign) throw new ZadarmaServiceError("conflict", `La cuenta ya tiene otro aviso de llamadas (${before.url}). No se sustituye: revísalo en Zadarma.`);
    if (before.registered && before.notifications.notify_start && before.notifications.notify_end) return { ...before, action: "none" as const };
    try {
      await (await this.d.api()).setCallWebhook(mine, { start: true, internal: true, end: true, outStart: true, outEnd: true, answer: true });
    } catch (e) {
      throw e instanceof ZadarmaError ? new ZadarmaServiceError("unavailable", e.message) : e;
    }
    return { ...(await this.callWebhookStatus()), action: "registered" as const };
  }

  /** Estado de la integración WebRTC en Zadarma y si el dominio de la empresa está autorizado (solo lectura). */
  async webrtcStatus(domain: string) {
    assertRealActions(this.d, "La lectura de la integración del teléfono web", "webphone_key");
    try {
      const i = await (await this.d.api()).webrtcInfo();
      return { ...i, domain, domainAuthorized: i.domains.some((x) => x.toLowerCase() === domain.toLowerCase()) };
    } catch (e) {
      throw e instanceof ZadarmaError ? new ZadarmaServiceError("unavailable", e.message) : e;
    }
  }

  /** Deja autorizado el dominio: crea la integración si no existe o añade el dominio si falta. Conserva lo existente y no duplica. */
  async webrtcEnsureDomain(domain: string) {
    if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/i.test(domain)) throw new ZadarmaServiceError("invalid_input", "Dominio no válido.");
    assertRealActions(this.d, "El alta del dominio del teléfono web", "pbx_apply");
    const api = await this.d.api();
    try {
      const before = await this.webrtcStatus(domain);
      if (before.domainAuthorized) return { ...before, action: "none" as const };
      if (!before.exists) await api.webrtcCreate(domain); else await api.webrtcAddDomain(domain);
      return { ...(await this.webrtcStatus(domain)), action: before.exists ? ("domain_added" as const) : ("created" as const) };
    } catch (e) {
      throw e instanceof ZadarmaError ? new ZadarmaServiceError("unavailable", e.message) : e;
    }
  }

  /** Clave de 72 h para el widget de teléfono web (WebRTC) de una extensión. */
  async webPhoneKey(extension: string, account?: string | null) {
    if (!/^\d{3}$/.test(extension)) throw new ZadarmaServiceError("invalid_input", "Extensión no válida.");
    assertRealActions(this.d, "La emisión de claves del teléfono web", "webphone_key");
    const { config } = await this.get();
    if (!config.extensions.some((e) => e.number === extension)) throw new ZadarmaServiceError("not_found", "Esa extensión no está en tu centralita.");
    try {
      const api = await this.d.api();
      // El widget y la clave exigen el login completo de la extensión («<cuenta>-<extensión>»), no solo los tres dígitos.
      const login = pickSipLogin(await api.listSipLogins(), extension, account);
      if (!login) throw new ZadarmaServiceError("not_found", "Falta la cuenta SIP de la centralita (el número que precede al guion en el login de la extensión, p. ej. 612724 en 612724-100): indícala en los ajustes del teléfono web.");
      return { ...(await api.webrtcKey(login)), login, simulated: this.d.mode() === "simulated", validForHours: 72 };
    } catch (e) {
      throw e instanceof ZadarmaError ? new ZadarmaServiceError("unavailable", e.message) : e;
    }
  }
}
