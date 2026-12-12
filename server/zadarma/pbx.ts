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
import { MODULE_LIMITS } from "../../shared/zadarma";
import { ZadarmaError } from "./client";
import { ZadarmaServiceError, type ZadarmaDeps } from "./deps";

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

export type ApplyState = "applied" | "simulated" | "panel_only" | "pending_validation" | "skipped" | "error";
export interface ApplyItem { item: string; state: ApplyState; note: string }

export class PbxService {
  constructor(private readonly d: ZadarmaDeps) {}

  async get(): Promise<{ config: PbxConfig; appliedAt: string | null; mainNumberOptions: string[] }> {
    const [saved, nums] = await Promise.all([this.d.store.pbxConfig(), this.d.store.numbers()]);
    const options = nums.filter((n) => n.status === "active" && n.capabilities.voiceIn).map((n) => n.e164);
    const assigned = nums.find((n) => n.assignments.some((a) => a.module === "pbx"));
    const config: PbxConfig = { ...EMPTY_PBX, ...(saved?.config as Partial<PbxConfig> | undefined), mainNumber: ((saved?.config as PbxConfig | undefined)?.mainNumber ?? assigned?.e164) ?? null };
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
    await this.d.store.savePbxConfig(config, actor);
  }

  /** Destino humano al que Voice transfiere una conversación: una extensión de la centralita o un teléfono internacional. */
  async saveVoiceTransfer(destination: string | null, message: string | null, actor: number | null) {
    const { config } = await this.get();
    const next: PbxConfig = { ...config, voiceTransfer: { destination: destination?.trim() || null, message: message?.trim().slice(0, 200) || null } };
    const problems = validatePbx(next);
    if (problems.length) throw new ZadarmaServiceError("invalid_input", problems[0]);
    await this.d.store.savePbxConfig(next, actor);
    return next.voiceTransfer;
  }

  /** Aplica lo que la API permite y devuelve, elemento a elemento, qué quedó hecho y qué no. */
  async apply(): Promise<ApplyItem[]> {
    const { config } = await this.get();
    if (!config.mainNumber) throw new ZadarmaServiceError("precondition", "Elige primero el número principal.");
    const sim = this.d.mode() === "simulated";
    const done: ApplyState = sim ? "simulated" : "applied";
    const out: ApplyItem[] = [];
    const api = await this.d.api().catch((e) => { throw e instanceof ZadarmaError ? new ZadarmaServiceError("precondition", "Falta la cuenta de telefonía activa.") : e; });
    try {
      const existing = new Set(await api.listExtensions());
      for (const e of config.extensions) {
        if (!existing.has(e.number)) await api.createExtensions(Number(e.number), 1);
        out.push({ item: `Extensión ${e.number} (${e.name})`, state: done, note: "Creada en Zadarma. El nombre «" + e.name + "» se muestra en Elephant Connect; Zadarma no permite ponerlo por la API." });
      }
      if (config.groups.length) {
        const ivr = await api.createIvr();
        for (const g of config.groups) {
          await api.createScenario(ivr.menuId, 0, { title: g.name, queueStrategy: g.strategy, members: g.members.map((m, i) => ({ extension: m, delay: g.strategy === "off" ? i * g.ringSeconds : 0, duration: g.ringSeconds })) }, [config.mainNumber]);
          out.push({ item: `Grupo «${g.name}»`, state: done, note: "Escenario creado con sus extensiones." });
          out.push({ item: `Reparto del grupo «${g.name}» (${g.strategy})`, state: "pending_validation", note: "La estrategia de cola y los retardos se fijan editando el escenario con un cuerpo JSON cuya firma Zadarma no documenta: se valida con una cuenta real." });
        }
      }
      const f = config.fallback;
      const target = config.groups[0]?.members ?? config.extensions.map((e) => e.number);
      if (f.type !== "hangup") {
        for (const ext of target) await api.setRedirection({ extension: ext, status: "on", type: f.type === "extension" ? "sip" : f.type, destination: f.destination ?? undefined, condition: "noanswer" });
        out.push({ item: "Si nadie responde", state: done, note: f.type === "voicemail" ? "Buzón de voz de Zadarma." : `Desvío a ${f.destination}.` });
      } else out.push({ item: "Si nadie responde", state: "skipped", note: "Se cuelga: no hay desvío que configurar." });
    } catch (e) {
      if (e instanceof ZadarmaError) {
        out.push({ item: "Aplicación en Zadarma", state: "error", note: e.providerMessage ?? e.message });
        return out;
      }
      throw e;
    }
    out.push({ item: "Saludo", state: "panel_only", note: "Zadarma solo admite un audio (mp3 o wav) subido al menú de voz; no sintetiza texto. Sube el audio en su panel: «Centralita → Menú de voz»." });
    out.push({ item: "Horarios", state: "panel_only", note: "El horario del menú de voz no tiene método documentado para crearse por la API: se configura en el panel de Zadarma." });
    await this.d.store.markPbxApplied();
    return out;
  }

  /** Clave de 72 h para el widget de teléfono web (WebRTC) de una extensión. */
  async webPhoneKey(extension: string) {
    if (!/^\d{3}$/.test(extension)) throw new ZadarmaServiceError("invalid_input", "Extensión no válida.");
    const { config } = await this.get();
    if (!config.extensions.some((e) => e.number === extension)) throw new ZadarmaServiceError("not_found", "Esa extensión no está en tu centralita.");
    try {
      return { ...(await (await this.d.api()).webrtcKey(extension)), simulated: this.d.mode() === "simulated", validForHours: 72 };
    } catch (e) {
      throw e instanceof ZadarmaError ? new ZadarmaServiceError("unavailable", e.message) : e;
    }
  }
}
