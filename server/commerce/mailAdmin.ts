/**
 * Gestión del correo contratado, en el plano de control. Reglas:
 *  - El hosting sale SIEMPRE del servicio activo de la empresa; el buzón o la redirección deben pertenecerle.
 *  - Solo existen las operaciones del catálogo (shared/mailAdmin.ts). Lo destructivo exige escribir su objetivo.
 *  - Una orden se envía UNA vez. Si no hay respuesta, se comprueba el estado leyendo; si no se puede saber, «revisar».
 *  - Las contraseñas se entregan al proveedor y se olvidan: no van al historial, a los registros ni a las respuestas.
 *  - La forma de las respuestas del proveedor no está confirmada con un servicio real: se lee con tolerancia y lo que
 *    no se reconoce es «no se sabe», nunca un éxito.
 */
import { MAIL_OPS, isMailOp, type MailBackupsView, type MailBoxesView, type MailBoxView, type MailDomainView, type MailEvent, type MailFilterRule, type MailImportsView, type MailListEntry, type MailOpDef, type MailOpId, type MailProtectionView, type MailRedirect, type MailResult, type MailView, type MailboxRow, type Part } from "../../shared/mailAdmin";
import { MAIL_PLAN, mailboxPasswordProblem } from "../../shared/domainServices";
import { DomainOrderError } from "./domainOrders";

export type MailParam = string | number | boolean | string[];
/** Lanza solo cuando no hay respuesta válida (red, tiempo agotado, formato). */
export type MailCall = (command: string, params: Record<string, MailParam>) => Promise<{ code: number; data: unknown }>;

export interface NewMailEvent {
  tenantId: string;
  serviceId: number;
  actor: string;
  op: string;
  scope: "mailbox" | "domain";
  target: string | null;
  at: number;
}
export interface MailAuditStore {
  start(e: NewMailEvent): Promise<number>;
  finish(id: number, result: MailEvent["result"], providerCode: number | null): Promise<void>;
  list(tenantId: string, serviceId: number): Promise<MailEvent[]>;
}

export function memoryMailAudit(): MailAuditStore & { rows: Array<MailEvent & { tenantId: string; serviceId: number }> } {
  const rows: Array<MailEvent & { tenantId: string; serviceId: number }> = [];
  return {
    rows,
    async start(e) {
      rows.push({ id: rows.length + 1, at: e.at, actor: e.actor, op: e.op, scope: e.scope, target: e.target, result: "review", providerCode: null, tenantId: e.tenantId, serviceId: e.serviceId });
      return rows.length;
    },
    async finish(id, result, providerCode) {
      Object.assign(rows[id - 1]!, { result, providerCode });
    },
    async list(tenantId, serviceId) {
      return rows.filter((r) => r.tenantId === tenantId && r.serviceId === serviceId).slice(-100).reverse().map(({ tenantId: _t, serviceId: _s, ...e }) => e);
    },
  };
}

// ─── Lectura tolerante de respuestas ──────────────────────────────────────────

const text = (v: unknown) => (typeof v === "string" ? v.trim() : typeof v === "number" ? String(v) : "");
const bool = (v: unknown): boolean | null => (v === true || v === "true" || v === 1 || v === "1" ? true : v === false || v === "false" || v === 0 || v === "0" ? false : null);
const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
/** Lista, venga como array o como objeto indexado. */
const list = (v: unknown): unknown[] | null => (Array.isArray(v) ? v : v === null || v === "" ? [] : obj(v) ? Object.values(obj(v)!) : null);
const strings = (v: unknown): string[] | null => list(v)?.map(text).filter(Boolean) ?? null;
const must = <T>(v: T | null): T => {
  if (v === null) throw new Error("shape");
  return v;
};
const local = (v: unknown) => text(v).split("@")[0]!.toLowerCase();

