/**
 * Control del análisis antivirus de los adjuntos de soporte (activación desde el CRM por un superadmin).
 *
 * Reglas:
 *  - DENEGADO POR DEFECTO: sin activación explícita (ajuste versionado `support.attachments.antivirus`), NINGUNA empresa
 *    puede usar adjuntos aunque figure en la lista por empresa. Falla cerrado: ajuste ilegible o almacén caído = «no».
 *  - La activación NO simula ni contrata nada: se valida contra el servicio REAL (clamd responde y las firmas son
 *    recientes) y contra los requisitos de servidor. Si alguno falla, no se activa y se dice cuál.
 *  - No cambia variables ni infraestructura: el servicio clamd y el interruptor del servidor se preparan aparte.
 *  - Desactivar es inmediato y no borra nada; las cuarentenas, los permisos por empresa y la retirada siguen intactos.
 *  - Ninguna caída del antivirus abre descargas: este control solo AÑADE una condición a las ya existentes.
 */
import { z } from "zod";
import type { SettingsStore } from "../../crm/leadNotices";
import type { FileScanner, ScannerHealth } from "../files/scan/scanner";

export const ATTACHMENT_ANTIVIRUS_KEY = "support.attachments.antivirus";
/** Firmas más antiguas que esto no se aceptan para activar (mismo umbral que la alerta «firmas desactualizadas»). */
export const MAX_SIGNATURE_AGE_MS = 48 * 3600_000;

const stateSchema = z.object({ active: z.boolean(), by: z.string().min(1).max(120), at: z.number().int(), reason: z.string().min(1).max(500) }).strict();
export type AntivirusSetting = z.infer<typeof stateSchema>;

export class AntivirusError extends Error {
  constructor(public readonly code: "invalid_input" | "requirements_not_met", message: string, public readonly failed: string[] = []) {
    super(message);
  }
}

export interface AntivirusRequirement { id: "switch" | "table" | "scanner_configured" | "scan_enabled" | "scanner_up" | "signatures_fresh"; ok: boolean; label: string; detail: string }

export interface AntivirusStatus {
  active: boolean;
  setting: AntivirusSetting | null;
  version: number;
  requirements: AntivirusRequirement[];
  /** Todos los requisitos se cumplen AHORA: el botón de activar solo se ofrece con esto a true. */
  canActivate: boolean;
  scanner: { up: boolean; version: string | null; signaturesAt: number | null } | null;
}

export interface AntivirusDeps {
  settings: SettingsStore;
  /** `null` = sin servicio configurado (falta CLAMD_HOST). */
  scanner: FileScanner | null;
  /** CP_SUPPORT_ATTACHMENTS=on en el servidor. */
  switchOn: boolean;
  /** La tabla de adjuntos existe (migración 0024). */
  tableReady: boolean;
  /** CP_SUPPORT_ATTACHMENTS_SCAN=off (solo pruebas): nunca se acepta para activar. */
  scanOff?: boolean;
  now?: () => number;
}

export class AttachmentAntivirus {
  constructor(private d: AntivirusDeps) {}
  private now = () => (this.d.now ?? Date.now)();

  private async read(): Promise<{ setting: AntivirusSetting | null; version: number }> {
    const row = await this.d.settings.get(ATTACHMENT_ANTIVIRUS_KEY);
    const parsed = stateSchema.safeParse(row?.value);
    return { setting: parsed.success ? parsed.data : null, version: row?.version ?? 0 };
  }

  /** ¿Está activado el análisis? Cualquier fallo es «no». */
  async active(): Promise<boolean> {
    try {
      return (await this.read()).setting?.active === true;
    } catch {
      return false;
    }
  }

