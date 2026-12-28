/**
 * Elephant Studio: biblioteca de efectos. Saneado al guardar, compatibilidad con la animación de siempre, ajustes por
 * dispositivo, secuencias, progreso del scroll y copia de referencias entre bloques.
 */
import { describe, it, expect } from "vitest";
import { createBlock, duplicateBlock, duplicateBlocks, type PageBlock } from "../shared/pageBlocks";
import { asGroup, copyBlocks } from "../shared/studio/groups";
import {
  FX_PRESETS, FX_PRESET_DEFS, FX_TRIGGERS, createEffect, effectAnchors, framesFor, hasEffects, missingTargets, normalizeEffects,
  optionsFor, presetsFor, scrollProgress, sequenceStarts, type BlockEffect,
} from "../shared/studio/effects";
import { normalizeBlocks } from "./_core/pageBlocks";

const withEffects = (b: PageBlock, effects: BlockEffect[]): PageBlock => ({ ...b, effects }) as PageBlock;

describe("catálogo", () => {
  it("cada disparador tiene efectos y cada efecto de partida es válido tal cual", () => {
    for (const t of FX_TRIGGERS) expect(presetsFor(t).length, t).toBeGreaterThan(0);
    for (const p of FX_PRESETS) {
      const e = createEffect(FX_PRESET_DEFS[p].triggers[0], p);
      expect(normalizeEffects([e]), p).toEqual([e]);
    }
  });

  it("los movimientos tienen fotogramas; los que no lo son (panel, tarjeta, puntero, desfile) no", () => {
    const special = ["flip", "toggle", "follow", "followInverse", "tilt3d", "marquee"];
    for (const p of FX_PRESETS) {
      const frames = framesFor(p, createEffect(FX_PRESET_DEFS[p].triggers[0], p).options);
      if (special.includes(p)) expect(frames, p).toEqual([]);
      else expect(frames.length, p).toBeGreaterThanOrEqual(2);
    }
  });
});

describe("saneado al guardar", () => {
  it("descarta lo que no está en las listas y acota los números", () => {
    const out = normalizeEffects([
      { id: "a", trigger: "enter", preset: "slide", target: { blockId: "<script>", part: "nada" }, options: { duration: 999999, delay: -4, easing: "x", direction: "left", color: "url(x)" }, devices: { mobile: { off: true, duration: "200", easing: "mal" } } },
      { trigger: "enter", preset: "inventado" },
      { trigger: "hover", preset: "slide" },
      "basura",
    ])!;
    expect(out).toHaveLength(1);
    expect(out[0].target).toEqual({ blockId: "", part: "self" });
    expect(out[0].options).toMatchObject({ duration: 60000, delay: 0, easing: "ease-out", direction: "left", color: "#0f766e" });
    expect(out[0].devices).toEqual({ mobile: { off: true, duration: 200 } });
    expect(normalizeEffects([])).toBeUndefined();
    expect(normalizeEffects("x")).toBeUndefined();
  });

  it("los identificadores repetidos se separan y la página guarda los efectos sin tocar la animación de siempre", () => {
    const e = createEffect("load", "fade");
    const b = { ...createBlock("hero"), style: { animation: "zoom" }, effects: [e, { ...e }] };
    const [saved] = normalizeBlocks([b]);
    expect(saved.style?.animation).toBe("zoom");
    expect(saved.effects).toHaveLength(2);
    expect(saved.effects![0].id).not.toBe(saved.effects![1].id);
  });

  it("una página sin efectos queda exactamente como antes", () => {
    const [saved] = normalizeBlocks([createBlock("text")]);
    expect("effects" in saved).toBe(false);
    expect(hasEffects([saved])).toBe(false);
  });
});

describe("dispositivos", () => {
  const e: BlockEffect = { ...createEffect("enter", "fadeSlide"), devices: { tablet: { distance: 20 }, mobile: { duration: 300 } } };
  it("el móvil hereda de la tableta y esta del escritorio", () => {
    expect(optionsFor(e, "desktop")).toMatchObject({ distance: 40, duration: 700 });
    expect(optionsFor(e, "tablet")).toMatchObject({ distance: 20, duration: 700 });
    expect(optionsFor(e, "mobile")).toMatchObject({ distance: 20, duration: 300 });
  });
  it("se puede apagar en un dispositivo y volver a encender en el menor", () => {
    const off: BlockEffect = { ...e, devices: { tablet: { off: true } } };
    expect(optionsFor(off, "tablet")).toBeNull();
    expect(optionsFor(off, "mobile")).toBeNull();
    expect(optionsFor({ ...off, devices: { tablet: { off: true }, mobile: { off: false } } }, "mobile")).not.toBeNull();
  });
});

describe("secuencias y scroll", () => {
  const step = (order: "with" | "after", duration: number, delay = 0, stagger = 0, count = 1) => ({ order, duration, delay, stagger, count });
  it("con el anterior, después, retraso propio y escalonado", () => {
    expect(sequenceStarts([step("with", 500), step("with", 500, 200)])).toEqual([0, 200]);
    expect(sequenceStarts([step("with", 500), step("after", 300), step("with", 900), step("after", 100)])).toEqual([0, 500, 500, 1400]);
    expect(sequenceStarts([step("with", 400, 0, 100, 3), step("after", 100)])).toEqual([0, 600]);
  });
  it("el progreso va de 0 a 1 dentro del tramo elegido", () => {
    expect(scrollProgress(800, 200, 800, 0, 100)).toBe(0);
    expect(scrollProgress(300, 200, 800, 0, 100)).toBeCloseTo(0.5);
    expect(scrollProgress(-200, 200, 800, 0, 100)).toBe(1);
    expect(scrollProgress(300, 200, 800, 50, 100)).toBe(0);
    expect(() => scrollProgress(0, 0, 0, 50, 10)).not.toThrow();
  });
});

