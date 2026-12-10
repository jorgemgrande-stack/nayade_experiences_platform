/**
 * Acciones de ACCESOS de una empresa, ejecutadas por el Core en el contexto de esa empresa (ver ./token.ts).
 * Reutilizan los flujos existentes; no hay un segundo motor de usuarios:
 *  - restablecimiento: `requestPasswordReset` (enlace de un solo uso, 60 min, invalida los anteriores);
 *  - invitación: `resendUserInvite` + `sendInviteEmail` (72 h, como el panel de la empresa);
 *  - bloqueo por intentos: `loginThrottle` (desbloquear = limpiar el contador de esa cuenta);
 *  - activar/desactivar: `users.isActive` (desactivar corta las sesiones: el Core lo comprueba en cada petición);
 *  - cerrar sesiones: `users.sessionsRevokedAt` (las sesiones emitidas hasta ahora dejan de valer; puede volver a entrar);
 *  - invitar a una persona nueva: `inviteUser`, el mismo flujo que el panel de la empresa, con su límite de plazas;
 *  - revocar una invitación sin aceptar: se borra el enlace y la cuenta queda desactivada (libera la plaza).
 * Salvaguardas: nunca se devuelve ni se fija una contraseña; la persona propietaria y el último administrador activo
 * no se desactivan; reactivar ocupa plaza; los envíos exigen el correo tecleado por el operador y respetan MAIL_MODE.
 */
import { and, eq, ne } from "drizzle-orm";
import { getDb } from "../../db";
import { users } from "../../../drizzle/schema";
import { getCompanyOwnerEmail } from "../companyOwner";
import { loginLockRemaining, recordLoginSuccess } from "../loginThrottle";
import { mailPolicyFromEnv, scopeAllows, type MailPolicy } from "../../mail/policy";
import { getTenantIdOrDefault } from "../tenant";
import { SEAT_ROLES } from "../../planSeats";
import { decide } from "../capabilities/model";
import type { OpsAccessAction, OpsInvite } from "./token";

export interface AccessUserView {
  id: number;
  name: string | null;
  email: string | null;
  role: string;
  owner: boolean;
  active: boolean;
  hasPassword: boolean;
  invitation: "accepted" | "pending" | "expired" | "none";
  invitationExpiresAt: string | null;
  lastSignedIn: string | null;
  sessionsRevokedAt: string | null;
  createdAt: string | null;
  lockedForSeconds: number;
}

export type AccessResult =
  | { ok: true; action: OpsAccessAction; users?: AccessUserView[]; mailMode?: MailPolicy["mode"]; accessMail?: { invite: boolean; reset: boolean }; invitations?: InvitationOptions; userId?: number; mail?: MailOutcome; active?: boolean; integrations?: unknown; check?: unknown; modules?: unknown; jobs?: unknown }
  | { ok: false; error: AccessError; message: string };

export type AccessError = "not_found" | "confirm_mismatch" | "owner_protected" | "last_admin" | "no_email" | "inactive" | "already_accepted" | "seat_limit" | "db_unavailable" | "unknown_provider" | "not_configured" | "user_exists" | "invite_pending" | "not_pending" | "role_not_available";
export type MailOutcome = "sent" | "mail_disabled" | "sandbox_blocked" | "scope_blocked" | "send_failed";

/** Lo que se puede ofrecer al invitar: roles con acceso al panel y plazas del plan (null: no se pudieron leer). */
export interface InvitationOptions {
  roles: string[];
  seats: { used: number; limit: number | null } | null;
}

const fail = (error: AccessError, message: string): AccessResult => ({ ok: false, error, message });

/** Instante de una revocación, truncado al segundo (la comparación con `iat` es por segundos). */
export const revocationInstant = (now = Date.now()): Date => new Date(Math.floor(now / 1000) * 1000);

