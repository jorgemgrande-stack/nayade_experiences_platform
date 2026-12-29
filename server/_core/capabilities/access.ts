/**
 * Acceso a capacidades en el Core: caché corta por tenant con continuidad acotada si el registro cae
 * (después, falla cerrado), igual que las licencias de módulo. Solo se aplica en modo `multi`.
 */
import { getTenantId, getTenantMode } from "../tenant";
import { decide, type Decision } from "./model";
import { KNOWLEDGE_CAPABILITY, KNOWLEDGE_GRANTING_CAPABILITIES } from "../../../shared/knowledgeAccess";
import type { CapabilityReader } from "./store";
import { MemoryCapabilityStore } from "./store";

export interface CapabilityAccessOptions {
  ttlMs?: number;
  maxStaleMs?: number;
  now?: () => number;
  /** Fuerza la aplicación (por defecto, solo en TENANT_MODE=multi). */
  enforce?: boolean;
}

/**
 * Capacidades que, además de la propia, abren las pantallas y procedimientos de una capacidad (decisión comercial del
 * 25/12/2026): la IA de voz que hoy protege `voice-ai` es el producto Elephant Reception AI, que no exige Elephant Voice.
 * Es aditivo: quien ya tiene `voice-ai` conserva todo. La inversa NO existe: `reception-ai` no se abre con `voice-ai`.
 */
export const CAPABILITY_ALTERNATIVES: Readonly<Record<string, readonly string[]>> = {
  "voice-ai": ["reception-ai"],
  // Elephant Knowledge: derecho derivado de cualquier capacidad con IA (no existe como licencia propia)
  [KNOWLEDGE_CAPABILITY]: KNOWLEDGE_GRANTING_CAPABILITIES,
};

export class CapabilityAccess {
  private cache = new Map<string, { at: number; list: Awaited<ReturnType<CapabilityReader["list"]>> }>();
  private readonly ttl: number;
  private readonly maxStale: number;
  private readonly now: () => number;
  constructor(
    private reader: CapabilityReader,
    private opts: CapabilityAccessOptions = {},
  ) {
    this.ttl = opts.ttlMs ?? 30_000;
    this.maxStale = opts.maxStaleMs ?? 10 * 60_000;
    this.now = opts.now ?? Date.now;
  }
  /**
   * Se aplica en multi SOLO si CAPABILITY_ENFORCEMENT=on: las empresas creadas antes de este motor
   * no tienen licencias por capacidad y quedarían bloqueadas. Se activa cuando todas las tengan
   * aplicadas (alta, prueba o suscripción). Las pruebas lo fuerzan con `enforce`.
   */
  enforcing(): boolean {
    return this.opts.enforce ?? (getTenantMode() === "multi" && process.env.CAPABILITY_ENFORCEMENT === "on");
  }
  invalidate(tenantId?: string) {
    if (tenantId) this.cache.delete(tenantId);
    else this.cache.clear();
  }
  private async load(tenantId: string) {
    const t = this.now();
    const c = this.cache.get(tenantId);
    if (c && t - c.at < this.ttl) return c.list;
    try {
      const list = await this.reader.list(tenantId);
      this.cache.set(tenantId, { at: t, list });
      return list;
    } catch (e) {
      if (c && t - c.at <= this.maxStale) return c.list;
      throw e;
    }
  }
  /**
   * Licencias del tenant actual, para PRESENTACIÓN (menú y página de suscripción del panel).
   * No autoriza nada: la autorización sigue siendo `check` en cada operación. Lanza si no puede leerse.
   */
  async list(tenantId?: string) {
    return this.load(tenantId ?? getTenantId());
  }
  /**
   * Licencias del tenant en curso (con la misma caché), para mostrar el plan y aplicar sus límites.
   * `null` fuera de multiempresa. Lanza si no puede leerse (quien llama decide si falla cerrado).
   */
  async grants(tenantId?: string) {
    if (getTenantMode() !== "multi") return null;
    return this.load(tenantId ?? getTenantId());
  }
  /** Reloj de las decisiones (las pruebas lo fijan). */
  currentTime(): number {
    return this.now();
  }
  /** Decisión para el tenant actual. Lanza si no puede verificarse (quien llama falla cerrado). */
  /** `exact`: solo la capacidad nombrada, sin las alternativas (p. ej. la centralita se abre con `voice-ai` histórica, no con Reception AI). */
  async check(capabilityId: string, o: { write: boolean; siteId?: string | null; tenantId?: string; setup?: boolean; exact?: boolean }): Promise<Decision> {
    if (!this.enforcing()) return { allowed: true, status: "active" };
    const list = await this.load(o.tenantId ?? getTenantId());
    const opts = { write: o.write, siteId: o.siteId ?? null, now: this.now(), setup: o.setup };
    const first = decide(list, capabilityId, opts);
    if (first.allowed || o.exact) return first;
    // Licencias que abren también estas pantallas (Elephant Reception AI abre las de IA de voz): solo suman, nunca restan
    for (const alt of CAPABILITY_ALTERNATIVES[capabilityId] ?? []) {
      const d = decide(list, alt, opts);
      if (d.allowed) return d;
    }
    return first;
  }
}

let access: CapabilityAccess | null = null;
/** Lo llama el arranque multiempresa con el lector del registro. */
export function configureCapabilityAccess(reader: CapabilityReader, opts: CapabilityAccessOptions = {}): CapabilityAccess {
  access = new CapabilityAccess(reader, opts);
  return access;
}
export function getCapabilityAccess(): CapabilityAccess {
  if (!access) access = new CapabilityAccess(new MemoryCapabilityStore());
  return access;
}
export function _resetCapabilityAccessForTests(): void {
  access = null;
}
