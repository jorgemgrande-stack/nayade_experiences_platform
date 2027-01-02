import { describe, expect, it, vi } from "vitest";
import { createDinahostingRegistrar } from "./controlPlane/dinahostingRegistrar";

function setup(reply: (form: URLSearchParams) => Response) {
  const request = vi.fn<typeof fetch>(async (_url, init) =>
    reply(init?.body as URLSearchParams)
  );
  const registrar = createDinahostingRegistrar({
    username: "test",
    password: "example",
    fetch: request,
  });
  return { registrar, request };
}

const success = (data?: unknown) => Response.json({ responseCode: 1000, data });

describe("Dinahosting", () => {
  it("consulta el dominio normalizado y las dos tarifas de proveedor en EUR", async () => {
    const { registrar, request } = setup(form => {
      if (form.get("command") === "Domain_CheckForRegister") {
        expect(form.get("domain")).toBe("xn--maana-pta.com");
        return success(true);
      }
      expect(form.get("command")).toBe("Billing_Price_Domain");
      expect(form.get("tld")).toBe("com");
      expect(form.get("period")).toBe("1");
      expect(form.get("currency")).toBe("EUR");
      return success(form.get("action") === "create" ? 9.99 : 13.25);
    });

    await expect(registrar.lookup(" Mañana.COM. ")).resolves.toEqual({
      domain: "xn--maana-pta.com",
      available: true,
      providerRates: {
        currency: "EUR",
        years: 1,
        registrationCents: 999,
        renewalCents: 1325,
      },
    });
    expect(request).toHaveBeenCalledTimes(3);
    for (const [url, init] of request.mock.calls) {
      expect(url).toBe("https://dinahosting.com/special/api.php");
      expect(init).toMatchObject({
        method: "POST",
        redirect: "error",
        headers: { authorization: "Basic dGVzdDpleGFtcGxl" },
      });
      const form = init?.body as URLSearchParams;
      expect(form.get("responseType")).toBe("Json");
      expect(form.has("SIMULATE")).toBe(false);
    }
  });

  it("distingue un dominio ocupado de un fallo de la API", async () => {
    const occupied = setup(() => success(false));
    await expect(
      occupied.registrar.lookup("example.com")
    ).resolves.toMatchObject({
      available: false,
      providerRates: null,
    });
    expect(occupied.request).toHaveBeenCalledTimes(1);

    const denied = setup(() =>
      Response.json({
        responseCode: 2200,
        errors: [{ message: "provider detail" }],
      })
    );
    await expect(denied.registrar.lookup("example.com")).rejects.toMatchObject({
      responseCode: 2200,
      message: "Dinahosting rechazó la operación (código 2200).",
    });
  });

  it("rechaza datos mal formados y errores de transporte", async () => {
    await expect(
      setup(() => success("false")).registrar.lookup("example.com")
    ).rejects.toThrow("disponibilidad");
    const badPrice = setup(form => success(form.has("action") ? null : true));
    await expect(badPrice.registrar.lookup("example.com")).rejects.toThrow(
      "tarifa"
    );
    await expect(
      setup(() => new Response("html")).registrar.lookup("example.com")
    ).rejects.toThrow("respuesta");
    const failed = setup(
      () => new Response("private response", { status: 503 })
    );
    await expect(failed.registrar.lookup("example.com")).rejects.toThrow(
      "HTTP 503"
    );
  });

  it("rechaza subdominios, puertos y extensiones fuera del piloto antes de consultar", async () => {
    const { registrar, request } = setup(() => success(true));
    for (const domain of [
      "www.example.com",
      "example.com:443",
      "https://example.com",
      "example.xyz",
    ]) {
      await expect(registrar.lookup(domain)).rejects.toThrow("dominio");
    }
    expect(request).not.toHaveBeenCalled();
  });

  it("solo envía el alta en modo simulación e incluye el titular y el medio de pago explícitos", async () => {
    const { registrar, request } = setup(form => {
      expect(Object.fromEntries(form)).toMatchObject({
        command: "Billing_Buy_DomainUsingContactsIds",
        SIMULATE: "true",
        domain: "example.com",
        "contacts[registrant]": "owner-id",
        "contacts[admin]": "admin-id",
        "contacts[tech]": "tech-id",
        paymentMethodType: "bono",
        period: "1",
      });
      return success();
    });
    await expect(
      registrar.simulateRegistration(
        "example.com",
        {
          registrant: "owner-id",
          admin: "admin-id",
          tech: "tech-id",
        },
        "bono"
      )
    ).resolves.toEqual({ domain: "example.com", simulated: true });
    expect(request).toHaveBeenCalledTimes(1);
  });
});
