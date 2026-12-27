/**
 * Página de retorno del pago (/reserva/ok): no promete un correo de confirmación que puede no salir (p. ej. en la
 * prueba gratuita, sin correo activado) ni usa textos de un sector concreto en sus botones.
 */
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { siteUiText } from "../shared/siteUiText";

const src = fs.readFileSync(path.resolve(__dirname, "../client/src/pages/ReservaOk.tsx"), "utf8");
// Los textos de la página salen del diccionario de la web (claves coOk* y el botón de seguir comprando)
const es = siteUiText("es");
const dict = Object.entries(es).filter(([k]) => k.startsWith("coOk") || k === "coContinueShopping").map(([, v]) => v).join("\n");

describe("textos de /reserva/ok", () => {
  it("sin promesas de correo de confirmación", () => {
    expect(src).not.toMatch(/recibirás un email/i);
    expect(src).not.toMatch(/disponible en el email/i);
    expect(src).not.toContain("Email de confirmación");
    expect(dict).not.toMatch(/recibirás un email|disponible en el email|Email de confirmación/i);
    // «Te hemos enviado la confirmación» solo se pinta si el servidor dice que hubo correo
    expect(src).toMatch(/\{data\.buyerEmails \? \(\s*<li[^\n]*t\.coOkEmailSent/);
  });

  it("sin «Ver más experiencias» ni condiciones de cancelación inventadas", () => {
    expect(src).not.toContain("Ver más experiencias");
    expect(src).not.toContain("Ver experiencias");
    expect(src).not.toContain("Cancelación gratuita");
    expect(dict).not.toMatch(/Ver más experiencias|Ver experiencias|Cancelación gratuita/);
    expect(src).toContain("{t.coContinueShopping}");
    expect(es.coContinueShopping).toBe("Seguir comprando");
  });

  it("el pago confirmado remite a la referencia de pago", () => {
    expect(src).toContain("{t.coOkRegistered}");
    expect(es.coOkRegistered).toBe("Tu pago se ha registrado correctamente. Guarda la referencia de pago para cualquier consulta.");
  });
});
