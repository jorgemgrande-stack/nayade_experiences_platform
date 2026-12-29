import { describe, expect, it } from "vitest";
import { normalizeBlocks } from "./_core/pageBlocks";
import { blockToRowData, rowToBlock } from "./pageBuilderDb";
import { applyAction, effectiveBlock, interactionProblems, isHidden, stateTriggered, actionSchedule } from "../shared/studio/interactions";
import type { PageBlock } from "../shared/pageBlocks";

const text = (id: string, extra: object = {}, data: object = {}) => ({ id, type: "text", data: { title: "A", html: "<p>x</p>", align: "left", ...data }, ...extra });

const siete = () => {
  const icons = Array.from({ length: 7 }, (_, i) => text(`ic${i}`, {
    interact: {
      on: [{ id: "c", on: "click", do: [{ kind: "setState", key: "sel", value: String(i) }] }],
      react: [{ key: "sel", is: String(i), style: { bgColor: "#ff0000", background: "color" } }],
    },
  }));
  const card = text("card", { interact: { react: Array.from({ length: 7 }, (_, i) => ({ key: "sel", is: String(i), data: { title: `Titular ${i}`, html: `<p>Descripción ${i}</p>` } })) } });
  return normalizeBlocks([...icons, card]);
};

describe("ES-038 modelo de interacciones", () => {
  it("conserva reglas y reacciones válidas y descarta lo inválido", () => {
    const bs = normalizeBlocks([text("a", { interact: { on: [{ on: "click", do: [{ kind: "setState", key: "ok", value: "1" }, { kind: "setState", key: "mal clave!", value: "1" }, { kind: "evil" }] }, { on: "nada", do: [{ kind: "show", target: "x" }] }, { on: "click", do: [] }] } })]);
    expect(bs[0].interact?.on).toHaveLength(1);
    expect(bs[0].interact?.on?.[0].do).toEqual([{ kind: "setState", key: "ok", value: "1" }]);
  });
  it("una reacción no puede introducir contenido inseguro ni claves que el bloque no admite", () => {
    const [b] = normalizeBlocks([text("a", { interact: { react: [{ key: "s", is: "1", style: { bgColor: "red;}x{", background: "color" } }, { key: "s", is: "2", style: { bgColor: "#00ff00", background: "color" } }] } })]);
    const react = b.interact?.react ?? [];
    expect(react.some((r) => JSON.stringify(r).includes("red;"))).toBe(false);
    expect(react.find((r) => r.is === "2")?.style?.bgColor).toBe("#00ff00");
  });
  it("sobrevive a la publicación (fila) y vuelve igual", () => {
    const bs = siete();
    const back = rowToBlock(blockToRowData(bs[0])) as PageBlock;
    expect(back.interact).toEqual(bs[0].interact);
  });
  it("acotado: reglas, acciones y reacciones máximas", () => {
    const many = Array.from({ length: 30 }, () => ({ on: "click", do: [{ kind: "show", target: "a" }] }));
    expect(normalizeBlocks([text("a", { interact: { on: many } })])[0].interact?.on).toHaveLength(12);
  });
  it("sin interact, el bloque no cambia", () => {
    expect("interact" in normalizeBlocks([text("a")])[0]).toBe(false);
  });
});

describe("ES-038 estado y reacciones (prueba de aceptación: 7 iconos + 1 tarjeta)", () => {
  it("al pulsar cada icono cambian titular, descripción y se destaca el icono; el anterior se desactiva", () => {
    const bs = siete();
    const [card] = bs.slice(7);
    let state = {};
    for (let i = 0; i < 7; i++) {
      const rule = bs[i].interact!.on![0];
      state = applyAction(state, rule.do[0]);
      const eff = effectiveBlock(card, state) as PageBlock & { data: { title: string; html: string } };
      expect(eff.data.title).toBe(`Titular ${i}`);
      expect(eff.data.html).toBe(`<p>Descripción ${i}</p>`);
      bs.slice(0, 7).forEach((ic, j) => expect(effectiveBlock(ic, state).style?.bgColor === "#ff0000").toBe(j === i));
    }
  });
  it("mostrar, ocultar, alternar, reiniciar y pestañas", () => {
    const hid = normalizeBlocks([text("p", { interact: { startHidden: true } })])[0];
    let s = {};
    expect(isHidden(hid, s)).toBe(true);
    s = applyAction(s, { kind: "show", target: "p" });
    expect(isHidden(hid, s)).toBe(false);
    s = applyAction(s, { kind: "toggle", target: "p" }, new Map([["p", hid]]));
    expect(isHidden(hid, s)).toBe(true);
    s = applyAction(s, { kind: "selectTab", target: "t", index: 2 });
    expect(s["tab:t"]).toBe("2");
    expect(applyAction(s, { kind: "reset" })).toEqual({});
    expect(applyAction({ a: "1" }, { kind: "toggleState", key: "a", value: "1", value2: "0" })).toEqual({ a: "0" });
  });
  it("las reglas de estado se disparan solo al entrar en el valor, y las secuencias suman retrasos", () => {
    const rule = { id: "r", on: "state" as const, key: "k", is: "2", do: [] };
    expect(stateTriggered({ k: "1" }, { k: "2" }, rule)).toBe(true);
    expect(stateTriggered({ k: "2" }, { k: "2" }, rule)).toBe(false);
    const seq = actionSchedule({ id: "r", on: "click", mode: "sequence", do: [{ kind: "show", target: "a", delay: 100 }, { kind: "hide", target: "b", delay: 200 }] });
    expect(seq.map((x) => x.at)).toEqual([100, 300]);
  });
});

describe("ES-038 validación", () => {
  it("detecta destinos rotos, ventanas inexistentes y pestañas mal apuntadas", () => {
    const bs = normalizeBlocks([text("a", { interact: { on: [{ id: "r", on: "click", do: [{ kind: "show", target: "fantasma" }, { kind: "openModal", slug: "no-existe" }, { kind: "selectTab", target: "a", index: 1 }] }] } })]);
    const codes = interactionProblems(bs).map((p) => p.code).sort();
    expect(codes).toEqual(["modal-missing", "tab-target", "target-missing"]);
  });
  it("detecta ciclos entre reglas de cambio de estado", () => {
    const bs = normalizeBlocks([
      text("a", { interact: { on: [{ id: "r1", on: "state", key: "x", is: "1", do: [{ kind: "setState", key: "y", value: "1" }] }] } }),
      text("b", { interact: { on: [{ id: "r2", on: "state", key: "y", is: "1", do: [{ kind: "setState", key: "x", value: "1" }] }] } }),
    ]);
    expect(interactionProblems(bs).filter((p) => p.code === "cycle")).toHaveLength(2);
  });
  it("la configuración correcta de siete iconos y una tarjeta no da problemas graves", () => {
    expect(interactionProblems(siete()).filter((p) => p.severity === "error")).toEqual([]);
  });
});

describe("registro de propiedades de bloque (blockExt)", () => {
  it("la fila publicada no mezcla las propiedades del registro con los datos", () => {
    const bs = siete();
    const row = blockToRowData(bs[0]);
    expect(row._interact).toBeTruthy();
    const back = rowToBlock(row) as PageBlock;
    expect(Object.keys(back.data as object).some((k) => k.startsWith("_"))).toBe(false);
  });
});
