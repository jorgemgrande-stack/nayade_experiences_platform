/** Elephant Connect: lo que ve la empresa en la ficha del pack, la tarjeta destacada y la venta cruzada de las tres fichas. */
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Router } from "wouter";
import { PackComparison, PackCrossSell, PackFeaturedCard, PackIncluded, PackMySpace, ownedModules, ownsPack } from "../client/src/components/connect/PackSections";

(globalThis as { React?: unknown }).React = React;

const price = (cents: number) => [{ kind: "monthly", amountCents: cents, currency: "EUR", taxIncluded: false }];
const mk = (key: string, name: string, cents: number, state = "available") => ({ key, name, state, prices: price(cents), icon: null, family: "connect", kind: "module", tagline: "", sheet: { howItWorks: [], media: { icon: null }, layout: {} } });
const items = (o: Record<string, string> = {}, pack = 9900) =>
  [mk("connect-voice", "Elephant Voice", 3900, o.voice), mk("connect-reception-ai", "Elephant Reception AI", 4900, o.reception), mk("connect-whatsapp-ai", "Elephant WhatsApp AI", 2900, o.whatsapp), mk("connect-pack-communications", "Elephant Connect", pack, o.pack)] as never[];
const html = (c: unknown) => renderToStaticMarkup(React.createElement(Router, { ssrPath: "/admin/ampliar" }, c as React.ReactElement)).replace(/\u00a0/g, " ");

describe("Elephant Connect en pantalla", () => {
  it("comparativa: importes del catálogo, ahorro mensual y anual", () => {
    const h = html(React.createElement(PackComparison, { items: items() }));
    expect(h).toContain("117 €");
    expect(h).toContain("99 €");
    expect(h).toContain("18 €");
    expect(h).toContain("216 €");
    // si el catálogo cambia, cambia lo que se ve
    const h2 = html(React.createElement(PackComparison, { items: items({}, 8900) }));
    expect(h2).toContain("89 €");
    expect(h2).toContain("28 €");
  });
  it("sin ahorro no se anuncia ahorro", () => {
    const h = html(React.createElement(PackComparison, { items: items({}, 11700) }));
    expect(h).not.toContain('data-testid="pack-saving"');
    expect(h).not.toContain("216");
  });
  it("tarjeta destacada: pack completo, precio, suma por separado, ahorro anual y botón a la ficha", () => {
    const h = html(React.createElement(PackFeaturedCard, { items: items() }));
    expect(h).toContain("Pack completo");
    expect(h).toContain("Mejor precio conjunto");
    expect(h).toContain("99 €");
    expect(h).toContain("117 €");
    expect(h).toContain("216 €");
    expect(h).toContain("Descubrir Elephant Connect");
    expect(h).toContain('href="/admin/ampliar/connect-pack-communications"');
    expect(html(React.createElement(PackFeaturedCard, { items: items({}, 11700) }))).not.toContain("Mejor precio conjunto");
  });
  it("incluidos: tres tarjetas con «Incluido» y enlace a su ficha", () => {
    const h = html(React.createElement(PackIncluded, { items: items() }));
    expect((h.match(/Incluido/g) ?? []).length).toBe(3);
    for (const k of ["connect-voice", "connect-reception-ai", "connect-whatsapp-ai"]) expect(h).toContain(`href="/admin/ampliar/${k}"`);
  });
  it("venta cruzada: invita a descubrir el pack (solo navega) y no sale si falta el pack en el catálogo", () => {
    const it = items();
    const h = html(React.createElement(PackCrossSell, { item: it[0], items: it }));
    expect(h).toContain("¿Quieres tenerlo todo conectado?");
    expect(h).toContain("Descubrir el pack completo");
    expect(h).toContain('href="/admin/ampliar/connect-pack-communications"');
    expect(html(React.createElement(PackCrossSell, { item: it[0], items: it.slice(0, 3) }))).toBe("");
  });
  it("venta cruzada: con el pack ya tenido, información y accesos en lugar de contratarlo otra vez", () => {
    const it = items({ pack: "active" });
    expect(ownsPack(it)).toBe(true);
    const h = html(React.createElement(PackCrossSell, { item: it[0], items: it }));
    expect(h).toContain('data-testid="pack-owned"');
    expect(h).not.toContain("Descubrir el pack completo");
  });
  it("Mi espacio: el pack con sus tres módulos, «Incluido en Elephant Connect», estado de cada uno y sin recontratar", () => {
    const it = items({ pack: "active", voice: "active", reception: "pending_setup", whatsapp: "active" }).map((x) => ({ ...x, openPath: "/admin/x" })) as never[];
    const h = html(React.createElement(PackMySpace, { items: it }));
    expect(h).toContain("Elephant Connect – Pack integral de comunicaciones");
    expect((h.match(/Incluido en Elephant Connect/g) ?? []).length).toBe(3);
    expect(h).toContain('data-pack-module-status="operative"');
    expect(h).toContain('data-pack-module-status="pending_setup"');
    expect(h).toContain("Configuración parcial");
    expect(h).not.toMatch(/Solicitar|Contratar|Descubrir/);
    // sin el pack no hay panel
    expect(html(React.createElement(PackMySpace, { items: items({ voice: "active" }) }))).toBe("");
  });
  it("venta cruzada: con módulos propios, la comparación estándar identificada y sin cobro inmediato", () => {
    const it = items({ whatsapp: "active" });
    expect(ownedModules(it)).toEqual(["connect-whatsapp-ai"]);
    const h = html(React.createElement(PackCrossSell, { item: it[2], items: it }));
    expect(h).toContain("tarifas estándar");
    expect(h).toContain("117 €");
    expect(h).not.toContain("70 €");
  });
});
