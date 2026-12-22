/**
 * Si falla la consulta de la que depende el contenido principal de Configuración, la pantalla muestra
 * PanelError con reintento (no un spinner infinito ni un estado engañoso). Contrato sobre los fuentes.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = path.resolve(__dirname, "..");
const read = (rel: string) => fs.readFileSync(path.join(root, rel), "utf8").replace(/\r\n/g, "\n");
const dir = "client/src/pages/admin/settings/";

describe("Configuración: error de consulta con PanelError y reintento", () => {
  it("CompanyData: error de settingsQ antes del spinner", () => {
    const s = read(dir + "CompanyData.tsx");
    expect(s).toContain('import { PanelError } from "@/components/admin/PanelStates"');
    expect(s).toMatch(/if \(settingsQ\.isError\) \{\s*return <PanelError error=\{settingsQ\.error\} onRetry=\{\(\) => settingsQ\.refetch\(\)\}/);
    expect(s.indexOf("settingsQ.isError")).toBeLessThan(s.indexOf("if (!v || !extra)"));
  });
  it("ConfigStatus: error de las consultas antes de los `?? []`", () => {
    const s = read(dir + "ConfigStatus.tsx");
    expect(s).toContain('import { PanelError } from "@/components/admin/PanelStates"');
    expect(s).toMatch(/<PanelError error=\{failed\.error\} onRetry=\{\(\) => failed\.refetch\(\)\}/);
    expect(s).toContain("settingsQ.isError");
    expect(s.indexOf("settingsQ.isError")).toBeLessThan(s.indexOf("settingsQ.data ?? []"));
  });
  it("AdvancedSettings: error de flags y de ajustes", () => {
    const s = read(dir + "AdvancedSettings.tsx");
    expect(s).toContain('import { PanelError } from "@/components/admin/PanelStates"');
    expect(s).toMatch(/flagsQ\.isError && <PanelError error=\{flagsQ\.error\} onRetry=\{\(\) => flagsQ\.refetch\(\)\}/);
    expect(s).toMatch(/settingsQ\.isError && <PanelError error=\{settingsQ\.error\} onRetry=\{\(\) => settingsQ\.refetch\(\)\}/);
  });
  it("ConfigPanel: la auditoría muestra error en vez de «vacía»", () => {
    const s = read(dir + "ConfigPanel.tsx");
    expect(s).toContain('import { PanelError } from "@/components/admin/PanelStates"');
    expect(s).toMatch(/logsQ\.isError \? \(\s*<PanelError error=\{logsQ\.error\} onRetry=\{\(\) => logsQ\.refetch\(\)\}/);
    expect(s.indexOf("logsQ.isError")).toBeLessThan(s.indexOf("!logsQ.data?.length"));
  });
});
