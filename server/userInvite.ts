/**
 * Invitación de un usuario de la empresa en curso: UN solo flujo para el panel de la empresa
 * (`admin.createUser`) y para Big Elephant CRM → Accesos (`/_ops/access`, acción `create_invite`).
 * Crea la cuenta con un enlace de un solo uso (72 h), envía la invitación y asigna los roles RBAC si la
 * empresa tiene sus tablas. Quien llama comprueba antes sus permisos y las plazas del plan.
 */
import { createInvitedUser, getDb, resendUserInvite } from "./db";
import { getTrustedBaseUrl } from "./_core/publicUrl";
import { sendInviteEmail } from "./inviteEmail";

export type PanelRole = "user" | "admin" | "monitor" | "agente" | "adminrest" | "controler" | "readonly";
export const INVITE_HOURS = 72;

async function newLink(): Promise<{ token: string; expiry: Date; url: (t: string) => string }> {
  const { nanoid } = await import("nanoid");
  const token = nanoid(48);
  return { token, expiry: new Date(Date.now() + INVITE_HOURS * 3_600_000), url: (t) => `${getTrustedBaseUrl()}/establecer-contrasena?token=${t}` };
}

/** Roles RBAC de un usuario recién invitado (a prueba de fallos: nunca rompe el alta). */
async function assignRbacRoles(userId: number, keys: string[]): Promise<void> {
  const db = await getDb();
  // Sin tablas RBAC (empresas nuevas y producción): el acceso lo da el rol del usuario
  const { rbacTablesAvailable } = await import("./rbacAvailability");
  if (!db || !(await rbacTablesAvailable(db).catch(() => false))) return;
  const { sql } = await import("drizzle-orm");
  for (const roleKey of keys) {
    try {
      const roleResult = await db.execute(sql`SELECT id FROM rbac_roles WHERE \`key\` = ${roleKey} AND is_active = 1`);
      const roleRow = (roleResult as any[][])[0]?.[0] as { id: number } | undefined;
      if (roleRow) {
        await db.execute(sql`INSERT IGNORE INTO rbac_user_roles (user_id, role_id) VALUES (${userId}, ${roleRow.id})`);
      } else {
        console.warn(`[createUser] RBAC role not found or inactive: "${roleKey}"`);
      }
    } catch (rbacErr) {
      console.warn(`[createUser] Failed to assign RBAC role "${roleKey}" to user ${userId}:`, rbacErr);
    }
  }
}

export async function inviteUser(input: { name: string; email: string; role: PanelRole; rbacRoleKeys?: string[] }) {
  const link = await newLink();
  const result = await createInvitedUser({ name: input.name, email: input.email, role: input.role, inviteToken: link.token, inviteTokenExpiry: link.expiry });
  const sent = await sendInviteEmail({ name: input.name, email: input.email, setPasswordUrl: link.url(link.token), role: input.role });
  // Sin rbacRoleKeys, la clave del rol heredado (coinciden 1:1)
  if (result.id) await assignRbacRoles(result.id, input.rbacRoleKeys?.length ? input.rbacRoleKeys : [input.role]);
  return { ...result, token: link.token, sent };
}

/** Enlace nuevo para un usuario que ya existe (el anterior deja de servir) y envío de la invitación. */
export async function sendNewInvite(user: { id: number; name: string; email: string; role: string }): Promise<boolean> {
  const link = await newLink();
  await resendUserInvite(user.id, link.token, link.expiry);
  return !!(await sendInviteEmail({ name: user.name, email: user.email, setPasswordUrl: link.url(link.token), role: user.role }));
}
