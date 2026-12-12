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
    expect(parts).toMatch(/item\.key === WHATSAPP_AI_KEY && \(\s*<p role="note" data-testid="whatsapp-meta-limit"/);
    expect(parts).toContain('const WHATSAPP_AI_KEY = "connect-whatsapp-ai"');
  });
  it("la pestaña de conexión explica cuando el alta de Meta no está disponible, sin ocultarse ni mostrarse en error", () => {
    expect(meta).toContain("q.isLoading || q.isError");
    expect(meta).toContain('data-testid="meta-signup-unavailable"');
    expect(meta.indexOf("meta-signup-unavailable")).toBeGreaterThan(meta.indexOf("q.isLoading || q.isError"));
  });
});
