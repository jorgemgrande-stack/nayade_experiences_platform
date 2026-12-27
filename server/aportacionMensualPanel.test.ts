/** La pantalla «Aportaciones voluntarias» (puntual y mensual) está traducida al alemán: cada texto de interfaz tiene su entrada. */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { panelText } from "../shared/i18n/panelText";

const SRC = fs.readFileSync(path.resolve(__dirname, "../client/src/pages/admin/shop/Contributions.tsx"), "utf8");

describe("aportaciones voluntarias · textos del panel en alemán", () => {
  const literales = new Set<string>();
  for (const m of SRC.matchAll(/\bp\("([^"]+)"\)/g)) literales.add(m[1]);
  for (const m of SRC.matchAll(/^const (?:SUB_|PAY_)?LABEL[^=]*=\s*\{([^}]*)\}/gm)) for (const v of m[1].matchAll(/:\s*"([^"]+)"/g)) literales.add(v[1]);
  for (const m of SRC.matchAll(/^const PAY_LABEL[^=]*=\s*\{([^}]*)\}/gm)) for (const v of m[1].matchAll(/:\s*"([^"]+)"/g)) literales.add(v[1]);
  it("hay textos que traducir", () => expect(literales.size).toBeGreaterThan(40));
  it("todos tienen traducción distinta del español", () => {
    expect([...literales].filter((es) => panelText(es, "de") === es)).toEqual([]);
  });
});
