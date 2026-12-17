import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

// ST-08 (WCAG 1.4.4 / 1.4.10): la web pública no debe impedir ampliar con el gesto de pellizco.
describe("viewport: el visitante puede ampliar (ST-08)", () => {
  const html = readFileSync("client/index.html", "utf8");
  const content = html.match(/<meta\s+name="viewport"\s+content="([^"]*)"/)?.[1] ?? "";
  it("conserva el ancho del dispositivo y la escala inicial", () => {
    expect(content).toContain("width=device-width");
    expect(content).toContain("initial-scale=1.0");
  });
  it("no limita la ampliación (sin maximum-scale ni user-scalable=no)", () => {
    expect(content).not.toMatch(/maximum-scale/);
    expect(content).not.toMatch(/user-scalable\s*=\s*(no|0)/);
  });
});
