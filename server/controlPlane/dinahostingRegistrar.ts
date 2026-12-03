import { normalizeHost } from "../_core/tenantRegistry/host";

const ENDPOINT = "https://dinahosting.com/special/api.php";
const PILOT_DOMAIN = /^[^.]+\.(com|es|net|org)$/;

type Command =
  | "Domain_CheckForRegister"
  | "Billing_Price_Domain"
  | "Billing_Buy_DomainUsingContactsIds";

export class DinahostingError extends Error {
  constructor(
    message: string,
    readonly responseCode?: number
  ) {
    super(message);
    this.name = "DinahostingError";
  }
}

function registrableDomain(input: string) {
  const domain = input.includes(":") ? null : normalizeHost(input);
  const tld = domain?.match(PILOT_DOMAIN)?.[1];
  if (!domain || !tld) {
    throw new DinahostingError(
      "Introduce un dominio raíz .com, .es, .net u .org."
    );
  }
  return { domain, tld };
}

function priceInCents(data: unknown): number {
  if (typeof data === "number" && Number.isFinite(data) && data >= 0) {
    const cents = Math.round(data * 100);
    if (Number.isSafeInteger(cents)) return cents;
  }
  throw new DinahostingError("Dinahosting devolvió una tarifa inválida.");
}

export function createDinahostingRegistrar({
  username,
  password,
  fetch: request = fetch,
}: {
  username: string;
  password: string;
  fetch?: typeof fetch;
}) {
  if (!username.trim() || username.includes(":") || !password.trim()) {
    throw new DinahostingError(
      "Configura el usuario y la contraseña de la API de Dinahosting."
    );
  }
  const authorization = `Basic ${Buffer.from(`${username}:${password}`).toString("base64")}`;

  async function call(
    command: Command,
    fields: Record<string, string>,
    simulate = false
  ) {
    const body = new URLSearchParams({
      ...fields,
      command,
      responseType: "Json",
    });
    if (simulate) body.set("SIMULATE", "true");
    const response = await request(ENDPOINT, {
      method: "POST",
      headers: { authorization },
      body,
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
    }).catch(() => {
      throw new DinahostingError("No se pudo conectar con Dinahosting.");
    });
    if (!response.ok) {
      throw new DinahostingError(
        `Dinahosting devolvió HTTP ${response.status}.`
      );
    }
    const result = (await response.json().catch(() => null)) as {
      responseCode?: unknown;
      data?: unknown;
    } | null;
    const code = result?.responseCode;
    if (typeof code !== "number" || !Number.isInteger(code)) {
      throw new DinahostingError(
        "Dinahosting devolvió una respuesta inválida."
      );
    }
    if (code !== 1000) {
      throw new DinahostingError(
        `Dinahosting rechazó la operación (código ${code}).`,
        code
      );
    }
    return result?.data;
  }

  return {
    async lookup(input: string) {
      const { domain, tld } = registrableDomain(input);
      const available = await call("Domain_CheckForRegister", { domain });
      if (typeof available !== "boolean") {
        throw new DinahostingError(
          "Dinahosting devolvió una disponibilidad inválida."
        );
      }
      if (!available) return { domain, available, providerRates: null };

      const price = (action: "create" | "renew") =>
        call("Billing_Price_Domain", {
          tld,
          period: "1",
          action,
          currency: "EUR",
        }).then(priceInCents);
      const [registrationCents, renewalCents] = await Promise.all([
        price("create"),
        price("renew"),
      ]);
      return {
        domain,
        available,
        providerRates: {
          currency: "EUR" as const,
          years: 1,
          registrationCents,
          renewalCents,
        },
      };
    },

    async simulateRegistration(
      input: string,
      contacts: { registrant: string; admin: string; tech: string },
      paymentMethodType: "saldo" | "bono"
    ) {
      const { domain } = registrableDomain(input);
      if (
        ![contacts.registrant, contacts.admin, contacts.tech].every(id =>
          id.trim()
        )
      ) {
        throw new DinahostingError(
          "Indica los IDs de contacto del titular, administrativo y técnico."
        );
      }
      await call(
        "Billing_Buy_DomainUsingContactsIds",
        {
          domain,
          period: "1",
          "contacts[registrant]": contacts.registrant,
          "contacts[admin]": contacts.admin,
          "contacts[tech]": contacts.tech,
          paymentMethodType,
        },
        true
      );
      return { domain, simulated: true };
    },
  };
}