/** ¿Saldría el correo? off: no sale nada; sandbox: solo a la lista autorizada. Se decide ANTES de crear enlaces. */
export function mailGate(
  policy: Pick<MailPolicy, "mode" | "allowAddresses" | "allowDomains"> & Partial<Pick<MailPolicy, "scope">>,
  email: string,
  ctx: { tenantId?: string | null; category?: string } = {},
): MailOutcome {
  if (policy.mode === "off") return "mail_disabled";
  // Ámbito (MAIL_SCOPE_TENANTS / MAIL_SCOPE_CATEGORIES): fuera de él no se crea ningún enlace
  if (policy.scope && !scopeAllows({ scope: policy.scope }, ctx.tenantId, ctx.category)) return "scope_blocked";
  if (policy.mode === "sandbox") {
    const e = email.trim().toLowerCase();
    const domain = e.split("@")[1] ?? "";
    if (!policy.allowAddresses.has(e) && !policy.allowDomains.has(domain)) return "sandbox_blocked";
  }
  return "sent";
}

export function invitationState(u: { inviteAccepted: boolean; inviteToken: string | null; inviteTokenExpiry: Date | null }, now = Date.now()): AccessUserView["invitation"] {
  if (u.inviteAccepted) return "accepted";
  if (!u.inviteToken) return "none";
  return u.inviteTokenExpiry && u.inviteTokenExpiry.getTime() > now ? "pending" : "expired";
}

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);

export interface AccessActionDeps {
  policy?: () => MailPolicy;
  requestReset?: (email: string) => Promise<unknown>;
  sendInvite?: (u: { id: number; name: string; email: string; role: string }) => Promise<unknown>;
  seatAvailable?: () => Promise<void>;
  /** Datos de la invitación firmados por el plano de control (`create_invite`). */
  invite?: OpsInvite;
  /** Roles que la empresa admite y plazas del plan. */
  invitationOptions?: () => Promise<InvitationOptions>;
  /** Empresa en cuyo contexto se ejecuta (por defecto, la del contexto actual). */
  tenantId?: string | null;
}

const currentTenant = (): string | null => {
  try {
    return getTenantIdOrDefault();
  } catch {
    return null;
  }
};

/** Correos de acceso que pueden salir para una empresa (sin mirar el destinatario, que se valida en el envío). */
export function accessMailFor(p: MailPolicy, tenantId: string | null): { invite: boolean; reset: boolean } {
  if (p.mode === "off") return { invite: false, reset: false };
  return { invite: scopeAllows(p, tenantId, "user_invite"), reset: scopeAllows(p, tenantId, "password_reset") };
}

/** ¿Tiene la empresa Restaurant Net en uso? Si las licencias no pueden leerse, no (falla cerrado). */
async function restaurantInUse(): Promise<boolean> {
  try {
    const { getCapabilityAccess } = await import("../capabilities/access");
    const access = getCapabilityAccess();
    const grants = await access.grants();
    // null: instalación sin licencias por capacidad
    return !grants || decide(grants, "restaurant-net", { write: true, now: access.currentTime() }).allowed;
  } catch {
    return false;
  }
}

/** Roles que ocupan plaza (dan acceso al panel). «Responsable de restaurante», solo con Restaurant Net en uso. */
async function invitationOptions(): Promise<InvitationOptions> {
  const restaurant = await restaurantInUse();
  let seats: InvitationOptions["seats"] = null;
  try {
    const { countSeatUsers, currentLicence } = await import("../../setupWizardDb");
    const licence = await currentLicence();
    seats = { used: await countSeatUsers(), limit: licence.plan ? licence.userLimit : null };
  } catch {
    seats = null;
  }
  return { roles: SEAT_ROLES.filter((r) => r !== "adminrest" || restaurant), seats };
}

/** Plaza libre según el límite efectivo del plan (la misma comprobación que el panel); null si cabe. */
async function seatProblem(deps: AccessActionDeps): Promise<AccessResult | null> {
  try {
    await (deps.seatAvailable ?? (async () => (await import("../../setupWizardDb")).assertSeatAvailable()))();
    return null;
  } catch (e) {
    if ((e as { code?: string }).code === "SERVICE_UNAVAILABLE") return fail("db_unavailable", "No se pudo comprobar el límite de usuarios del plan; inténtalo en unos minutos");
    return fail("seat_limit", "La empresa no tiene plazas de usuario libres en su plan");
  }
}

