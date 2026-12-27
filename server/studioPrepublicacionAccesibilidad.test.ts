import { describe, expect, it } from "vitest";
import { prePublishIssues, VAGUE_LINK } from "../shared/studio/prePublish";

const heading = (id: string, level: string) => ({ id, type: "heading", data: { eyebrow: "", title: "Hola mundo", subtitle: "", level, align: "left" } }) as any;
const msgs = (blocks: any[]) => prePublishIssues(blocks).map((i) => i.message);

describe("ES-032/034 prepublicación: estructura, contraste y enlaces", () => {
  it("avisa de más de un H1 y de saltos de nivel, sin bloquear", () => {
    const out = prePublishIssues([heading("a", "h1"), heading("b", "h1"), heading("c", "h3")]);
    expect(out.some((i) => i.blockId === "b" && /más de un título principal/.test(i.message))).toBe(true);
    expect(out.some((i) => i.blockId === "c" && /salta de H1 a H3/.test(i.message) || i.params?.from === 1)).toBe(true);
    expect(out.filter((i) => /título/.test(i.message)).every((i) => !i.blocking)).toBe(true);
  });
  it("una jerarquía correcta no genera avisos", () => {
    expect(msgs([heading("a", "h1"), heading("b", "h2"), heading("c", "h3"), heading("d", "h2")]).filter((m) => /título|salta/.test(m))).toEqual([]);
  });
  it("avisa de poco contraste entre texto y fondo elegidos", () => {
    const blk = { ...heading("a", "h2"), style: { textColor: "#777777", bgColor: "#888888" } };
    expect(prePublishIssues([blk]).some((i) => /poco contraste/.test(i.message))).toBe(true);
    const ok = { ...heading("a", "h2"), style: { textColor: "#000000", bgColor: "#ffffff" } };
    expect(msgs([ok]).some((m) => /poco contraste/.test(m))).toBe(false);
  });
  it("avisa de enlaces vagos y de anclas inexistentes, pero no de las que existen", () => {
    const btn = (id: string, label: string, url: string, anchor?: string) => ({ id, type: "button", data: { label, buttonLabel: label, buttonUrl: url, url }, style: anchor ? { anchor } : undefined }) as any;
    expect(VAGUE_LINK.test("Leer más")).toBe(true);
    expect(VAGUE_LINK.test("Ver los precios")).toBe(false);
    const out = msgs([btn("a", "Leer más", "https://x.es/"), btn("b", "Ir", "#precios")]);
    expect(out.some((m) => /no dice a dónde lleva/.test(m))).toBe(true);
    expect(out.some((m) => /ninguna sección de esta página tiene esa ancla/.test(m))).toBe(true);
    const withAnchor = msgs([btn("a", "Ir", "#precios"), { ...heading("h", "h2"), style: { anchor: "precios" } }]);
    expect(withAnchor.some((m) => /esa ancla/.test(m))).toBe(false);
  });
});
