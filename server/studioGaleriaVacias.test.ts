import { describe, expect, it, vi } from "vitest";
import { createBlock } from "../shared/pageBlocks";
import { prePublishIssues } from "../shared/studio/prePublish";
import { withTimeout } from "../shared/studio/withTimeout";
import { studioText } from "../shared/i18n/studioLabels";

const img = (url: string) => ({ url, alt: "" });
const aviso = (type: "gallery" | "carousel", images: unknown[]) =>
  prePublishIssues([{ ...createBlock(type, { images } as never), id: "b1" }]).filter((i) => /sin archivo/.test(i.message));

describe("galería y carrusel con imágenes sin archivo", () => {
  it("avisa sin bloquear con el número de imágenes vacías", () => {
    for (const type of ["gallery", "carousel"] as const) {
      const r = aviso(type, [img("https://x/a.jpg"), img("  "), img("")]);
      expect(r).toHaveLength(1);
      expect(r[0].params).toEqual({ n: 2 });
      expect(r[0].blocking).toBeFalsy();
    }
  });
  it("no avisa si todas tienen archivo", () => {
    expect(aviso("gallery", [img("https://x/a.jpg")])).toHaveLength(0);
    expect(aviso("carousel", [img("https://x/a.jpg")])).toHaveLength(0);
  });
  it("tiene traducción al alemán", () => {
    expect(studioText("{n} imágenes sin archivo no se verán en la web.", "de")).toMatch(/Bilder/);
  });
});

describe("withTimeout", () => {
  it("devuelve el valor si responde a tiempo", async () => {
    await expect(withTimeout(Promise.resolve(7), 50, "tarde")).resolves.toBe(7);
  });
  it("rechaza con el mensaje si no responde y limpia el temporizador", async () => {
    vi.useFakeTimers();
    const p = withTimeout(new Promise(() => {}), 20_000, "tarde");
    const caught = p.catch((e) => (e as Error).message);
    await vi.advanceTimersByTimeAsync(20_000);
    await expect(caught).resolves.toBe("tarde");
    expect(vi.getTimerCount()).toBe(0);
    vi.useRealTimers();
  });
  it("propaga el error de la promesa original", async () => {
    await expect(withTimeout(Promise.reject(new Error("x")), 50, "tarde")).rejects.toThrow("x");
  });
});
