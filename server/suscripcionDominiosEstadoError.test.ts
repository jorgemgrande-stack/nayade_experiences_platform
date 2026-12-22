/**
 * Contrato de presentación: si fallan el plan/contrato, el desistimiento o los servicios de dominio, la pantalla
 * muestra PanelError con reintento y no desaparece en silencio (indistinguible de "sin contrato" / "no aplica").
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = path.resolve(__dirname, "..");
const read = (rel: string) => fs.readFileSync(path.join(root, rel), "utf8").replace(/\r\n/g, "\n");
const IMPORT = 'import { PanelError } from "@/components/admin/PanelStates"';

describe("Suscripción y dominios: estado de error", () => {
  it("PlanContractSection muestra PanelError con reintento antes del return null", () => {
    const src = read("client/src/pages/admin/subscription/PlanContractSection.tsx");
    expect(src).toContain(IMPORT);
    expect(src).toMatch(/plan\.isError && !p\) return <PanelError error=\{plan\.error\} onRetry=\{\(\) => \{ void plan\.refetch\(\); \}\} \/>;\n  if \(!p\) return null;/);
  });

  it("WithdrawalSection muestra PanelError con reintento y no toca la mutación", () => {
    const src = read("client/src/pages/admin/subscription/WithdrawalSection.tsx");
    expect(src).toContain(IMPORT);
    expect(src).toMatch(/q\.isError && !s\) return <PanelError error=\{q\.error\} onRetry=\{\(\) => \{ void q\.refetch\(\); \}\} \/>;/);
    expect(src).toContain('s.assessment.applicability !== "applicable"');
    expect(src).toContain("disabled={withdraw.isPending}");
  });

  it("DomainServices muestra PanelError con reintento si falla domains.services", () => {
    const src = read("client/src/pages/admin/settings/DomainServices.tsx");
    expect(src).toContain(IMPORT);
    expect(src).toMatch(/services\.isError && !services\.data\) return <PanelError error=\{services\.error\} onRetry=\{\(\) => \{ void services\.refetch\(\); \}\} \/>;/);
  });
});
