import { describe, expect, it } from "vitest";
import { CONNECT_ASSISTED } from "../shared/connectAssisted";
import { PILOT_MODULES } from "../shared/connectPilot";
import { PANEL_TEXT_DE } from "../shared/i18n/panelTextDe";

describe("Fichas: ninguna afirmación de llamadas por encima de la realidad (22/12)", () => {
  it("las fichas asistidas no prometen llamadas atendidas ni recepcionista telefónica como disponibles", () => {
    const all = JSON.stringify(CONNECT_ASSISTED);
    expect(all).not.toContain("Llamadas atendidas por tu asistente de IA");
    expect(all).not.toContain("Estadísticas y revisión de llamadas");
    expect(all).not.toContain("Recepcionista por teléfono (cuenta propia de Vapi)");
    expect(all).toContain("Recepcionista por teléfono con tu cuenta de Vapi (en preparación)");
  });
  it("Centralita no promete historial de llamadas y su vista previa se declara simulada", () => {
    const [pbx] = PILOT_MODULES;
    expect(pbx.lead).not.toMatch(/historial/i);
    expect(pbx.can.join(" ")).toMatch(/simulada/);
  });
  it("los textos nuevos tienen traducción al alemán", () => {
    for (const k of ["Asistente de voz con IA en tu cuenta de Vapi, cuando está conectada", "Revisión de las llamadas registradas", "Quién contesta cuando llaman a tu empresa. En piloto."]) expect(PANEL_TEXT_DE[k], k).toBeTruthy();
  });
});
