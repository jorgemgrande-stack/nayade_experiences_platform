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
 *
 * MODO TEMPORAL «SIN ANALIZAR» (`support.attachments.scan_mode`): decisión expresa de Dirección (18/12/2026). Un superadmin,
 * con motivo y confirmación, permite subir y descargar adjuntos SIN análisis durante un máximo de 30 días (renovable):
 *  - los archivos nacen `unscanned` («Sin analizar»), nunca `clean`; la descarga exige aceptar un aviso y queda registrada;
 *  - SOLO existe mientras el antivirus NO esté activado: al activar el antivirus el modo se apaga solo y todos los archivos
 *    sin analizar vuelven a cuarentena hasta ser analizados;
 *  - una caída o avería del servicio antivirus NUNCA activa ni mantiene este modo: el modo solo lo cambia una persona;
 *  - caduca solo (falla cerrado: ajuste ilegible o caducado = no permitido).
 */
import { z } from "zod";
import type { SettingsStore } from "../../crm/leadNotices";
import type { FileScanner, ScannerHealth } from "../files/scan/scanner";

export const ATTACHMENT_ANTIVIRUS_KEY = "support.attachments.antivirus";
/** Firmas más antiguas que esto no se aceptan para activar (mismo umbral que la alerta «firmas desactualizadas»). */
export const MAX_SIGNATURE_AGE_MS = 48 * 3600_000;
export const ATTACHMENT_SCAN_MODE_KEY = "support.attachments.scan_mode";
/** Duración máxima del modo sin análisis; renovarlo exige volver a confirmarlo. */
export const UNSCANNED_MAX_MS = 30 * 24 * 3600_000;
const modeSchema = z.object({ mode: z.enum(["required", "unscanned_allowed"]), by: z.string().min(1).max(120), at: z.number().int(), reason: z.string().min(1).max(500), expiresAt: z.number().int().nullable() }).strict();
export type ScanModeSetting = z.infer<typeof modeSchema>;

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
  /** Modo temporal «sin analizar». `available` = interruptor del servidor y tabla listos (no necesita servicio antivirus). */
  unscanned: { allowed: boolean; available: boolean; version: number; setting: ScanModeSetting | null; expiresAt: number | null };
  /** Qué ocurre hoy con un archivo nuevo: `scan` (cuarentena y análisis), `unscanned` («Sin analizar») o `off` (nada se acepta). */
  mode: "scan" | "unscanned" | "off";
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
  /** Se llama tras activar el antivirus: pasa a cuarentena los archivos sin analizar (devuelve cuántos). */
  onActivated?: () => Promise<number>;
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

  private async readMode(): Promise<{ setting: ScanModeSetting | null; version: number }> {
    const row = await this.d.settings.get(ATTACHMENT_SCAN_MODE_KEY);
    const parsed = modeSchema.safeParse(row?.value);
    return { setting: parsed.success ? parsed.data : null, version: row?.version ?? 0 };
  }

  /** ¿Se admiten y descargan ahora archivos sin analizar? Solo con el modo vigente y el antivirus NO activado; cualquier fallo es «no». */
  async unscannedAllowed(): Promise<boolean> {
    try {
      if (await this.active()) return false;
      const { setting } = await this.readMode();
      return setting?.mode === "unscanned_allowed" && setting.expiresAt !== null && setting.expiresAt > this.now();
    } catch {
      return false;
    }
  }

  /** Puerta global de adjuntos: análisis activado o modo temporal vigente. */
  async gate(): Promise<boolean> {
    return (await this.active()) || (await this.unscannedAllowed());
  }

  /** Estado inicial de un archivo nuevo: con el antivirus activado SIEMPRE cuarentena, esté el servicio sano o caído. */
  async initialScan(): Promise<"pending" | "unscanned"> {
    return (await this.active()) ? "pending" : "unscanned";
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
    let modeRead: { setting: ScanModeSetting | null; version: number } = { setting: null, version: 0 };
    try {
      modeRead = await this.readMode();
    } catch {
      // ilegible: no permitido
    }
    const active = setting?.active === true;
    const allowed = !active && modeRead.setting?.mode === "unscanned_allowed" && modeRead.setting.expiresAt !== null && modeRead.setting.expiresAt > this.now();
    return {
      active,
      setting,
      version,
      unscanned: { allowed, available: this.d.switchOn && this.d.tableReady, version: modeRead.version, setting: modeRead.setting, expiresAt: modeRead.setting?.expiresAt ?? null },
      mode: active ? "scan" : allowed ? "unscanned" : "off",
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
    // El análisis real sustituye al modo temporal: se apaga y lo ya subido sin analizar vuelve a cuarentena
    try {
      const m = await this.readMode();
      if (m.setting?.mode === "unscanned_allowed") await this.d.settings.save(ATTACHMENT_SCAN_MODE_KEY, { mode: "required", by, at: this.now(), reason: "El análisis antivirus se ha activado", expiresAt: null } satisfies ScanModeSetting, m.version, by, "modo sin análisis apagado al activar el antivirus", this.now());
    } catch {
      // el antivirus activo ya impide el modo (unscannedAllowed lo comprueba): no se abre nada si esto falla
    }
    await this.d.onActivated?.().catch(() => undefined);
    return this.status();
  }

  /** Desactiva (inmediato, sin requisitos): corta subida, descarga y mensajes con adjuntos de todas las empresas. */
  async deactivate(reason: string, expectedVersion: number, by: string): Promise<AntivirusStatus> {
    const why = this.reason(reason);
    await this.d.settings.save(ATTACHMENT_ANTIVIRUS_KEY, { active: false, by, at: this.now(), reason: why } satisfies AntivirusSetting, expectedVersion, by, `desactivar análisis: ${why}`.slice(0, 480), this.now());
    return this.status();
  }

  /** Habilita el modo temporal sin análisis (máx. 30 días). No necesita servicio antivirus; sí interruptor del servidor y tabla. */
  async allowUnscanned(reason: string, expectedVersion: number, by: string): Promise<AntivirusStatus> {
    const why = this.reason(reason);
    if (!this.d.switchOn || !this.d.tableReady) throw new AntivirusError("requirements_not_met", "No se puede habilitar: faltan el interruptor de adjuntos del servidor o la tabla de adjuntos", [!this.d.switchOn ? "switch" : "table"]);
    if (await this.active()) throw new AntivirusError("invalid_input", "El análisis antivirus ya está activado: el modo sin análisis no hace falta");
    const now = this.now();
    await this.d.settings.save(ATTACHMENT_SCAN_MODE_KEY, { mode: "unscanned_allowed", by, at: now, reason: why, expiresAt: now + UNSCANNED_MAX_MS } satisfies ScanModeSetting, expectedVersion, by, `habilitar sin análisis (30 días): ${why}`.slice(0, 480), now);
    return this.status();
  }

  /** Cierra el modo temporal al instante: subida y descarga dejan de funcionar; lo ya subido se conserva y sigue «sin analizar». */
  async disallowUnscanned(reason: string, expectedVersion: number, by: string): Promise<AntivirusStatus> {
    const why = this.reason(reason);
    await this.d.settings.save(ATTACHMENT_SCAN_MODE_KEY, { mode: "required", by, at: this.now(), reason: why, expiresAt: null } satisfies ScanModeSetting, expectedVersion, by, `cerrar sin análisis: ${why}`.slice(0, 480), this.now());
    return this.status();
  }

  private reason(raw: string): string {
    const r = raw.trim();
    if (r.length < 10) throw new AntivirusError("invalid_input", "Indica el motivo (mínimo 10 caracteres)");
    return r.slice(0, 500);
  }
}
