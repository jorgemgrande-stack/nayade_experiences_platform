/**
 * Alta de un dominio en Dinahosting (`Billing_Buy_Domain`). ES LA ÚNICA ORDEN QUE GASTA DINERO y solo se construye con
 * `CP_DOMAIN_PURCHASE_MODE=real`. Va aparte del cliente de consultas, que sigue sin poder comprar.
 *
 * Las claves de los contactos salen del ejemplo de la documentación pública (v1.7). El envío de `contacts[...]` como
 * formulario NO está verificado contra la cuenta: se confirma con el primer alta autorizada.
 */
import { holderName, normalizePhone, type Registrant } from "../../shared/domainOrders";
import { classifyRegistration, type RegistrationOutcome } from "./dinahostingOutcome";
import { DinahostingError } from "./dinahostingClient";

const ENDPOINT = "https://dinahosting.com/special/api.php";
const TIMEOUT_MS = 30_000;

export function registrationParams(domain: string, r: Registrant): Record<string, string> {
  const params: Record<string, string> = { command: "Billing_Buy_Domain", responseType: "Json", domain, period: "1", whoisProtection: "false" };
  const phone = normalizePhone(r.phone) ?? r.phone;
  const id = (v: string | undefined) => (v ?? "").toUpperCase().replace(/ /g, "");
  const company = r.holderType === "company";
  const set = (role: "Registrant" | "Admin" | "Tech" | "Billing", key: string, value: string) => {
    params[`contacts[${role}${key}]`] = value;
  };
  for (const role of ["Registrant", "Admin", "Tech", "Billing"] as const) {
    set(role, "FirstName", r.firstName);
    set(role, "LastName", r.lastName);
    set(role, "Address1", r.address);
    set(role, "City", r.city);
    set(role, "StateProvince", r.province);
    set(role, "PostalCode", r.postalCode);
    set(role, "Country", r.country);
    set(role, "Phone", phone);
    set(role, "EmailAddress", r.email);
  }
  // Titular: la sociedad o la persona. Los demás contactos son siempre la persona física
  if (company) {
    set("Registrant", "OrganizationName", holderName(r));
    set("Registrant", "LegalForm", String(r.legalForm ?? ""));
  }
  if (r.idNumber) set("Registrant", "Identification", id(r.idNumber));
  const personId = id(company ? r.contactIdNumber : r.idNumber);
  if (personId) for (const role of ["Admin", "Tech", "Billing"] as const) set(role, "Identification", personId);
  return params;
}

export function createDinahostingRegistration({ username, password, fetch: request = fetch }: { username: string; password: string; fetch?: typeof fetch }) {
  if (!username.trim() || username.includes(":") || !password) throw new Error("Credenciales de Dinahosting incompletas o no válidas");
  const authorization = `Basic ${Buffer.from(`${username}:${password}`, "utf8").toString("base64")}`;
  /** Envía el alta UNA vez, sin reintentos. Todo lo que no sea un resultado reconocido es incierto. */
  return async function register(domain: string, registrant: Registrant): Promise<RegistrationOutcome> {
    try {
      const response = await request(ENDPOINT, { method: "POST", headers: { authorization }, body: new URLSearchParams(registrationParams(domain, registrant)), redirect: "error", signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (response.status !== 200) return "uncertain";
      const json = (await response.json().catch(() => null)) as { responseCode?: unknown; errors?: unknown } | null;
      const first = Array.isArray(json?.errors) ? (json.errors[0] as { code?: unknown } | undefined) : undefined;
      const errorCode = Number(first?.code);
      let code = Number(json?.responseCode);
      if (!Number.isInteger(code)) return "uncertain";
      if ((code === 1000 || code === 1001) && Number.isInteger(errorCode) && errorCode > 0) code = errorCode;
      return code === 1000 || code === 1001 ? classifyRegistration({ code }) : classifyRegistration(new DinahostingError("rejected", "Alta rechazada", code));
    } catch {
      return "uncertain";
    }
  };
}