  private async requirements(): Promise<{ list: AntivirusRequirement[]; health: ScannerHealth | null }> {
    const d = this.d;
    let health: ScannerHealth | null = null;
    if (d.scanner) {
      try {
        health = await d.scanner.health();
      } catch {
        health = { up: false, version: null, signaturesAt: null, reason: "error" };
      }
    }
    const age = health?.signaturesAt != null ? this.now() - health.signaturesAt : null;
    const list: AntivirusRequirement[] = [
      { id: "switch", ok: d.switchOn, label: "Adjuntos habilitados en el servidor (CP_SUPPORT_ATTACHMENTS)", detail: d.switchOn ? "Habilitado" : "Apagado: lo habilita quien administra el servidor" },
      { id: "table", ok: d.tableReady, label: "Tabla de adjuntos aplicada (migración 0024)", detail: d.tableReady ? "Aplicada" : "No aplicada" },
      { id: "scan_enabled", ok: !d.scanOff, label: "Análisis no desactivado a propósito", detail: d.scanOff ? "CP_SUPPORT_ATTACHMENTS_SCAN=off (solo pruebas): no se puede activar así" : "Correcto" },
      { id: "scanner_configured", ok: !!d.scanner, label: "Servicio antivirus configurado (CLAMD_HOST)", detail: d.scanner ? "Configurado" : "Sin servicio antivirus: hay que desplegarlo y conectarlo (infraestructura)" },
      { id: "scanner_up", ok: !!health?.up, label: "El servicio antivirus responde", detail: health?.up ? `Responde (${health.version ?? "versión desconocida"})` : d.scanner ? `No responde${health?.reason ? `: ${health.reason}` : ""}` : "Sin servicio" },
      { id: "signatures_fresh", ok: age !== null && age >= 0 && age <= MAX_SIGNATURE_AGE_MS, label: "Firmas actualizadas (máx. 48 h)", detail: age === null ? "Sin información de firmas" : `Última actualización hace ${Math.max(0, Math.round(age / 3600_000))} h` },
    ];
    return { list, health };
  }

  /** Estado real: el ajuste guardado y los requisitos medidos ahora mismo contra el servicio. */
  async status(): Promise<AntivirusStatus> {
    const { list, health } = await this.requirements();
    let setting: AntivirusSetting | null = null;
    let version = 0;
    try {
      ({ setting, version } = await this.read());
    } catch {
      // ajuste ilegible: se muestra como no activo (falla cerrado)
    }
    return {
      active: setting?.active === true,
      setting,
      version,
      requirements: list,
      canActivate: list.every((r) => r.ok),
      scanner: health ? { up: health.up, version: health.version, signaturesAt: health.signaturesAt } : null,
    };
  }

  /** Activa el análisis tras re-validar TODOS los requisitos contra el servicio real en este instante. */
  async activate(reason: string, expectedVersion: number, by: string): Promise<AntivirusStatus> {
    const why = this.reason(reason);
    const { list } = await this.requirements();
    const failed = list.filter((r) => !r.ok);
    if (failed.length) throw new AntivirusError("requirements_not_met", `No se puede activar: ${failed.map((f) => f.label).join("; ")}`, failed.map((f) => f.id));
    await this.d.settings.save(ATTACHMENT_ANTIVIRUS_KEY, { active: true, by, at: this.now(), reason: why } satisfies AntivirusSetting, expectedVersion, by, `activar análisis: ${why}`.slice(0, 480), this.now());
    return this.status();
  }

  /** Desactiva (inmediato, sin requisitos): corta subida, descarga y mensajes con adjuntos de todas las empresas. */
  async deactivate(reason: string, expectedVersion: number, by: string): Promise<AntivirusStatus> {
    const why = this.reason(reason);
    await this.d.settings.save(ATTACHMENT_ANTIVIRUS_KEY, { active: false, by, at: this.now(), reason: why } satisfies AntivirusSetting, expectedVersion, by, `desactivar análisis: ${why}`.slice(0, 480), this.now());
    return this.status();
  }

  private reason(raw: string): string {
    const r = raw.trim();
    if (r.length < 10) throw new AntivirusError("invalid_input", "Indica el motivo (mínimo 10 caracteres)");
    return r.slice(0, 500);
  }
}