export async function runAccessAction(act: OpsAccessAction, uid: number | undefined, confirm: string | undefined, deps: AccessActionDeps = {}): Promise<AccessResult> {
  const db = await getDb();
  if (!db) return fail("db_unavailable", "Base de datos de la empresa no disponible");
  const ownerEmail = await getCompanyOwnerEmail();

  if (act === "list") {
    const rows = await db.select().from(users).limit(500);
    return {
      ok: true,
      action: act,
      // Modo de correo EFECTIVO de esta instalación: la interfaz avisa antes de ofrecer un envío que no saldría
      mailMode: (deps.policy ?? (() => mailPolicyFromEnv(process.env)))().mode,
      // ¿Pueden salir los correos de acceso DE ESTA EMPRESA? (modo y ámbito; el destinatario se comprueba al enviar)
      accessMail: accessMailFor((deps.policy ?? (() => mailPolicyFromEnv(process.env)))(), deps.tenantId ?? currentTenant()),
      invitations: await (deps.invitationOptions ?? invitationOptions)(),
      users: rows.map((u) => ({
        id: u.id,
        name: u.name ?? null,
        email: u.email ?? null,
        role: String(u.role),
        owner: !!ownerEmail && (u.email ?? "").toLowerCase() === ownerEmail && u.role === "admin",
        active: !!u.isActive,
        hasPassword: !!u.passwordHash,
        invitation: invitationState({ inviteAccepted: !!u.inviteAccepted, inviteToken: u.inviteToken ?? null, inviteTokenExpiry: u.inviteTokenExpiry ?? null }),
        invitationExpiresAt: iso(u.inviteTokenExpiry),
        lastSignedIn: iso(u.lastSignedIn),
        sessionsRevokedAt: iso(u.sessionsRevokedAt),
        createdAt: iso(u.createdAt),
        lockedForSeconds: u.email ? Math.ceil(loginLockRemaining(u.email) / 1000) : 0,
      })),
    };
  }

  if (act === "create_invite") {
    const inv = deps.invite;
    if (!inv) return fail("not_found", "Faltan los datos de la invitación");
    const { roles } = await (deps.invitationOptions ?? invitationOptions)();
    if (!roles.includes(inv.role)) return fail("role_not_available", "Ese rol no está disponible en esta empresa");
    const to = inv.email.trim().toLowerCase();
    const name = inv.name.trim();
    const [prev] = await db.select().from(users).where(eq(users.email, to)).limit(1);
    // Invitación revocada antes (nunca aceptada, sin contraseña ni enlace): se puede volver a invitar sobre ella
    const revoked = !!prev && !prev.isActive && !prev.inviteAccepted && !prev.passwordHash && !prev.inviteToken && prev.loginMethod === "local";
    if (prev && !revoked) {
      const state = invitationState({ inviteAccepted: !!prev.inviteAccepted, inviteToken: prev.inviteToken ?? null, inviteTokenExpiry: prev.inviteTokenExpiry ?? null });
      if (prev.isActive && (state === "pending" || state === "expired")) return fail("invite_pending", "Ya hay una invitación sin aceptar para ese correo: usa «Reenviar invitación»");
      return fail("user_exists", prev.isActive ? "Ya existe una cuenta con ese correo en esta empresa" : "Ya existe una cuenta desactivada con ese correo: actívala desde la lista");
    }
    const noSeat = await seatProblem(deps);
    if (noSeat) return noSeat;
    const gate = mailGate((deps.policy ?? (() => mailPolicyFromEnv(process.env)))(), to, { tenantId: deps.tenantId ?? currentTenant(), category: "user_invite" });
    // Sin envío posible no se crea la cuenta (nadie recibiría el enlace y ocuparía una plaza)
    if (gate !== "sent") return { ok: true, action: act, mail: gate };
    const { inviteUser, sendNewInvite } = await import("../../userInvite");
    if (revoked) {
      await db.update(users).set({ name, role: inv.role as (typeof SEAT_ROLES)[number], isActive: true, updatedAt: new Date() }).where(eq(users.id, prev.id));
      const sent = await sendNewInvite({ id: prev.id, name, email: to, role: inv.role });
      return { ok: true, action: act, userId: prev.id, mail: sent ? "sent" : "send_failed" };
    }
    const created = await inviteUser({ name, email: to, role: inv.role as (typeof SEAT_ROLES)[number] });
    return { ok: true, action: act, userId: created.id, mail: created.sent ? "sent" : "send_failed" };
  }

  const [u] = await db.select().from(users).where(eq(users.id, uid!)).limit(1);
  if (!u) return fail("not_found", "El usuario no existe en esta empresa");
  const email = (u.email ?? "").trim().toLowerCase();
  const isOwner = !!ownerEmail && email === ownerEmail && u.role === "admin";
  const policy = (deps.policy ?? (() => mailPolicyFromEnv(process.env)))();

  if (act === "reset" || act === "invite") {
    if (!email) return fail("no_email", "El usuario no tiene correo");
    // Confirmación expresa: el operador teclea el correo del destinatario
    if ((confirm ?? "").trim().toLowerCase() !== email) return fail("confirm_mismatch", "El correo de confirmación no coincide con el del usuario");
    if (!u.isActive) return fail("inactive", "El usuario está desactivado");
    if (act === "invite" && u.inviteAccepted) return fail("already_accepted", "La invitación ya se aceptó: usa el restablecimiento");
    const gate = mailGate(policy, email, { tenantId: deps.tenantId ?? currentTenant(), category: act === "reset" ? "password_reset" : "user_invite" });
    // Sin envío posible no se crea ningún enlace (nadie lo recibiría): la contraseña y los enlaces vigentes no cambian
    if (gate !== "sent") return { ok: true, action: act, mail: gate };
    if (act === "reset") {
      await (deps.requestReset ?? (async (e: string) => (await import("../../passwordReset")).requestPasswordReset(e)))(email);
    } else {
      await (deps.sendInvite ?? (async (x) => (await import("../../userInvite")).sendNewInvite(x)))({ id: u.id, name: u.name ?? "", email, role: String(u.role) });
    }
    return { ok: true, action: act, mail: "sent" };
  }

  if (act === "unlock") {
    if (email) recordLoginSuccess(email);
    return { ok: true, action: act };
  }

  if (act === "revoke") {
    // Todas las sesiones emitidas hasta este segundo dejan de valer en la siguiente petición (ver localAuth)
    // Segundo TRUNCADO: TIMESTAMP de MySQL redondea las fracciones y podría revocar una sesión iniciada después
    await db.update(users).set({ sessionsRevokedAt: revocationInstant(), updatedAt: new Date() }).where(eq(users.id, u.id));
    return { ok: true, action: act };
  }

  /** Salvaguardas antes de dejar una cuenta sin acceso: ni la propietaria ni el último administrador activo. */
  const protection = async (): Promise<AccessResult | null> => {
    if (isOwner) return fail("owner_protected", "La persona propietaria de la empresa no se desactiva desde aquí");
    if (u.role !== "admin") return null;
    const others = await db.select({ id: users.id }).from(users).where(and(eq(users.role, "admin"), eq(users.isActive, true), ne(users.id, u.id))).limit(1);
    return others.length ? null : fail("last_admin", "Es el último administrador activo de la empresa");
  };

  if (act === "cancel_invite") {
    const state = invitationState({ inviteAccepted: !!u.inviteAccepted, inviteToken: u.inviteToken ?? null, inviteTokenExpiry: u.inviteTokenExpiry ?? null });
    if (state !== "pending" && state !== "expired") return fail("not_pending", "Este usuario no tiene ninguna invitación sin aceptar");
    const blocked = u.isActive ? await protection() : null;
    if (blocked) return blocked;
    await db.update(users).set({ inviteToken: null, inviteTokenExpiry: null, isActive: false, updatedAt: new Date() }).where(eq(users.id, u.id));
    return { ok: true, action: act, active: false };
  }

  // activate / deactivate
  const want = act === "activate";
  if (!!u.isActive === want) return { ok: true, action: act, active: want };
  const refused = want ? await seatProblem(deps) : await protection();
  if (refused) return refused;
  await db.update(users).set({ isActive: want, updatedAt: new Date() }).where(eq(users.id, u.id));
  return { ok: true, action: act, active: want };
}