export function parseBoxes(data: unknown): Array<Omit<MailboxRow, "usedSpace">> {
  return must(list(data)).map((x) => {
    const r = obj(x);
    const account = local(r ? r.alias ?? r.account ?? r.name : x);
    if (!account) throw new Error("shape");
    return { account, disabled: r ? bool(r.disabled) : null, catchAll: r ? bool(r["catch-all"]) : null, autoReply: r ? bool(r.auto_response) : null, createdAt: r ? text(r.date) || null : null };
  });
}
export function parseRedirects(data: unknown): MailRedirect[] {
  return must(list(data)).map((x) => {
    const r = must(obj(x));
    return { alias: local(r.alias), destination: strings(r.destination) ?? [], catchAll: bool(r["catch-all"]) === true, active: bool(r.active) };
  });
}
/** Espacio usado: por buzón y total, solo con una forma reconocible. */
export function parseUsedSpace(data: unknown): { total: string | null; byAccount: Map<string, string> } {
  const byAccount = new Map<string, string>();
  let total: string | null = null;
  const o = obj(data);
  const entries: Array<[string, unknown]> = Array.isArray(data) ? data.map((x) => [local(obj(x)?.alias ?? obj(x)?.account), x]) : o ? Object.entries(o) : [];
  for (const [key, value] of entries) {
    const inner = obj(value);
    const size = text(inner ? inner.used ?? inner.size ?? inner.space ?? inner.usedSpace : value);
    if (!size) continue;
    if (key.toLowerCase() === "total") total = size;
    else if (key) byAccount.set(local(key), size);
  }
  return { total, byAccount };
}
const entries = (data: unknown): MailListEntry[] => must(list(data)).map((x) => ({ id: Number(obj(x)?.id) || 0, domain: text(obj(x)?.domain ?? x) })).filter((e) => e.domain);
const config = (data: unknown) => {
  const o = must(obj(data));
  return { active: must(bool(o.active)), deletes: bool(o.delete_mesage ?? o.delete_message) === true };
};
const filters = (data: unknown): MailFilterRule[] =>
  must(list(data)).map((x) => {
    const r = must(obj(x));
    return { ruleId: Number(r.ruleId), field: text(r.searchSubject), match: text(r.searchObject), action: text(r.action), label: text(r.markLabel) || null };
  }).filter((r) => Number.isInteger(r.ruleId) && r.ruleId > 0);
/** Líneas legibles de una lista cuyo formato no está documentado, sin ningún campo que huela a secreto. */
const rowsAsText = (data: unknown): string[] =>
  must(list(data ?? [])).map((x) => {
    const r = obj(x);
    if (!r) return text(x);
    return Object.entries(r).filter(([k, v]) => !/pass|secret|token|auth/i.test(k) && text(v)).map(([k, v]) => `${k}: ${text(v)}`).join(" · ");
  }).filter(Boolean).slice(0, 100);

// ─── Servicio ─────────────────────────────────────────────────────────────────

export interface MailAdminDeps {
  /** Servicio de correo ACTIVO de esa empresa (lanza si no es suyo o no está activo). */
  resolve: (tenantId: string, serviceId: number) => Promise<{ domain: string; call: MailCall; dnsManaged: () => Promise<boolean | null> }>;
  audit: MailAuditStore;
  log?: (event: string, data: Record<string, unknown>) => void;
  now?: () => number;
}

const SUCCESS = 1000;
const SUCCESS_PENDING = 1001;
const NOT_FOUND_CODE = 2303;
const unavailable = () => new DomainOrderError(503, "provider_unavailable", "El proveedor no responde. Inténtalo de nuevo en unos minutos.");
const invalid = (message: string) => new DomainOrderError(400, "invalid_request", message);