describe("referencias entre bloques", () => {
  const pair = () => {
    const panel = createBlock("text");
    const trigger = createBlock("button");
    const reveal = { ...createEffect("click", "toggle"), target: { blockId: panel.id, part: "self" as const } };
    return [withEffects(trigger, [reveal]), panel];
  };

  it("se marcan el que dispara y el objetivo; una entrada espera al motor", () => {
    const [trigger, panel] = pair();
    const entry = withEffects(createBlock("hero"), [createEffect("load", "slide")]);
    const { marked, waiting } = effectAnchors([trigger, panel, entry]);
    expect([...marked].sort()).toEqual([trigger.id, panel.id, entry.id].sort());
    expect([...waiting]).toEqual([entry.id]);
  });

  it("al copiar los dos (página o diseño guardado) la copia apunta a la copia", () => {
    for (const copy of [duplicateBlocks, (list: PageBlock[]) => copyBlocks(list, list)]) {
      const original = pair();
      const [t, p] = copy(original);
      expect(t.effects![0].target.blockId).toBe(p.id);
      expect(p.id).not.toBe(original[1].id);
      expect(original[0].effects![0].target.blockId).toBe(original[1].id);
    }
  });

  it("dentro de una sección también; al copiar uno solo, sigue apuntando al de la página", () => {
    const [trigger, panel] = pair();
    const section = createBlock("section");
    section.data.columns = [{ blocks: [trigger] }, { blocks: [panel] }];
    const copy = duplicateBlock(section) as typeof section;
    expect(copy.data.columns[0].blocks[0].effects![0].target.blockId).toBe(copy.data.columns[1].blocks[0].id);
    expect(duplicateBlock(trigger).effects![0].target.blockId).toBe(panel.id);
  });

  it("si el objetivo se elimina, se avisa en el editor", () => {
    const [trigger, panel] = pair();
    expect(missingTargets([trigger, panel])).toEqual([]);
    expect(missingTargets([trigger])).toEqual([{ blockId: trigger.id, effectId: trigger.effects![0].id }]);
  });
});

describe("publicación", () => {
  it("la fila publicada conserva los efectos (ida y vuelta)", async () => {
    const { blockToRowData, rowToBlock } = await import("./pageBuilderDb");
    const b = withEffects(createBlock("hero"), [createEffect("load", "slide")]);
    const [back] = normalizeBlocks([rowToBlock({ ...blockToRowData(b), type: b.type })]);
    expect(back.effects).toEqual(b.effects);
    expect("_effects" in back.data).toBe(false);
  });

  it("la fila publicada conserva capas, separador, espacios exactos y nombre (ES-009/014/010/029)", async () => {
    const { blockToRowData, rowToBlock } = await import("./pageBuilderDb");
    const [src] = normalizeBlocks([{
      id: "x1", type: "heading", data: { title: "T", level: "h2" }, label: "Mi título",
      layers: [{ kind: "gradient", color: "#2563eb", color2: "#7c3aed", angle: 135, opacity: 100, blend: "normal" }],
      divider: { bottom: { shape: "wave", color: "#ffffff", height: 90 } },
      space: { desktop: { pt: { v: 72, u: "px" } } },
    }]);
    expect(src.layers?.length).toBe(1);
    expect(src.divider?.bottom).toBeTruthy();
    expect(src.space?.desktop).toBeTruthy();
    const [back] = normalizeBlocks([rowToBlock({ ...blockToRowData(src), type: src.type })]);
    expect(back.layers).toEqual(src.layers);
    expect(back.divider).toEqual(src.divider);
    expect(back.space).toEqual(src.space);
    expect(back.label).toBe("Mi título");
    expect(Object.keys(back.data).some((k) => k.startsWith("_"))).toBe(false);
  });
});

describe("conjuntos como objetivo", () => {
  it("se marcan sus bloques, se avisa si desaparece y el diseño guardado apunta al conjunto nuevo", () => {
    const g = { id: "grupo1", name: "Pasos" };
    const a = { ...createBlock("text"), group: g } as PageBlock;
    const effect = { ...createEffect("enter", "fade"), target: { blockId: "", part: "self" as const, groupId: g.id } };
    const b = withEffects({ ...createBlock("text"), group: g } as PageBlock, [effect]);
    expect([...effectAnchors([a, b]).waiting].sort()).toEqual([a.id, b.id].sort());
    expect(normalizeBlocks([a, b])[1].effects![0].target.groupId).toBe(g.id);
    const copies = asGroup(copyBlocks([a, b], [a, b]), g.name);
    expect(copies[1].effects![0].target.groupId).toBe(copies[0].group!.id);
    expect(copies[0].group!.id).not.toBe(g.id);
    expect(missingTargets([withEffects(createBlock("text"), [effect])])).toHaveLength(1);
  });
});
