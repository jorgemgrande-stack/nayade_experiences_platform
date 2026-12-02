/**
 * Elephant Academy · puertos Academy <-> Core (capa A, paso R2: elephant_academy/11-frontera-interna-academy.md §5 y
 * 08-b14-y-requisitos-extraccion.md §5). SOLO TIPOS: todavía no los usa nadie y no cambian ningún comportamiento.
 *
 * Cada método tiene hoy una función real en el Core, y su firma es la de esa función (`coreAdapters.ts` delega en ella).
 * Lo que hoy es SQL escrito dentro de Academy (buscar personas por correo, leer pedidos, presupuestos, convocatorias y
 * catálogo) NO figura aquí: entra en R5, al encapsular esas sentencias. Los eventos de comercio entran en R3 y el registro
 * de referencias de almacenamiento en R4.
 *
 * Es el único fichero de Academy que puede importar tipos del Core.
 */
import type { Request } from "express";
import type { SessionUser } from "../_core/expressAuth";
import type { AccountInvite } from "../communitiesDb";
import type { LearningStorageLimit } from "../_core/files/limits";
import type { FileService, PutResult } from "../_core/files/service";
import type { MailParams } from "../mailer";
import type { LogLevel } from "../_core/ops/log";
import type { JobHandler } from "../_core/tenantRegistry/scheduler";
import type { getDb } from "../db";
import type { SiteUiText } from "../../shared/siteUiText";

/** Cuentas del Core: Academy no guarda usuarios, solo `user_id`. */
export interface IdentityPort {
  /** Sesión de una petición Express (rutas /api/learning/*). null = sin sesión. */
  sessionUser(req: Request): Promise<SessionUser | null>;
  /** Crea o enlaza la cuenta del alumno; `invite` solo si la cuenta aún no tiene contraseña. No envía nada. */
  ensureAccount(name: string, email: string): Promise<{ userId: number; invite: AccountInvite | null; created: boolean }>;
}

export interface PermissionsPort {
  /** Permiso de gestión de Academy (explícito o implícito por ser administración). */
  hasManage(user: { id: number; role: string }): Promise<boolean>;
}

export interface TenantPlanPort {
  /** Empresa en curso; null fuera de un contexto de empresa. */
  tenantId(): string | null;
  /** Licencia exigida a lo que no pasa por una guarda HTTP (con el interruptor apagado, siempre true). */
  licensed(): Promise<boolean>;
  /** Licencia por capacidad en solo lectura. */
  writeAllowed(): Promise<{ allowed: boolean; status?: string }>;
  storageLimit(): Promise<LearningStorageLimit | null>;
  /** Base de datos de la empresa en curso; Academy solo ejecuta SQL sobre sus tablas. */
  db(): ReturnType<typeof getDb>;
}

/** Hechos de comercio que hoy ya tienen función propia en el Core. El resto de lecturas entra en R5. */
export interface OrdersPort {
  appendOrderLog(merchantOrder: string, entries: Array<{ ts: number; actor: string; action: string; to?: string }>): Promise<void>;
  paidSupplements(merchantOrder: string): Promise<Array<{ id: number; reservationId: number; productId: number; variantId: number; group: string; enrollmentId: number | null }>>;
  linkSupplementEnrollment(lineId: number, enrollmentId: number): Promise<void>;
  markSupplementRefunded(merchantOrder: string, group: string, reason: string): Promise<{ lineId: number; enrollmentId: number | null; alreadyRefunded: boolean } | null>;
  markOrderSupplementsRefunded(merchantOrder: string, reason: string): Promise<void>;
}

export interface StoragePort {
  putFile(input: Parameters<FileService["putFile"]>[0]): Promise<PutResult>;
  find(objectId: string): ReturnType<FileService["find"]>;
  read(objectId: string): ReturnType<FileService["read"]>;
  openStream(objectId: string): ReturnType<FileService["openStream"]>;
  /** URL temporal del proveedor; null si no firma. */
  presign(storageKey: string, ttlSeconds: number, o: { contentType: string; disposition: string }): Promise<string | null>;
  deliveryMode(): "stream" | "redirect";
  /** Bytes ocupados por la formación (categoría de cuota propia). */
  usedBytes(): Promise<number>;
}

export interface MailPort {
  /** La categoría es obligatoria: sin ella el envío saldría como «legacy». */
  send(params: MailParams & { category: NonNullable<MailParams["category"]> }): Promise<boolean>;
  brand(): { company: string; baseUrl: string };
  /** Idioma del comprador a partir del historial del pedido. */
  buyerLocale(changesLog: unknown): Promise<string>;
}

export interface I18nPort {
  texts(locale: string | null | undefined): SiteUiText;
  fill(template: string, vars: Record<string, string | number>): string;
}

export interface SettingsPort {
  get(key: string, fallback: string): Promise<string>;
}

export interface SchedulerPort {
  everyPerTenant(job: "learning-sweep", intervalMs: number, firstDelayMs: number, handler: JobHandler): { stop(): void };
}

export interface ErmPort {
  /** Nunca lanza. */
  meter(metric: string, quantity: number, unit: "count" | "byte" | "ms", meta?: Record<string, string | number | boolean>): void;
}

export interface AuditPort {
  /** Sin datos personales. */
  log(level: LogLevel, event: string, data?: Record<string, unknown>): void;
}

export interface AcademyPorts {
  identity: IdentityPort;
  permissions: PermissionsPort;
  plan: TenantPlanPort;
  orders: OrdersPort;
  storage: StoragePort;
  mail: MailPort;
  i18n: I18nPort;
  settings: SettingsPort;
  scheduler: SchedulerPort;
  erm: ErmPort;
  audit: AuditPort;
}
