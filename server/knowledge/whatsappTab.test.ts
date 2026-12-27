import { beforeEach, describe, expect, it, vi } from "vitest";
import { KnowledgeService } from "./service";
import { MemoryKnowledgeStore } from "./documents/memory";

const NOW = 1_800_000_000_000;
let svc: KnowledgeService;
vi.mock("./runtime", () => ({ knowledgeService: () => svc }));

import { addForWhatsapp, archiveForWhatsapp, listForWhatsapp, updateForWhatsapp } from "./whatsappTab";

describe("pestaña Conocimiento de WhatsApp sobre el servicio común", () => {
  beforeEach(() => { svc = new KnowledgeService(new MemoryKnowledgeStore(), () => NOW); });

  it("una alta humana nace publicada, comercial y solo para WhatsApp", async () => {
    const { id } = await addForWhatsapp({ kind: "faq", question: "¿Hay parking?", answer: "Sí, gratuito." }, 7);
    const e = (await svc.list()).find((x) => x.id === `k:${id}`)!;
    expect(e.status).toBe("published");
    expect(e.level).toBe("commercial");
    expect(e.channels).toEqual(["whatsapp"]);
    expect(await listForWhatsapp()).toEqual([{ id, kind: "faq", question: "¿Hay parking?", answer: "Sí, gratuito.", archived: false }]);
  });

  it("editar y archivar pasan por el servicio común y se pueden revertir", async () => {
    const { id } = await addForWhatsapp({ kind: "info", question: "Horario", answer: "9-18" }, 7);
    await updateForWhatsapp(id, { kind: "info", question: "Horario", answer: "9-20" }, 7);
    expect((await listForWhatsapp())[0].answer).toBe("9-20");
    await archiveForWhatsapp(id, true, 7);
    expect((await listForWhatsapp())[0].archived).toBe(true);
    await archiveForWhatsapp(id, false, 7);
    expect((await listForWhatsapp())[0].archived).toBe(false);
  });

  it("no mezcla las filas heredadas de Reception ni exige Reception AI", async () => {
    await addForWhatsapp({ kind: "faq", question: "A", answer: "B" }, null);
    expect((await listForWhatsapp()).every((r) => Number.isInteger(r.id))).toBe(true);
  });
});
