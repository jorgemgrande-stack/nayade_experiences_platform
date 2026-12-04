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
      status: { useQuery: () => ({ data: undefined }) },
      payRenewal: mutation(),
      simulateRenewalPayment: mutation(),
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
    for (const text of ["19,00 €", "3,99 €", "22,99 €", "25,41 €", "NIF / NIE del titular", "Modo de prueba", "Confirmar y pagar", "La renovación se tramita después de tu pago", "Si no pagas a tiempo, el dominio caducará"]) expect(out, text).toContain(text);
    expect(out).not.toContain("settingsDomains.");
  });

  it("desde 30 días antes: caducidad, plazo y botón de pagar la renovación; pagada, pendiente de renovación", () => {
    const base = { id: 3, domain: "miempresa.es", status: "registered", simulated: false, holder: "Ana", holderEmail: "ana@example.test", amount: { totalCents: 2299 }, renewal: { totalCents: 2299 }, paymentUrl: null, createdAt: 1, registeredAt: 2, expiresAt: Date.UTC(2027, 11, 4, 12) };
    const due = { id: 1, contactSupport: false, late: false, status: "upcoming", expiresAt: base.expiresAt, deadline: Date.UTC(2027, 11, 1, 12), amount: { totalCents: 2299 }, paymentUrl: null, canPay: true };
    m.orders = { enabled: true, simulated: false, orders: [{ ...base, due }] };
    const out = html(React.createElement(DomainOrdersCard));
    for (const text of ["Caduca el 4/12/2027", "1 de diciembre de 2027", "hora peninsular", "Pagar renovación 22,99 €"]) expect(out, text).toContain(text);
    m.orders = { enabled: true, simulated: false, orders: [{ ...base, due: { ...due, status: "paid", canPay: false } }] };
    const paid = html(React.createElement(DomainOrdersCard));
    expect(paid).toContain("Pendiente de renovación");
    expect(paid).not.toContain("Pagar renovación");
  });

  it("plazo cerrado: soporte en lugar del pago, sin prometer la renovación", () => {
    const due = { id: 1, status: "awaiting_payment", expiresAt: Date.UTC(2027, 11, 4, 12), deadline: Date.UTC(2027, 11, 1, 22, 59, 59), amount: { totalCents: 2299 }, paymentUrl: null, canPay: false, contactSupport: true, late: false };
    m.orders = { enabled: true, simulated: true, supportEmail: "soporte@example.test", orders: [{ id: 4, domain: "miempresa.es", status: "registered", simulated: true, holder: "Ana", holderEmail: "ana@example.test", amount: { totalCents: 2299 }, renewal: { totalCents: 2299 }, paymentUrl: null, createdAt: 1, registeredAt: 2, expiresAt: due.expiresAt, due }] };
    const out = html(React.createElement(DomainOrdersCard));
    for (const text of ["Contactar con soporte", "mailto:soporte@example.test", "sin garantizarlo"]) expect(out, text).toContain(text);
    expect(out).not.toContain("Pagar renovación");
    expect(out).not.toContain("Simular pago");
  });

  it("con las altas apagadas, el dominio registrado se sigue viendo con su renovación", () => {
    const due = { id: 1, status: "upcoming", expiresAt: Date.UTC(2027, 11, 4, 12), deadline: Date.UTC(2027, 11, 1, 22, 59, 59), amount: { totalCents: 2299 }, paymentUrl: null, canPay: true, contactSupport: false, late: false };
    m.orders = { enabled: false, simulated: false, orders: [{ id: 5, domain: "miempresa.es", status: "registered", simulated: false, holder: "Ana", holderEmail: "ana@example.test", amount: { totalCents: 2299 }, renewal: { totalCents: 2299 }, paymentUrl: null, createdAt: 1, registeredAt: 2, expiresAt: due.expiresAt, due }] };
    expect(html(React.createElement(DomainOrdersCard))).toContain("Pagar renovación 22,99 €");
  });

  it("registro fallido después de pagar: el cliente ve que no se registró y que se le devolverá", () => {
    m.orders = { enabled: true, simulated: true, orders: [{ id: 2, domain: "rechazo-prueba.es", status: "refund_required", simulated: true, holder: "Ana Prueba", holderEmail: "ana@example.test", amount: { totalCents: 2299 }, renewal: { totalCents: 2299 }, paymentUrl: null, createdAt: 1, registeredAt: null }] };
    const out = html(React.createElement(DomainOrdersCard));
    for (const text of ["No registrado: devolución pendiente", "No se ha podido registrar. Te devolveremos el importe."]) expect(out, text).toContain(text);
    expect(out).not.toContain("a mi web");
  });

  it("pedido registrado: titular, estado y opción de conectar (desactivada si es simulado)", () => {
    const order = { id: 1, domain: "miempresa.es", status: "registered", simulated: false, holder: "Hotel Ensayo SL", holderEmail: "ana@example.test", amount: { totalCents: 2299 }, renewal: { totalCents: 2299 }, paymentUrl: null, createdAt: 1, registeredAt: 2, expiresAt: Date.UTC(2027, 11, 4, 12), due: null };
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
