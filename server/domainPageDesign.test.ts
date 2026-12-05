/** «Dominio propio»: las tarifas de la pantalla son las mismas que cobra la compra, y solo con la compra abierta. */
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { createDomainOrders, MemoryDomainOrderStore } from "./commerce/domainOrders";
import { simulatedPayments } from "./commerce/domainPayments";
import { withVat } from "../shared/domainOrders";

(globalThis as { React?: unknown }).React = React;
vi.mock("@/lib/trpc", () => ({ trpc: {} }));

import { DomainPrices } from "../client/src/pages/admin/settings/DomainSearch";
import { domainTerms } from "./commerce/domainTerms";
import { Accepted, Conditions, MailIncludes, MailSummary, ServiceCards } from "../client/src/pages/admin/settings/DomainServices";

const SALE = { es: { firstCents: 1900, renewCents: 1900 }, com: { firstCents: 2400, renewCents: 2400 }, net: { firstCents: 2200, renewCents: 2200 }, org: { firstCents: 2300, renewCents: 2300 } };
const service = (tenants: string[], mode: "simulated" | "off" = "simulated") =>
  createDomainOrders({ mode, tenants: new Set(tenants), prices: SALE, store: new MemoryDomainOrderStore(), registrar: {} as never, payments: simulatedPayments(), tenantExists: async () => true });
const html = (el: React.ReactElement) => renderToStaticMarkup(el).replace(/\s/g, " ");

describe("tarifas de la pantalla", () => {
  it("llegan de la configuración de venta, con IVA, solo para quien puede comprar", async () => {
    const state = await service(["*"]).state("t1-uno");
    expect(state.prices?.map((p) => [p.tld, p.first.totalCents, p.renewal.totalCents])).toEqual([["es", 2299, 2299], ["com", 2904, 2904], ["net", 2662, 2662], ["org", 2783, 2783]]);
    expect((await service(["otra"]).state("t1-uno")).prices).toBeUndefined();
    expect((await service(["*"], "off").state("t1-uno")).prices).toBeUndefined();
  });

  it("alta y renovación iguales: un precio; distintas: los dos", () => {
    const same = html(React.createElement(DomainPrices, { prices: [{ tld: "es", first: withVat(1900), renewal: withVat(1900) }] }));
    for (const text of [".es", "22,99 €", "Primer año y renovación anual · IVA incluido"]) expect(same, text).toContain(text);
    const differ = html(React.createElement(DomainPrices, { prices: [{ tld: "es", first: withVat(1900), renewal: withVat(2100) }] }));
    for (const text of ["22,99 €", "25,41 €", "Renovación anual", "por separado"]) expect(differ, text).toContain(text);
    expect(same + differ).not.toContain("settingsDomains.");
    expect(html(React.createElement(DomainPrices, { prices: [] }))).toBe("");
  });
});

describe("correo profesional y traer mi dominio", () => {
  const closed = { mail: { enabled: false, simulated: false, price: null, domains: [] }, transfer: { enabled: false, simulated: false, prices: [] }, orders: [] };

  it("condiciones junto al pago: precio con IVA, renovación, activación, requisitos, fallo y textos generales", () => {
    const render = (kind: "mail" | "transfer") => html(React.createElement(Conditions, { terms: domainTerms(kind, "es", withVat(4500), withVat(4500)) })).replace(/<!-- -->/g, "");
    for (const kind of ["mail", "transfer"] as const) {
      const out = render(kind);
      for (const text of ["54,45 € con IVA incluido", "45,00 € más 9,45 € de IVA", "54,45 € al año", "Activación", "Si algo falla después del pago", "https://www.bigelephant.es/terminos-y-condiciones", "https://www.bigelephant.es/cancelaciones-y-desistimiento"]) expect(out, text).toContain(text);
      expect(out).not.toContain("settingsDomains.");
      expect(out).not.toMatch(/{w+}/);
    }
    expect(render("transfer")).toContain("Requisitos");
    expect(html(React.createElement(ServiceCards, { data: closed }))).not.toMatch(/buzones y|GB/);
  });

  it("«Desde» toma el menor del catálogo y, si la renovación difiere, se indica en cada extensión", () => {
    const prices = [{ tld: "com", first: withVat(2400), renewal: withVat(2400) }, { tld: "es", first: withVat(1900), renewal: withVat(2100) }];
    const out = html(React.createElement(ServiceCards, { data: { ...closed, transfer: { enabled: true, simulated: false, prices } } })).replace(/<!-- -->/g, "");
    for (const part of ["Desde 22,99 €", "renueva 25,41 €", "renueva 29,04 €", "figura en cada extensión"]) expect(out, part).toContain(part);
  });

  it("módulo de correo: qué incluye (sin almacenamiento sin confirmar) y resumen junto al pago", () => {
    const includes = html(React.createElement(MailIncludes));
    for (const part of ["Qué incluye", "Direcciones con tu dominio", "hola@tudominio.es", "Acceso por webmail", "Outlook"]) expect(includes, part).toContain(part);
    expect(includes).not.toMatch(/GB|10 cuentas|settingsDomains\./);
    const summary = html(React.createElement(MailSummary, { domain: "uno.es", first: withVat(4500), renewal: withVat(4500) })).replace(/<!-- -->/g, "");
    for (const part of ["uno.es", "Primer año", "Renovación anual", "54,45 € · IVA incluido"]) expect(summary, part).toContain(part);
  });

  it("lo aceptado se muestra con su fecha, versión y texto guardado, no con los textos actuales", () => {
    const stored = { ...domainTerms("mail", "es", withVat(4500), withVat(4500)), lines: ["Texto aceptado en su día"], acceptedAt: Date.UTC(2026, 11, 5, 10) };
    const out = html(React.createElement(Accepted, { acceptance: stored })).replace(/<!-- -->/g, "");
    for (const part of ["Condiciones aceptadas el", stored.version, "Texto aceptado en su día", "54,45 €"]) expect(out, part).toContain(part);
  });

  it("sin la venta abierta: las dos tarjetas con «Próximamente», sin precio ni botón", () => {
    const out = html(React.createElement(ServiceCards, { data: closed }));
    for (const text of ["Correo profesional", "Traer mi dominio", "Próximamente"]) expect(out, text).toContain(text);
    expect(out.match(/Próximamente/g)).toHaveLength(2);
    expect(out).not.toContain("€");
    expect(out).not.toContain("<button");
  });

  it("abierta: precio final con IVA y botón de cada servicio", () => {
    const data = {
      mail: { enabled: true, simulated: false, price: { first: withVat(3000), renewal: withVat(3000) }, domains: ["uno.es"] },
      transfer: { enabled: true, simulated: false, prices: [{ tld: "es", first: withVat(1900), renewal: withVat(1900) }] },
      orders: [],
    };
    const out = html(React.createElement(ServiceCards, { data }));
    const text = out.replace(/<!-- -->/g, "").replace(/<[^>]+>/g, " ").replace(/ +/g, " ");
    for (const part of ["Tu correo con tu propio dominio", "Acceso desde navegador y móvil", "36,30 € / año", "IVA incluido · Renovación 36,30 € al año", "Contratar correo", "Traslada a Big Elephant el dominio que ya tienes", "Desde 22,99 €", ".es 22,99 €", "La renovación anual cuesta lo mismo", "Consultar traslado"]) expect(text, part).toContain(part);
    expect(text).not.toMatch(/GB|10 cuentas/);
    expect(out).not.toContain("Próximamente");
    expect(out).not.toContain("settingsDomains.");
    expect(out).toContain("items-stretch");
  });
});
