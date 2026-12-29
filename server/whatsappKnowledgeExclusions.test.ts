/** WhatsApp no recibe el contenido heredado de Reception que la empresa excluye; los demás canales y los datos no cambian. */
import { describe, expect, it } from "vitest";
import { KnowledgeService } from "./knowledge/service";
import { legacyToEntry, type KnowledgeStore } from "./knowledge/store";
import { readWhatsappExcluded, setWhatsappExcluded, WHATSAPP_EXCLUDED_KEY } from "./knowledge/whatsappExclusions";

const row = (id: number, question: string, answer: string) => legacyToEntry({ id, kind: "faq", question, answer, updated_at: 0 } as never);
const legacy = [row(1, "¿Cuál es el horario de recogida?", "La recogida es a las nueve."), row(2, "¿Hay recogida para socios?", "La recogida de socios es interna.")];

function service(excluded: string[]) {
  const store = { list: async () => [], legacy: async () => legacy, schema: async () => ({ ready: true, missing: [], legacyReady: true }), whatsappExcluded: async () => excluded };
  return new KnowledgeService(store as unknown as KnowledgeStore);
}

describe("exclusión por canal del contenido anterior de Reception", () => {
  it("WhatsApp deja de recibir la entrada excluida; la web de Reception la conserva", async () => {
    const svc = service(["r:2"]);
    const wa = await svc.forConsumer({ channel: "whatsapp", assistant: "whatsapp-ai" }, "recogida");
    expect(wa.block).toContain("a las nueve");
    expect(wa.block).not.toContain("interna");
    const web = await svc.forConsumer({ channel: "web_chat", assistant: "reception-ai" }, "recogida");
    expect(web.block).toContain("interna");
  });

  it("sin exclusiones el comportamiento es el de siempre", async () => {
    const wa = await service([]).forConsumer({ channel: "whatsapp", assistant: "whatsapp-ai" }, "recogida");
    expect(wa.block).toContain("interna");
  });

  it("guarda la lista en los ajustes de la empresa y, si no puede leerla, no sigue a ciegas", async () => {
    let value: string | null = null;
    const db = {
      execute: async (q: { queryChunks?: unknown[] }) => {
        const chunks = q.queryChunks ?? [];
        expect(chunks).toContain(WHATSAPP_EXCLUDED_KEY);
        const json = chunks.find((c): c is string => typeof c === "string" && c.startsWith("["));
        if (json) value = json;
        return [value === null ? [] : [{ value }]];
      },
    };
    expect(await readWhatsappExcluded(db)).toEqual([]);
    expect(await setWhatsappExcluded(5, true, db)).toEqual([5]);
    expect(await setWhatsappExcluded(3, true, db)).toEqual([3, 5]);
    expect(await setWhatsappExcluded(5, false, db)).toEqual([3]);
    await expect(readWhatsappExcluded({ execute: async () => { throw new Error("sin conexión"); } })).rejects.toThrow("sin conexión");
  });
});
