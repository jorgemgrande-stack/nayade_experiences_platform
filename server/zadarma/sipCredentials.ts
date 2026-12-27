/**
 * Credenciales SIP de la extensión de la centralita que usa el motor de voz (Vapi), SEPARADAS de las claves de la API de la
 * cuenta (`userKey`/`userSecret`). Cada empresa guarda las suyas en su propia bóveda cifrada (proveedor `zadarma_sip`); nunca salen
 * en una respuesta, un registro ni una traza. La interfaz solo recibe el estado (configurada o no) y el usuario de autenticación,
 * que no es secreto.
 *
 * Fuente: «Integración Zadarma y VAPI.ai» (zadarma.com/es/support/instructions/vapiai/): el `authUsername` es
 * `<id de la centralita>-<extensión>` (p. ej. `1234-100`) y la contraseña es la de esa extensión, que se genera en el área
 * personal del proveedor (Mi Centralita → Extensiones). Elephant NO la lee ni la crea por la API del proveedor.
 */
import { ZadarmaServiceError } from "./deps";

export const ZADARMA_SIP_PROVIDER = "zadarma_sip";

export interface SipCredentials { pbxId: string; extension: string; password: string }
export interface SipStatus {
  configured: boolean;
  /** Usuario de autenticación `<centralita>-<extensión>` (no es secreto). */
  login: string | null;
  extension: string | null;
}

export interface SipVault {
  get(): Promise<SipCredentials | null>;
  save(c: SipCredentials, actor: string): Promise<void>;
  clear(actor: string): Promise<void>;
}

export const PBX_ID_RE = /^\d{3,10}$/;
export const EXTENSION_RE = /^\d{3,5}$/;
export const SIP_PASSWORD_RE = /^[\x21-\x7E]{8,64}$/;

export const sipLogin = (c: Pick<SipCredentials, "pbxId" | "extension">) => `${c.pbxId}-${c.extension}`;

export function sipProblems(c: Partial<SipCredentials>): string[] {
  const out: string[] = [];
  if (!PBX_ID_RE.test(c.pbxId ?? "")) out.push("El identificador de la centralita son solo cifras (lo ves en Mi Centralita).");
  if (!EXTENSION_RE.test(c.extension ?? "")) out.push("La extensión son entre 3 y 5 cifras.");
  if (!SIP_PASSWORD_RE.test(c.password ?? "")) out.push("La contraseña de la extensión debe tener entre 8 y 64 caracteres visibles, sin espacios.");
  return out;
}

export class SipCredentialsService {
  constructor(private readonly d: { sip: SipVault; hasCredentials: () => Promise<boolean> }) {}

  async status(): Promise<SipStatus> {
    const c = await this.d.sip.get();
    return c ? { configured: true, login: sipLogin(c), extension: c.extension } : { configured: false, login: null, extension: null };
  }

  /** Guarda (o sustituye) las credenciales. Exige la cuenta de telefonía conectada: los secretos SIP pertenecen a esa cuenta. */
  async save(input: SipCredentials, actor: string): Promise<SipStatus> {
    const problems = sipProblems(input);
    if (problems.length) throw new ZadarmaServiceError("invalid_input", problems.join(" "));
    if (!(await this.d.hasCredentials())) throw new ZadarmaServiceError("precondition", "Primero conecta tu cuenta de telefonía.");
    await this.d.sip.save({ pbxId: input.pbxId.trim(), extension: input.extension.trim(), password: input.password }, actor);
    return this.status();
  }

  /** Revoca las credenciales SIP en Elephant. Idempotente. La contraseña de la extensión en el proveedor la cambia la empresa en su panel. */
  async clear(actor: string): Promise<SipStatus> {
    await this.d.sip.clear(actor);
    return this.status();
  }
}
