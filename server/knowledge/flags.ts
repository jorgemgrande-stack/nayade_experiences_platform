/**
 * Banderas de integración de Elephant Knowledge con cada asistente, POR EMPRESA y POR CONSUMIDOR.
 *
 * Contrato (fijo; los módulos consumidores lo inyectan como `deps.flags = knowledgeFlags`):
 *   knowledgeFlags(tenant): Promise<KnowledgeFlagSet>
 *
 * Efectivo = !interruptorDeEmergencia && ajusteDeLaEmpresa[consumidor] === true
 *  - El ajuste de la empresa vive en SU base de datos (tabla knowledge_sources, filas `consumer:<nombre>`; sin migración nueva)
 *    y lo cambia un administrador desde Conocimiento → Asistentes. Todo nace APAGADO.
 *  - La variable `ES_KNOWLEDGE_<X>` es SOLO un interruptor de emergencia: `off`/`0`/`false`/`no` fuerza apagado en TODAS las
 *    empresas. Ya no enciende nada por sí sola: un valor histórico `on`/`1`/`true` o una lista de empresas NO activa a
 *    ninguna empresa sin ajuste propio (se ignora; el ajuste de la empresa manda).
 *  - Fallo al leer el ajuste, empresa vacía/ilegible o que no es la de la operación en curso ⇒ apagado (fail-closed). Nunca lanza.
 */
import { getTenantId } from "../_core/tenant";

export const KNOWLEDGE_CONSUMERS = ["whatsapp", "reception", "elea", "copilot", "voice_tool"] as const;
export type KnowledgeConsumer = (typeof KNOWLEDGE_CONSUMERS)[number];
export type KnowledgeFlagSet = Record<KnowledgeConsumer, boolean>;

export const KNOWLEDGE_ENV_NAME: Readonly<Record<KnowledgeConsumer, string>> = {
  whatsapp: "ES_KNOWLEDGE_WHATSAPP",
  reception: "ES_KNOWLEDGE_RECEPTION",
  elea: "ES_KNOWLEDGE_ELEA",
  copilot: "ES_KNOWLEDGE_COPILOT",
  voice_tool: "ES_KNOWLEDGE_VOICE_TOOL",
};

export const ALL_KNOWLEDGE_FLAGS_OFF: Readonly<KnowledgeFlagSet> = Object.freeze({ whatsapp: false, reception: false, elea: false, copilot: false, voice_tool: false });
export const offSet = (): KnowledgeFlagSet => ({ ...ALL_KNOWLEDGE_FLAGS_OFF });

/** Alias histórico del tipo (los adaptadores lo importan con este nombre). */
export type KnowledgeFlags = KnowledgeFlagSet;
/** Un conjunto ya resuelto o una función que lo resuelve (para inyectar `knowledgeFlags` tal cual). */
export type FlagsSource = KnowledgeFlagSet | ((tenant: string) => KnowledgeFlagSet | Promise<KnowledgeFlagSet>);

/** Resuelve la fuente de banderas sin lanzar nunca: cualquier fallo ⇒ todo apagado. */
export async function resolveFlags(src: FlagsSource | undefined, tenant = ""): Promise<KnowledgeFlagSet> {
  try {
    if (!src) return offSet();
    const f = typeof src === "function" ? await src(tenant) : src;
    return { ...offSet(), ...Object.fromEntries(KNOWLEDGE_CONSUMERS.map((c) => [c, f?.[c] === true])) } as KnowledgeFlagSet;
  } catch {
    return offSet();
  }
}

const KILL_VALUES = ["off", "0", "false", "no"];
/** Interruptor de emergencia: ¿la variable de entorno fuerza apagado este consumidor en todas las empresas? */
export function emergencyOff(consumer: KnowledgeConsumer, env: Record<string, string | undefined> = process.env): boolean {
  return KILL_VALUES.includes((env[KNOWLEDGE_ENV_NAME[consumer]] ?? "").trim().toLowerCase());
}

/** Combinación pura: efectivo = !emergencia && ajuste === true. */
export function effectiveFlags(setting: Partial<Record<KnowledgeConsumer, boolean>> | null | undefined, env: Record<string, string | undefined> = process.env): KnowledgeFlagSet {
  const out = offSet();
  for (const c of KNOWLEDGE_CONSUMERS) out[c] = !emergencyOff(c, env) && setting?.[c] === true;
  return out;
}

const TENANT_RE = /^[a-z0-9][a-z0-9_-]{0,62}$/;

export interface FlagsDeps {
  /** Ajustes guardados de la empresa EN CURSO (su base de datos). */
  readSettings: () => Promise<Partial<Record<KnowledgeConsumer, boolean>>>;
  /** Empresa de la operación en curso (para impedir leer el ajuste de otra). */
  currentTenant: () => string | null;
  env?: () => Record<string, string | undefined>;
}

export function makeKnowledgeFlags(deps: FlagsDeps, opts: { strict?: boolean } = {}): (tenant: string) => Promise<KnowledgeFlagSet> {
  return async (tenant: string) => {
    try {
      const t = typeof tenant === "string" ? tenant.trim().toLowerCase() : "";
      if (!TENANT_RE.test(t)) return offSet();
      const cur = deps.currentTenant();
      if (!cur || cur.toLowerCase() !== t) return offSet(); // la lectura va a la BD de la operación en curso: solo vale para esa empresa
      return effectiveFlags(await deps.readSettings(), (deps.env ?? (() => process.env))());
    } catch (e) {
      if (opts.strict) throw e;
      return offSet();
    }
  };
}

/** Lectura real: BD de la empresa en curso. Los módulos pesados se cargan solo al usarla. */
const realDeps: FlagsDeps = {
  // El ajuste de la empresa solo cuenta mientras conserve el derecho del asistente (un módulo cancelado deja de leer)
  readSettings: async () => {
    // Los módulos se cargan ANTES de lanzar las consultas: con un `await` entre ambas, la primera quedaba sin manejador y su
    // rechazo (BD caída) tumbaba el proceso como promesa no capturada
    const [{ readConsumerSettings }, { contractedConsumers }] = await Promise.all([import("./consumerFlags"), import("./rights")]);
    const [settings, contracted] = await Promise.all([readConsumerSettings(), contractedConsumers()]);
    return Object.fromEntries(Object.entries(settings).map(([c, on]) => [c, on && contracted[c as KnowledgeConsumer]]));
  },
  currentTenant: () => {
    try {
      return getTenantId();
    } catch {
      return null;
    }
  },
};
export const knowledgeFlags: (tenant: string) => Promise<KnowledgeFlagSet> = makeKnowledgeFlags(realDeps);
/** Igual, pero un fallo de lectura se propaga: para operaciones que escriben fuera según la bandera. */
export const knowledgeFlagsStrict: (tenant: string) => Promise<KnowledgeFlagSet> = makeKnowledgeFlags(realDeps, { strict: true });
