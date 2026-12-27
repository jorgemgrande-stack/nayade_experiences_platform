/**
 * Las acciones destructivas de telefonía piden confirmación con el diálogo de la aplicación y solo ejecutan la mutación
 * si la respuesta es afirmativa (cancelar, cerrar o Esc resuelven `false`; sin anfitrión, confirmación nativa).
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");

describe("confirmaciones de telefonía", () => {
  const casos: Array<[string, string, string]> = [
    ["client/src/pages/admin/telefonia/PbxAuthorizationCard.tsx", "telefoniaAuth.revokeConfirm", "revoke.mutate()"],
    ["client/src/pages/admin/telefonia/SipCredentialsCard.tsx", "telefoniaSip.removeConfirm", "clear.mutate()"],
  ];
  for (const [file, key, mutate] of casos) {
    it(`${file.split("/").pop()}: la mutación solo corre tras confirmAction afirmativo`, () => {
      const src = read(file);
      expect(src).not.toMatch(/window\.confirm|(?<![\w.])confirm\(/);
      expect(src).toContain('from "@/components/admin/ConfirmHost"');
      const re = new RegExp(
        `if \\(await confirmAction\\(\\{ description: t\\("${key.replace(".", "\\.")}"\\), destructive: true \\}\\)\\) ${mutate.replace(/[().]/g, "\\$&")}`,
      );
      expect(src).toMatch(re);
    });
  }

  it("confirmAction resuelve false sin anfitrión ni confirmación nativa (nunca ejecuta sin confirmar)", () => {
    const src = read("client/src/components/admin/ConfirmHost.tsx");
    expect(src).toContain(": false); return; }");
    expect(src).toContain("if (!o) close(false)");
  });
});
