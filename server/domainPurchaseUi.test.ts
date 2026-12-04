/** Pantalla de compra de «Mi dominio»: se monta con respuestas de ejemplo y muestra precio, titular y estado. */
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ quote: undefined as unknown, orders: undefined as unknown }));
(globalThis as { React?: unknown }).React = React;

vi.mock("@/lib/trpc", () => {
  const mutation = (data?: () => unknown) => ({ useMutation: () => ({ mutate: () => undefined, isPending: false, isSuccess: false, error: null, data: data?.() }) });
  return {
  trpc: {
    useUtils: () => ({}),
    domains: {
      quote: mutation(() => m.quote),
      buy: mutation(),
      refreshOrder: mutation(),
      cancelOrder: mutation(),
      simulatePayment: mutation(),
      add: mutation(),
      orders: { useQuery: () => ({ data: m.orders }) },
    },
  },
  };
});

import { DomainBuy, DomainOrdersCard } from "../client/src/pages/admin/settings/DomainPurchase";

// Los importes usan espacios duros
const html = (el: React.ReactElement) => renderToStaticMarkup(el).replace(/\s/g, " ");

describe("compra de dominios en el panel", () => {
  it("precio con IVA y renovación antes de pedir nada; aviso de modo simulado; sin textos sin traducir", () => {
    m.quote = { domain: "miempresa.es", tld: "es", currency: "EUR", firstYear: { netCents: 1900, vatCents: 399, totalCents: 2299 }, renewal: { netCents: 2100, vatCents: 441, totalCents: 2541 }, legalForms: [], simulated: true };
    const out = html(React.createElement(DomainBuy, { domain: "miempresa.es", onClose: () => undefined }));
    for (const text of ["19,00 €", "3,99 €", "22,99 €", "25,41 €", "NIF / NIE del titular", "Modo de prueba", "Confirmar y pagar"]) expect(out, text).toContain(text);
    expect(out).not.toContain("settingsDomains.");
  });

  it("registro fallido después de pagar: el cliente ve que no se registró y que se le devolverá", () => {
    m.orders = { enabled: true, simulated: true, orders: [{ id: 2, domain: "rechazo-prueba.es", status: "refund_required", simulated: true, holder: "Ana Prueba", holderEmail: "ana@example.test", amount: { totalCents: 2299 }, renewal: { totalCents: 2299 }, paymentUrl: null, createdAt: 1, registeredAt: null }] };
    const out = html(React.createElement(DomainOrdersCard));
    for (const text of ["No registrado: devolución pendiente", "No se ha podido registrar. Te devolveremos el importe."]) expect(out, text).toContain(text);
    expect(out).not.toContain("a mi web");
  });

  it("pedido registrado: titular, estado y opción de conectar (desactivada si es simulado)", () => {
    const order = { id: 1, domain: "miempresa.es", status: "registered", simulated: false, holder: "Hotel Ensayo SL", holderEmail: "ana@example.test", amount: { totalCents: 2299 }, renewal: { totalCents: 2299 }, paymentUrl: null, createdAt: 1, registeredAt: 2 };
    m.orders = { enabled: true, simulated: false, orders: [order] };
    const real = html(React.createElement(DomainOrdersCard));
    for (const text of ["Registrado", "Hotel Ensayo SL", "Conectar www.miempresa.es a mi web"]) expect(real, text).toContain(text);
    m.orders = { enabled: true, simulated: true, orders: [{ ...order, simulated: true }] };
    const fake = html(React.createElement(DomainOrdersCard));
    expect(fake).toContain("Simulado");
    expect(fake).toMatch(/<button[^>]*disabled=""[^>]*>Conectar www.miempresa.es a mi web/);
    expect(fake).toContain("En la prueba no se puede conectar");
    expect(real).not.toMatch(/<button[^>]*disabled=""[^>]*>Conectar/);
    expect(real + fake).not.toContain("settingsDomains.");
  });
});
