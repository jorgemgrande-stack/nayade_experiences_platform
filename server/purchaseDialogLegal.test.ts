/**
 * Compra de módulos desde el panel (12/12/2026): el diálogo enlaza las condiciones de contratación y la política de
 * privacidad antes de confirmar, y en Elephant WhatsApp AI avisa de que «Conectar con Meta» depende de la aprobación de
 * Meta. Sin entorno DOM: se comprueba el código fuente de los dos componentes.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const parts = readFileSync("client/src/components/connect/ConnectParts.tsx", "utf8");
const meta = readFileSync("client/src/components/WhatsAppMetaConnect.tsx", "utf8");

describe("diálogo de compra de módulos", () => {
  it("enlaza condiciones y privacidad, y el texto aparece antes del botón de confirmar", () => {
    expect(parts).toContain('terms: "https://www.bigelephant.es/legal/condiciones"');
    expect(parts).toContain('privacy: "https://www.bigelephant.es/legal/privacidad"');
    expect(parts.indexOf('data-testid="purchase-legal"')).toBeGreaterThan(0);
    expect(parts.indexOf('data-testid="purchase-legal"')).toBeLessThan(parts.indexOf("Confirmar y contratar"));
  });
  it("avisa de la limitación de Meta solo en WhatsApp AI", () => {
    expect(parts).toContain("item.key === WHATSAPP_AI_KEY && <WhatsAppMetaLimit />");
    expect(parts).toContain('data-testid="whatsapp-meta-limit"');
    const detail = readFileSync("client/src/pages/admin/connect/ConnectDetailPage.tsx", "utf8");
    expect(detail).toContain('item.key === "connect-whatsapp-ai" && !active && <WhatsAppMetaLimit />');
    expect(parts).toContain('const WHATSAPP_AI_KEY = "connect-whatsapp-ai"');
  });
  it("la pestaña de conexión explica cuando el alta de Meta no está disponible, sin ocultarse ni mostrarse en error", () => {
    expect(meta).toContain("q.isLoading || q.isError");
    expect(meta).toContain('data-testid="meta-signup-unavailable"');
    expect(meta.indexOf("meta-signup-unavailable")).toBeGreaterThan(meta.indexOf("q.isLoading || q.isError"));
  });
});

describe("compra de módulos para Enterprise (12/12/2026)", () => {
  it("la regla de módulos incluye Enterprise y la del plan no", async () => {
    const { MODULE_PURCHASE_PLANS, SELF_SERVICE_PLANS } = await import("./stripe/catalog");
    expect([...MODULE_PURCHASE_PLANS]).toEqual(["essential", "business", "enterprise"]);
    expect([...SELF_SERVICE_PLANS]).toEqual(["essential", "business"]);
  });
  it("el servidor y el panel usan la misma regla", () => {
    const purchases = readFileSync("server/stripe/purchases.ts", "utf8");
    const router = readFileSync("server/routers/connectRouter.ts", "utf8");
    expect(purchases).toContain("MODULE_PURCHASE_PLANS as readonly string[]).includes(current.request.plan)");
    expect(router).toContain("MODULE_PURCHASE_PLANS as readonly string[]).includes(currentPlan");
    // El cambio de plan y la conversión de la prueba siguen limitados a Essential y Business
    expect(readFileSync("server/stripe/subscriptionSelfService.ts", "utf8")).toContain("SELF_SERVICE_PLANS as readonly string[]).includes(current.request.plan)");
  });
});
