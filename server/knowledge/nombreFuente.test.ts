/** Activar una fuente solo admite nombres de fuente: en la misma tabla viven otros ajustes de la empresa. */
import { describe, expect, it, vi } from "vitest";
import { KnowledgeService } from "./service";

const make = () => {
  const setSourceEnabled = vi.fn(async () => undefined);
  return { setSourceEnabled, svc: new KnowledgeService({ setSourceEnabled } as never) };
};

describe("nombre de fuente", () => {
  it.each(["studio", "catalog", "company", "studio_collections", "studio_catalog", "studio_global", "web_externa"])("admite %s", async (name) => {
    const { svc, setSourceEnabled } = make();
    await svc.setSourceEnabled(name, true, 1);
    expect(setSourceEnabled).toHaveBeenCalledWith(name, true, 1);
  });
  it.each(["consumer:x", "Consumer:x", "CONSUMER:x", "cónsumer:x", "consumer:x ", " studio", "Studio", ""])("rechaza «%s»", (name) => {
    const { svc, setSourceEnabled } = make();
    expect(() => svc.setSourceEnabled(name, true, 1)).toThrow("Nombre de fuente no válido.");
    expect(setSourceEnabled).not.toHaveBeenCalled();
  });
});
