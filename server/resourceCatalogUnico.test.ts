import { describe, expect, it } from "vitest";
import { PANEL_USAGE_METRICS, panelUsage } from "./commerce/panelUsage";
import { METRIC_CATALOG, TELEPHONY_METRIC_CATALOG } from "./_core/erm/tenantMetrics";
import { metricMeta } from "./internalTenants/resourceCatalog";

describe("catálogo único de denominaciones de recursos", () => {
  it("todo recurso que el panel del cliente enseña está en el catálogo único (nunca un identificador técnico)", () => {
    for (const d of PANEL_USAGE_METRICS) {
      const m = metricMeta(d.metric, "es");
      expect(m.known, d.metric).toBe(true);
      expect(m.label).not.toContain(".");
    }
  });
  it("el panel usa exactamente el nombre del catálogo único, en español", () => {
    const rows = PANEL_USAGE_METRICS.map((d) => ({ metric: d.metric, period: "month", used: 1, limit: 10, ratio: 0.1, state: "ok", enforcement: "soft" }));
    const out = panelUsage({ rows } as never).rows;
    expect(out.length).toBe(PANEL_USAGE_METRICS.length);
    for (const r of out) expect(r.label).toBe(metricMeta(r.metric, "es").label);
  });
  it("las métricas medidas del ERM tienen nombre en el catálogo único (es y de)", () => {
    const sinNombre = [...METRIC_CATALOG, ...TELEPHONY_METRIC_CATALOG].filter((d) => d.kind === "measured" && !metricMeta(d.id, "es").known).map((d) => d.id);
    expect(sinNombre).toEqual([]);
    for (const d of [...METRIC_CATALOG, ...TELEPHONY_METRIC_CATALOG].filter((x) => x.kind === "measured")) expect(metricMeta(d.id, "de").label.length).toBeGreaterThan(0);
  });
  it("la telefonía nombra a Zadarma y no enseña identificadores técnicos en «Mis recursos»", () => {
    expect(metricMeta("ext.zadarma.calls", "es").label).toContain("Zadarma");
    expect(metricMeta("telephony.minutes.out", "de").label).toBe("Ausgehende Minuten");
    expect(metricMeta("telephony.sms.in", "es").known).toBe(true);
  });
});
