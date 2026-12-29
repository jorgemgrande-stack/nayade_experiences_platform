/**
 * Elephant Studio: lo escrito sobre la página no se pierde en silencio.
 * Antes, un texto editado con doble clic solo pasaba al documento al salir del campo: al recargar o cerrar con el campo
 * aún activo se perdía sin aviso. Ahora se confirma tras una pausa y el editor sabe que hay texto pendiente.
 */
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LIVE_COMMIT_MS, createLiveCommit } from "../client/src/components/admin/studio/liveCommit";
import { isFromCanvas } from "../client/src/components/admin/studio/protocol";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");

describe("confirmación del texto escrito sobre la página", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("tras una pausa se confirma aunque el campo siga activo y se avisa de lo pendiente", () => {
    const commit = vi.fn();
    const pending: boolean[] = [];
    const lc = createLiveCommit(commit, (p) => pending.push(p));
    lc.schedule();
    expect(pending).toEqual([true]);
    vi.advanceTimersByTime(LIVE_COMMIT_MS - 1);
    expect(commit).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(commit).toHaveBeenCalledTimes(1);
    expect(pending).toEqual([true, false]);
  });

  it("seguir tecleando retrasa la confirmación y el aviso solo se da una vez", () => {
    const commit = vi.fn();
    const pending: boolean[] = [];
    const lc = createLiveCommit(commit, (p) => pending.push(p));
    for (let i = 0; i < 5; i++) {
      lc.schedule();
      vi.advanceTimersByTime(LIVE_COMMIT_MS - 50);
    }
    expect(commit).not.toHaveBeenCalled();
    expect(pending).toEqual([true]);
    vi.advanceTimersByTime(60);
    expect(commit).toHaveBeenCalledTimes(1);
  });

  it("al salir del campo se cancela la espera (confirma el propio campo) y se quita el aviso", () => {
    const commit = vi.fn();
    const pending: boolean[] = [];
    const lc = createLiveCommit(commit, (p) => pending.push(p));
    lc.schedule();
    lc.cancel();
    vi.advanceTimersByTime(LIVE_COMMIT_MS * 3);
    expect(commit).not.toHaveBeenCalled();
    expect(pending).toEqual([true, false]);
    lc.cancel();
    expect(pending).toEqual([true, false]);
  });

  it("flush confirma al instante lo pendiente y no hace nada si no hay nada", () => {
    const commit = vi.fn();
    const lc = createLiveCommit(commit, () => {});
    lc.flush();
    expect(commit).not.toHaveBeenCalled();
    lc.schedule();
    lc.flush();
    expect(commit).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(LIVE_COMMIT_MS * 2);
    expect(commit).toHaveBeenCalledTimes(1);
  });
});

describe("el editor conoce el texto pendiente", () => {
  it("el mensaje «typing» del lienzo es válido", () => {
    expect(isFromCanvas({ kind: "typing", pending: true, studio: 1 })).toBe(true);
  });

  const view = read("client/src/components/site/PageBlocksView.tsx");
  it("los textos y los textos con formato del lienzo confirman al teclear y con Esc vuelven a lo de antes", () => {
    expect(view.match(/useLiveCommit\(ed,/g)?.length).toBe(3);
    expect(view.match(/onInput=\{\(\) => live\.schedule\(\)\}/g)?.length).toBe(3);
    expect(view.match(/startRaw\.current/g)!.length).toBeGreaterThanOrEqual(8);
    // El titular con formato parcial (BE-05) cumple la misma garantía: confirma al teclear, Esc revierte y el texto pendiente se avisa
    const rt = view.slice(view.indexOf("function EditableRichTitle"));
    expect(rt).toContain("useLiveCommit(ed,");
    expect(rt).toContain("onInput={() => live.schedule()}");
    expect(rt).toContain("startRaw.current");
    expect(rt).toContain("e.key === \"Escape\"");
  });

  it("el lienzo avisa del texto pendiente y el editor lo tiene en cuenta al cerrar o recargar", () => {
    expect(read("client/src/pages/admin/studio/StudioCanvas.tsx")).toContain('onTyping: (pending) => post({ kind: "typing", pending })');
    const page = read("client/src/pages/admin/studio/StudioPage.tsx");
    expect(page).toContain('case "typing":');
    expect(page).toContain("if (!doc.dirty && !typingPending.current) return;");
  });
});