export function createMailAdmin(d: MailAdminDeps) {
  const now = d.now ?? Date.now;

  async function read<T>(call: MailCall, command: string, params: Record<string, MailParam>, parse: (data: unknown) => T): Promise<Part<T>> {
    try {
      const reply = await call(command, params);
      if (reply.code !== SUCCESS) return { ok: false, reason: "rejected", code: reply.code };
      return { ok: true, value: parse(reply.data) };
    } catch {
      return { ok: false, reason: "unavailable" };
    }
  }
  /** Lectura imprescindible: sin ella no se hace nada. */
  async function need<T>(call: MailCall, command: string, params: Record<string, MailParam>, parse: (data: unknown) => T): Promise<T> {
    const part = await read(call, command, params, parse);
    if (!part.ok) throw unavailable();
    return part.value;
  }
  const boxesOf = (call: MailCall, hosting: string) => need(call, "Hosting_Email_Account_GetAll", { hosting }, parseBoxes);
  const redirectsOf = (call: MailCall, hosting: string) => need(call, "Hosting_Email_Redirection_GetAll", { hosting }, parseRedirects);

  async function view(tenantId: string, serviceId: number, name: MailView, params: { account?: string; date?: string } = {}) {
    const { domain: hosting, call, dnsManaged } = await d.resolve(tenantId, serviceId);
    const h = { hosting };
    switch (name) {
      case "boxes": {
        const boxes = await boxesOf(call, hosting);
        const space = await read(call, "Hosting_Email_UsedSpace_Get", h, parseUsedSpace);
        return { boxes: boxes.map((b) => ({ ...b, usedSpace: space.ok ? space.value.byAccount.get(b.account) ?? null : null })), limit: MAIL_PLAN.mailboxes, totalSpace: space.ok ? space.value.total : null } satisfies MailBoxesView;
      }
      case "box": {
        const account = (params.account ?? "").toLowerCase();
        if (!(await boxesOf(call, hosting)).some((b) => b.account === account)) throw new DomainOrderError(404, "not_found", "Buzón no encontrado.");
        const [info, copyTo, autoReply] = await Promise.all([
          // La respuesta incluye un campo de contraseña: solo se toman estado y fecha
          read(call, "Hosting_Email_Account_Get", { ...h, account }, (x) => ({ disabled: bool(must(obj(x)).disabled), createdAt: text(must(obj(x)).date) || null })),
          read(call, "Hosting_Email_Account_GetCopyTo", { ...h, account }, (x) => must(strings(x ?? []))),
          read(call, "Hosting_Email_Autoresponse_Get", { ...h, alias: account }, (x) => {
            const r = obj(x);
            return r && text(r.text) ? { text: text(r.text), from: text(r.from) || null, to: text(r.to) || null, active: bool(r.activated) === true } : null;
          }),
        ]);
        // «No existe» (2303) no es que el plan no la incluya: este buzón todavía no tiene respuesta automática
        const reply: MailBoxView["autoReply"] = !autoReply.ok && autoReply.code === NOT_FOUND_CODE ? { ok: true, value: null } : autoReply;
        return { info, copyTo, autoReply: reply } satisfies MailBoxView;
      }
      case "domain": {
        const [server, redirects, active, record, tls, managed] = await Promise.all([
          read(call, "Hosting_GetMailInfo", h, (x) => {
            const r = must(obj(x));
            return { server: text(r.server) || null, host: text(r.host) || null, tlsAvailable: bool(r.TLS_activable), tlsActive: bool(r.TLS_is_active) };
          }),
          read(call, "Hosting_Email_Redirection_GetAll", h, parseRedirects),
          read(call, "Hosting_Email_Dkim_IsActive", h, (x) => must(bool(x))),
          read(call, "Hosting_Email_Dkim_Get", h, (x) => must(obj(x))),
          read(call, "Hosting_TlsMail_Get", h, (x) => must(bool(x))),
          dnsManaged().catch(() => null),
        ]);
        const dkim: MailDomainView["dkim"] = active.ok ? { ok: true, value: { active: active.value, hostname: record.ok ? text(record.value.hostname) || null : null, text: record.ok ? text(record.value.text) || null : null } } : active;
        return { server, redirects, dkim, tls, dnsManaged: managed } satisfies MailDomainView;
      }
      case "protection": {
        const [antispam, score, allowed, blocked, antivirus, rules, geolocation] = await Promise.all([
          read(call, "Hosting_Email_Antispam_GetConfig", h, config),
          read(call, "Hosting_Email_Antispam_GetScore", h, (x) => must(Number.isInteger(Number(x)) ? Number(x) : null)),
          read(call, "Hosting_Email_Antispam_GetWhitelist", h, entries),
          read(call, "Hosting_Email_Antispam_GetBlacklist", h, entries),
          read(call, "Hosting_Email_Antivirus_GetConfig", h, config),
          read(call, "Hosting_Email_Filter_GetAll", h, filters),
          read(call, "Hosting_Email_Filter_GetGeolocalization", h, (x) => must(bool(x))),
        ]);
        return { antispam, score, allowed, blocked, antivirus, filters: rules, geolocation } satisfies MailProtectionView;
      }
      case "backups": {
        const date = params.date;
        const [days, accounts, status] = await Promise.all([
          read(call, "Hosting_GetDaysWithBackups", h, (x) => must(strings(x ?? []))),
          date ? read(call, "Hosting_Backup_GetEmailAccounts", { ...h, date }, (x) => must(strings(x ?? []))) : Promise.resolve({ ok: true as const, value: [] as string[] }),
          read(call, "Hosting_Backup_GetStatus", h, rowsAsText),
        ]);
        return { days, accounts, status } satisfies MailBackupsView;
      }
      case "imports":
        return { imports: await read(call, "Hosting_Import_ListAll", h, rowsAsText) } satisfies MailImportsView;
      case "history":
        return { events: await d.audit.list(tenantId, serviceId) };
    }
  }

  /** Comprueba que el objetivo pertenece al servicio y que los datos son admisibles. */
  async function check(call: MailCall, hosting: string, id: MailOpId, p: Record<string, unknown>) {
    const account = String(p.account ?? p.alias ?? p.destinationUser ?? "");
    if (id === "box.create" || id === "box.password") {
      if (mailboxPasswordProblem(String(p.password), account)) throw new DomainOrderError(400, "invalid_password", "La contraseña no cumple los requisitos.");
    }
    if (id === "autoreply.save" && p.start && p.end && String(p.end) <= String(p.start)) throw invalid("La fecha de fin debe ser posterior a la de inicio.");
    if (id === "filter.spam" && p.action === "redirectToEmailAccount" && !/^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(String(p.actionDestiny ?? ""))) throw invalid("Indica la dirección a la que redirigir.");
    if (id.startsWith("filter.") || id.startsWith("antispam.") || id.startsWith("antivirus.") || id.startsWith("catchall.") || id.startsWith("dkim.") || id.startsWith("tls.")) {
      if (id === "filter.delete" && !(await need(call, "Hosting_Email_Filter_GetAll", { hosting }, filters)).some((r) => r.ruleId === p.ruleId)) throw new DomainOrderError(404, "not_found", "Esa regla no existe.");
      return;
    }
    const boxes = await boxesOf(call, hosting);
    const exists = boxes.some((b) => b.account === account);
    const creating = id === "box.create" || ((id === "import.imap" || id === "import.pop") && p.create === true);
    if (creating) {
      if (exists) throw new DomainOrderError(409, "mailbox_exists", "Ese buzón ya existe.");
      if (boxes.length >= MAIL_PLAN.mailboxes) throw new DomainOrderError(409, "mailbox_limit", `El plan incluye ${MAIL_PLAN.mailboxes} buzones.`);
      if (p.destinationPassword && mailboxPasswordProblem(String(p.destinationPassword), account)) throw new DomainOrderError(400, "invalid_password", "La contraseña no cumple los requisitos.");
      // Sin contraseña propia, el proveedor usaría la del origen: solo si cumple sus reglas
      if (id !== "box.create" && !p.destinationPassword && mailboxPasswordProblem(String(p.originPassword), account)) throw new DomainOrderError(400, "invalid_password", "Indica una contraseña para el buzón nuevo.");
      return;
    }
    if (id === "redirect.create" || id === "redirect.update" || id === "redirect.delete") {
      const found = (await redirectsOf(call, hosting)).some((r) => r.alias === account);
      if (id === "redirect.create" && (found || exists)) throw new DomainOrderError(409, "alias_taken", "Esa dirección ya es un buzón o una redirección. Para conservar copia, usa «Copias a otras direcciones».");
      if (id !== "redirect.create" && !found) throw new DomainOrderError(404, "not_found", "Esa redirección no existe.");
      return;
    }
    if (id === "backup.restore") {
      // Se puede restaurar un buzón ya eliminado: debe estar en la copia de ese día
      const inBackup = await need(call, "Hosting_Backup_GetEmailAccounts", { hosting, date: String(p.date) }, (x) => must(strings(x ?? [])));
      if (!inBackup.some((a) => local(a) === account)) throw new DomainOrderError(404, "not_found", "Ese buzón no está en la copia elegida.");
      return;
    }
    if (!exists) throw new DomainOrderError(404, "not_found", "Buzón no encontrado.");
  }

  /** Tras no obtener respuesta: ¿consta ya el cambio? `false` o `null` = no se puede dar por hecho. */
  async function verify(call: MailCall, hosting: string, id: MailOpId, p: Record<string, unknown>): Promise<boolean> {
    const h = { hosting };
    const account = String(p.account ?? p.alias ?? "");
    const flag = async (command: string, expected: boolean, pick: (x: unknown) => boolean | null = bool) => (await need(call, command, h, (x) => must(pick(x)))) === expected;
    const inList = async (command: string, expected: boolean) => (await need(call, command, h, entries)).some((e) => e.domain.toLowerCase() === p.domain) === expected;
    const sameTargets = (a: string[]) => [...a].map((x) => x.toLowerCase()).sort().join() === [...((p.destination as string[]) ?? [])].sort().join();
    switch (id) {
      case "box.create": return (await boxesOf(call, hosting)).some((b) => b.account === account);
      case "box.delete": return !(await boxesOf(call, hosting)).some((b) => b.account === account);
      case "box.activate": return (await boxesOf(call, hosting)).find((b) => b.account === account)?.disabled === false;
      case "box.deactivate": return (await boxesOf(call, hosting)).find((b) => b.account === account)?.disabled === true;
      case "redirect.create":
      case "redirect.update": return (await redirectsOf(call, hosting)).some((r) => r.alias === account && sameTargets(r.destination));
      case "redirect.delete": return !(await redirectsOf(call, hosting)).some((r) => r.alias === account);
      case "catchall.set": return (await redirectsOf(call, hosting)).some((r) => r.catchAll && sameTargets(r.destination));
      case "catchall.off": return !(await redirectsOf(call, hosting)).some((r) => r.catchAll);
      case "filter.geo": return flag("Hosting_Email_Filter_GetGeolocalization", p.active === true);
      case "antispam.on": return flag("Hosting_Email_Antispam_GetConfig", true, (x) => bool(obj(x)?.active));
      case "antispam.off": return flag("Hosting_Email_Antispam_GetConfig", false, (x) => bool(obj(x)?.active));
      case "antispam.score": return (await need(call, "Hosting_Email_Antispam_GetScore", h, Number)) === p.score;
      case "antispam.allow": return inList("Hosting_Email_Antispam_GetWhitelist", true);
      case "antispam.allow.remove": return inList("Hosting_Email_Antispam_GetWhitelist", false);
      case "antispam.block": return inList("Hosting_Email_Antispam_GetBlacklist", true);
      case "antispam.block.remove": return inList("Hosting_Email_Antispam_GetBlacklist", false);
      case "dkim.on": return flag("Hosting_Email_Dkim_IsActive", true);
      case "dkim.off": return flag("Hosting_Email_Dkim_IsActive", false);
      case "tls.on": return flag("Hosting_TlsMail_Get", true);
      case "tls.off": return flag("Hosting_TlsMail_Get", false);
      default: return false; // contraseña, vaciado, respuesta automática, retención, importación, restauración: a revisar
    }
  }

  async function act(tenantId: string, serviceId: number, input: { op: string; params: unknown; confirm?: string; actor: string }): Promise<{ result: MailResult }> {
    if (!isMailOp(input.op)) throw invalid("Operación no disponible.");
    const def: MailOpDef = MAIL_OPS[input.op];
    const parsed = def.schema.safeParse(input.params ?? {});
    // Sin detalles del contenido: puede llevar contraseñas
    if (!parsed.success) throw invalid("Revisa los datos de la operación.");
    const p = parsed.data;
    const { domain: hosting, call } = await d.resolve(tenantId, serviceId);
    const account = p.account ?? p.alias ?? p.destinationUser;
    const target = def.scope === "mailbox" && account ? `${String(account)}@${hosting}` : hosting;
    if (def.kind === "destructive" && input.confirm?.trim().toLowerCase() !== target) throw new DomainOrderError(409, "confirmation_required", `Para confirmar, escribe ${target}.`);
    await check(call, hosting, input.op, p);

    const params: Record<string, MailParam> = { hosting };
    for (const [k, v] of Object.entries(p)) if (v !== undefined) params[k] = v as MailParam;
    if (input.op === "backup.restore") {
      params.emailAccounts = String(p.account);
      delete params.account;
    }
    // La constancia se escribe antes de enviar: si algo se corta, queda «revisar»
    const event = await d.audit.start({ tenantId, serviceId, actor: input.actor, op: input.op, scope: def.scope, target, at: now() });
    const done = async (result: MailEvent["result"], code: number | null) => {
      await d.audit.finish(event, result, code).catch(() => d.log?.("mail_audit_failed", { op: input.op }));
    };
    let reply: { code: number };
    try {
      reply = await call(def.command, params);
    } catch {
      const applied = await verify(call, hosting, input.op, p).catch(() => false);
      await done(applied ? "applied" : "review", null);
      return { result: applied ? "applied" : "review" };
    }
    if (reply.code === SUCCESS || reply.code === SUCCESS_PENDING) {
      const result: MailResult = reply.code === SUCCESS ? "applied" : "pending";
      await done(result, reply.code);
      return { result };
    }
    await done("rejected", reply.code);
    d.log?.("mail_operation_rejected", { op: input.op, code: reply.code });
    throw new DomainOrderError(409, "provider_rejected", `El proveedor ha rechazado la operación (código ${reply.code}). Puede que tu plan de correo no la incluya.`);
  }

  return { view, act };
}

export type MailAdmin = ReturnType<typeof createMailAdmin>;
