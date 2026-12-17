import { describe, it, expect } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { RECONFIRM_SAMPLE, ReconfirmTerms, formatMoney } from "../client/src/components/checkout/ReconfirmTerms";

const render = (over: Partial<React.ComponentProps<typeof ReconfirmTerms>> = {}) =>
  renderToStaticMarkup(React.createElement(ReconfirmTerms, { ...RECONFIRM_SAMPLE, onConfirm: () => {}, onCancel: () => {}, ...over }));
const norm = (s: string) => s.replace(/&nbsp;|\u00a0/g, " ");

describe("D2: pantalla de reconfirmación (datos simulados, sin cobros)", () => {
  it("muestra antes, ahora, diferencia e IVA aparte, y avisa de que no se ha cobrado nada", () => {
    const h = norm(render());
    expect(h).toContain("No se ha cobrado nada");
    expect(h).toContain("29,00 € al mes");
    expect(h).toContain("31,00 € al mes");
    expect(h).toContain("+2,00 €");
    expect(h).toContain("(21 %, aparte)");
    expect(h).toContain("6,51 €");
    expect(h).toContain("importe (sin IVA, céntimos): 2900 → 3100");
  });
  it("si solo cambian las condiciones (mismo importe) lo dice sin enseñar una diferencia inexistente", () => {
    const h = norm(render({ current: { ...RECONFIRM_SAMPLE.current, netCents: 2900 }, changes: ["catálogo: qa-v1 → qa-v2"] }));
    expect(h).toContain("reconfirm-same-amount");
    expect(h).not.toContain("reconfirm-delta");
  });
  it("accesible: diálogo de alerta etiquetado, botones con texto y deshabilitados mientras trabaja", () => {
    const h = render({ busy: true });
    expect(h).toContain('role="alertdialog"');
    expect(h).toContain('aria-labelledby="reconfirm-title"');
    expect((h.match(/disabled=""/g) ?? []).length).toBe(2);
    expect(h).toContain("Confirmar las nuevas condiciones");
  });
  it("una bajada de importe también se enseña con signo", () => {
    expect(norm(render({ current: { ...RECONFIRM_SAMPLE.current, netCents: 2500 } }))).toContain("-4,00 €");
  });
  it("formatea en euros y respeta la moneda", () => {
    expect(norm(formatMoney(279000, "eur"))).toContain("2790,00");
  });
});
