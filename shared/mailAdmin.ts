/**
 * Gestión del correo profesional contratado (Configuración › Dominio propio). Catálogo CERRADO de operaciones: el panel
 * pide una operación por su clave; el comando del proveedor, sus parámetros y su alcance salen de aquí, y el hosting
 * sale del servicio contratado en el servidor. Parámetros según «DH Api Documentation» (31/08/2026).
 *
 * No hay comando para renombrar un buzón ni para cambiar su cuota individual: no se ofrecen.
 */
import { z } from "zod";
import { MAILBOX_ACCOUNT, mailboxPasswordProblem } from "./domainServices";

export type MailScope = "mailbox" | "domain";
/** `destructive`: borra o sustituye datos y exige confirmación específica. */
export type MailOpKind = "change" | "destructive";

/** `applied` hecho y comprobado; `pending` el proveedor lo ejecuta después; `review` no se sabe: mirar antes de repetir. */
export type MailResult = "applied" | "pending" | "review";

const alias = z.string().trim().toLowerCase().regex(MAILBOX_ACCOUNT);
const email = z.string().trim().toLowerCase().max(254).email();
const emails = z.array(email).min(1).max(20);
const domainName = z.string().trim().toLowerCase().min(3).max(253).regex(/^([a-z0-9._%+-]+@)?[a-z0-9-]+(\.[a-z0-9-]+)+$/);
const dateTime = z.string().regex(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
const password = z.string().min(8).max(35);
const line = (max: number) => z.string().trim().min(1).max(max).regex(/^[^\u0000-\u001f]*$/);

export const RETENTION_SCOPES = ["all", "read"] as const;
export const RETENTION_AGES = ["week", "fortnight", "month", "quarter-year", "half-year", "year", "two-year", "three-year", "four-year", "five-year"] as const;
export const RETENTION_SIZES = ["any", "50MB", "100MB", "200MB", "500MB", "1GB"] as const;
export const FILTER_FIELDS = ["EmailSubject", "EmailFrom", "EmailTo", "EmailHeaders", "OriginCountryCode"] as const;
export const FILTER_ACTIONS = ["mark", "delete"] as const;
export const SPAM_FILTER_ACTIONS = ["reject", "moveToSpamFolder", "moveToFolder", "redirectToEmailAccount"] as const;
export const SPAM_ACTIONS = ["mark", "delete", "none"] as const;
export const FILE_FILTER_ACTIONS = ["allow", "deny", "scan"] as const;

export interface MailOpDef {
  /** Comando del proveedor. */
  command: string;
  scope: MailScope;
  kind: MailOpKind;
  schema: z.ZodType<Record<string, unknown>>;
  /** Parámetros que se envían al proveedor y se olvidan: nunca en historial ni registros. */
  secrets?: readonly string[];
}

const op = (command: string, scope: MailScope, kind: MailOpKind, shape: z.ZodRawShape, secrets?: readonly string[]): MailOpDef => ({
  command: `Hosting_${command}`,
  scope,
  kind,
  schema: z.object(shape).strict() as unknown as z.ZodType<Record<string, unknown>>,
  secrets,
});

export const MAIL_OPS = {
  "box.create": op("Email_Account_Create", "mailbox", "change", { account: alias, password }, ["password"]),
  "box.password": op("Email_Account_SetPassword", "mailbox", "change", { account: alias, password }, ["password"]),
  "box.activate": op("Email_Account_Activate", "mailbox", "change", { account: alias }),
  "box.deactivate": op("Email_Account_Deactivate", "mailbox", "change", { account: alias }),
  "box.empty": op("Email_Account_Empty", "mailbox", "destructive", { account: alias }),
  "box.delete": op("Email_Account_Delete", "mailbox", "destructive", { account: alias }),
  "box.copy.set": op("Email_Account_SetCopyTo", "mailbox", "change", { account: alias, destination: emails }),
  "box.copy.remove": op("Email_Account_RemoveCopyTo", "mailbox", "change", { account: alias }),
  "redirect.create": op("Email_Redirection_Create", "mailbox", "change", { alias, destination: emails }),
  "redirect.update": op("Email_Redirection_Update", "mailbox", "change", { alias, destination: emails }),
  "redirect.delete": op("Email_Redirection_Delete", "mailbox", "destructive", { alias }),
  "catchall.set": op("Email_Redirection_ActivateCatchAll", "domain", "change", { destination: emails }),
  "catchall.off": op("Email_Redirection_DeactivateCatchAll", "domain", "change", {}),
  "autoreply.save": op("Email_Autoresponse_Create", "mailbox", "change", { alias, text: z.string().trim().min(1).max(4000), start: dateTime.optional(), end: dateTime.optional(), excluded: z.array(email).max(20).optional() }),
  "autoreply.activate": op("Email_Autoresponse_Activate", "mailbox", "change", { alias }),
  "autoreply.deactivate": op("Email_Autoresponse_Deactivate", "mailbox", "change", { alias }),
  "autoreply.delete": op("Email_Autoresponse_Delete", "mailbox", "destructive", { alias }),
  "retention.set": op("Email_AutomaticDeletion_CreateRule", "mailbox", "destructive", { alias, scope: z.enum(RETENTION_SCOPES), antique: z.enum(RETENTION_AGES), ifExceedsSize: z.enum(RETENTION_SIZES) }),
  "retention.remove": op("Email_AutomaticDeletion_DeleteRule", "mailbox", "change", { alias }),
  "filter.create": op("Email_Filter_Create", "domain", "change", { searchSubject: z.enum(FILTER_FIELDS), searchObject: line(200), action: z.enum(FILTER_ACTIONS), markLabel: line(60).optional() }),
  "filter.spam": op("Email_Filter_CreateForSpam", "domain", "change", { action: z.enum(SPAM_FILTER_ACTIONS), actionDestiny: line(254).optional() }),
  "filter.delete": op("Email_Filter_Delete", "domain", "destructive", { ruleId: z.number().int().positive() }),
  "filter.geo": op("Email_Filter_SetGeolocalization", "domain", "change", { active: z.boolean() }),
  "antispam.on": op("Email_Antispam_Activate", "domain", "change", {}),
  "antispam.off": op("Email_Antispam_Deactivate", "domain", "change", {}),
  "antispam.action": op("Email_Antispam_SetConfig", "domain", "change", { action: z.enum(SPAM_ACTIONS) }),
  "antispam.score": op("Email_Antispam_SetScore", "domain", "change", { score: z.number().int().min(1).max(10) }),
  "antispam.allow": op("Email_Antispam_AddDomainToWhitelist", "domain", "change", { domain: domainName }),
  "antispam.allow.remove": op("Email_Antispam_RemoveDomainFromWhitelist", "domain", "change", { domain: domainName }),
  "antispam.block": op("Email_Antispam_AddDomainToBlacklist", "domain", "change", { domain: domainName }),
  "antispam.block.remove": op("Email_Antispam_RemoveDomainFromBlacklist", "domain", "change", { domain: domainName }),
  "antivirus.action": op("Email_Antivirus_SetConfig", "domain", "change", { action: z.enum(SPAM_ACTIONS) }),
  "antivirus.file": op("Email_Antivirus_UpdateAttachedFileFilter", "domain", "change", { tag: line(40), action: z.enum(FILE_FILTER_ACTIONS) }),
  "dkim.on": op("Email_Dkim_Activate", "domain", "change", {}),
  "dkim.off": op("Email_Dkim_Deactivate", "domain", "change", {}),
  "tls.on": op("TlsMail_Activate", "domain", "change", {}),
  "tls.off": op("TlsMail_Deactivate", "domain", "change", {}),
  "import.imap": op("Import_ApplyForEmailAccountImap", "mailbox", "change", { originEmailAddress: email, originPassword: z.string().min(1).max(255), originServer: line(253), create: z.boolean(), destinationUser: alias, destinationPassword: password.optional() }, ["originPassword", "destinationPassword"]),
  "import.pop": op("Import_ApplyForEmailAccountPop", "mailbox", "change", { originEmailAddress: email, originPassword: z.string().min(1).max(255), originServer: line(253), create: z.boolean(), destinationUser: alias, destinationPassword: password.optional() }, ["originPassword", "destinationPassword"]),
  "backup.restore": op("Backup_Restore_EmailAccounts", "mailbox", "destructive", { date: dateTime, account: alias, notificationEmail: email }),
} satisfies Record<string, MailOpDef>;

export type MailOpId = keyof typeof MAIL_OPS;
export const isMailOp = (id: string): id is MailOpId => Object.prototype.hasOwnProperty.call(MAIL_OPS, id);

/** Lecturas que puede pedir el panel. */
export const MAIL_VIEWS = ["boxes", "box", "domain", "protection", "backups", "imports", "history"] as const;
export type MailView = (typeof MAIL_VIEWS)[number];

/** Una parte de una lectura: con dato, o el plan/proveedor no la ofrece (`code`), o no se ha podido leer. */
export type Part<T> = { ok: true; value: T } | { ok: false; reason: "rejected" | "unavailable"; code?: number };

export interface MailboxRow {
  account: string;
  disabled: boolean | null;
  catchAll: boolean | null;
  autoReply: boolean | null;
  createdAt: string | null;
  /** Tal como lo devuelve el proveedor; null si no lo da. */
  usedSpace: string | null;
}
export interface MailBoxesView {
  boxes: MailboxRow[];
  limit: number;
  totalSpace: string | null;
}
export interface MailRedirect {
  alias: string;
  destination: string[];
  catchAll: boolean;
  active: boolean | null;
}
export interface MailBoxView {
  info: Part<{ disabled: boolean | null; createdAt: string | null }>;
  copyTo: Part<string[]>;
  autoReply: Part<{ text: string; from: string | null; to: string | null; active: boolean } | null>;
}
export interface MailDomainView {
  server: Part<{ server: string | null; host: string | null; tlsAvailable: boolean | null; tlsActive: boolean | null }>;
  redirects: Part<MailRedirect[]>;
  dkim: Part<{ active: boolean; hostname: string | null; text: string | null }>;
  tls: Part<boolean>;
  /** La zona DNS la gestiona Dinahosting: si no, los registros se ponen a mano. */
  dnsManaged: boolean | null;
}
export interface MailListEntry { id: number; domain: string }
export interface MailFilterRule { ruleId: number; field: string; match: string; action: string; label: string | null }
export interface MailProtectionView {
  antispam: Part<{ active: boolean; deletes: boolean }>;
  score: Part<number>;
  allowed: Part<MailListEntry[]>;
  blocked: Part<MailListEntry[]>;
  antivirus: Part<{ active: boolean; deletes: boolean }>;
  filters: Part<MailFilterRule[]>;
  geolocation: Part<boolean>;
}
export interface MailBackupsView {
  days: Part<string[]>;
  accounts: Part<string[]>;
  status: Part<string[]>;
}
export interface MailImportsView { imports: Part<string[]> }
export interface MailEvent {
  id: number;
  at: number;
  actor: string;
  op: string;
  scope: MailScope;
  target: string | null;
  result: MailResult | "rejected";
  providerCode: number | null;
}

/** Problema de los datos de una operación, antes de enviarlos (el panel usa la misma comprobación). */
export function mailPasswordOpProblem(value: string, account: string) {
  return mailboxPasswordProblem(value, account);
}

/** Datos de conexión publicados en la ayuda de Dinahosting (IMAP 993 y SMTP 465 con TLS; POP3 no lo documentan). */
export const MAIL_CLIENT = { webmail: "https://dinahosting.email/", imapPort: 993, smtpPort: 465 } as const;
