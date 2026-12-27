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

// Ninguna otra plantilla HTML del servidor ni del cliente puede volver a bloquear la ampliación (el HTML de la web sale de client/index.html)
describe("viewport: ningún otro origen bloquea la ampliación", () => {
  const { readdirSync, statSync } = require("node:fs") as typeof import("node:fs");
  const files = (dir: string): string[] => readdirSync(dir).flatMap((n: string) => {
    const p = `${dir}/${n}`;
    return statSync(p).isDirectory() ? (n === "node_modules" ? [] : files(p)) : /\.(ts|tsx|html)$/.test(n) && !/\.test\./.test(n) ? [p] : [];
  });
  it("ni server/ ni shared/ ni client/src contienen maximum-scale ni user-scalable=no", () => {
    const bad = [...files("server"), ...files("shared"), ...files("client/src"), "client/index.html"].filter((f) => /maximum-scale|user-scalable\s*=\s*(no|0)/i.test(readFileSync(f, "utf8")));
    expect(bad).toEqual([]);
  });
});
