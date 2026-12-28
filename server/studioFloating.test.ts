import { describe, expect, it } from "vitest";
import { normalizeBlocks } from "./_core/pageBlocks";

const norm = (data: Record<string, unknown>) => (normalizeBlocks([{ id: "f1", type: "floating", data }]) as Array<{ type: string; data: Record<string, string> }>)[0];

describe("ES-019 elemento flotante", () => {
  it("normaliza y conserva un flotante válido", () => {
    const b = norm({ label: "Reservar", url: "/reservar", icon: "calendar", side: "left", offset: "high", showAfter: "800", hideOnMobile: "yes", shape: "circle", color: "#112233", dismissible: "on" });
    expect(b.type).toBe("floating");
    expect(b.data).toMatchObject({ label: "Reservar", url: "/reservar", icon: "calendar", side: "left", offset: "high", showAfter: "800", hideOnMobile: "yes", shape: "circle", color: "#112233", dismissible: "on" });
  });
  it("descarta valores fuera de catálogo, enlaces peligrosos y colores raros", () => {
    const b = norm({ label: "<b>x</b>".repeat(30), url: "javascript:alert(1)", icon: "nope", side: "top", showAfter: "-5", color: "red;x" });
    expect(b.data.url || "").toBe("");
    expect(b.data.side).toBe("right");
    expect(b.data.showAfter).toBe("300"); // valor de serie
    expect(b.data.icon).toBe("check");
    expect(b.data.color || "").toBe("");
    expect(b.data.label.length).toBeLessThanOrEqual(40);
  });
});
