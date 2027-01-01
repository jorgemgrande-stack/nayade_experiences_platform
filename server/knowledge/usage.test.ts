/** Entrenamiento de asistentes, fase 1: información · entrenamiento · confidencial. Lo que no es información no llega a ningún asistente. */
import { describe, expect, it } from "vitest";
import { KNOWLEDGE_CHANNELS, accessDecision, usageOf, type KnowledgeConsumer, type KnowledgeEntry } from "../../shared/knowledge";
import { KnowledgeService } from "./service";
import { FakeScanner, MemoryDocumentStore, MemoryFileStore, MemoryKnowledgeStore } from "./documents/memory";
import { DocumentService } from "./documents/service";

const SECRET = "SYNTH-MARGEN-37";
const PLAY = "SYNTH-ARGUMENTO-OBJECION";
const entry = (title: string, answer: string) => ({ kind: "info" as const, title, answer });

/** Cualquier consumidor que acabe en un modelo: los tres canales externos y Copilot, con el rol más alto. */
const MODEL_CONSUMERS: KnowledgeConsumer[] = [
  { channel: "whatsapp" }, { channel: "voice", assistant: "elea" }, { channel: "voice", assistant: "voice-tool" }, { channel: "web_chat" },
  { channel: "copilot", role: "admin", canSeeRestricted: true },
];

async function setup() {
  const store = new MemoryKnowledgeStore();
  const svc = new KnowledgeService(store);
  const add = async (title: string, answer: string, usage: "training" | "confidential" | "information") => {
    const { id } = await svc.create({ ...entry(title, answer), usage, level: "public", channels: ["whatsapp", "voice", "web_chat"] }, 1);
    await svc.setStatus(id, "published", 1);
    return id;
  };
  const info = await add("descuento precio horario", "El descuento de grupo se consulta con el equipo.", "information");
  const training = await add("descuento precio objeción", PLAY, "training");
  const secret = await add("descuento precio margen", SECRET, "confidential");
  return { store, svc, info, training, secret, get: async (id: number) => (await store.get(id)) as KnowledgeEntry };
}

describe("uso del contenido", () => {
  it("ningún consumidor que llegue a un modelo recibe entrenamiento ni confidencial", async () => {
    const { svc } = await setup();
    for (const c of MODEL_CONSUMERS) {
      const r = await svc.forConsumer(c, "descuento precio");
      expect(r.block).toContain("descuento de grupo");
      expect(r.block).not.toContain(SECRET);
      expect(r.block).not.toContain(PLAY);
    }
  });

  it("el simulador explica el descarte y no muestra el texto en ningún canal externo", async () => {
    const { svc } = await setup();
    for (const channel of KNOWLEDGE_CHANNELS.filter((c) => c !== "admin")) {
      const r = await svc.simulate("descuento precio margen", { channel, role: "admin", canSeeRestricted: false });
      expect(JSON.stringify(r.hits)).not.toContain(SECRET);
      expect(r.droppedByReason.usage).toBe(2);
    }
  });

  it("segunda barrera: aunque un código anterior ignore el uso, los canales externos siguen sin recibirlo", async () => {
    const { get, training, secret } = await setup();
    for (const id of [training, secret]) {
      const { usage: _ignored, ...old } = await get(id);
      for (const channel of ["whatsapp", "voice", "web_chat"] as const) expect(accessDecision(old as KnowledgeEntry, { channel }, Date.now()).allowed).toBe(false);
    }
  });

  it("no se puede abrir por nivel, canales ni edición: el entrenamiento es interno y lo confidencial restringido y sin asistentes", async () => {
    const { svc, get, training, secret } = await setup();
    await svc.classify(training, "public", ["voice"], 1);
    await svc.classify(secret, "public", ["voice"], 1);
    await svc.update(secret, { ...entry("margen", SECRET), level: "public", channels: ["voice"] }, 1);
    expect(await get(training)).toMatchObject({ usage: "training", level: "internal", channels: ["voice"] });
    expect(await get(secret)).toMatchObject({ usage: "confidential", level: "restricted", channels: [], channelMode: "none" });
  });

  it("pasar algo confidencial a información es un acto expreso y aun así no lo publica a clientes", async () => {
    const { svc, get, secret } = await setup();
    await svc.update(secret, { ...entry("margen", SECRET), usage: "information", level: "restricted" }, 1);
    expect(usageOf(await get(secret))).toBe("information");
    expect((await svc.forConsumer({ channel: "voice" }, "margen")).block).not.toContain(SECRET);
  });

  it("sin la migración solo se puede guardar información", async () => {
    const store = Object.assign(new MemoryKnowledgeStore(), { supportsUsage: async () => false });
    const svc = new KnowledgeService(store);
    await expect(svc.create({ ...entry("a", "b"), usage: "confidential" }, 1)).rejects.toThrow(/todavía no está disponible/);
    await expect(svc.create(entry("a", "b"), 1)).resolves.toBeTruthy();
    expect(await svc.usageReady()).toBe(false);
  });
});

describe("documentos: aprobar nunca rebaja una clasificación", () => {
  const docs = async () => {
    const knowledge = new MemoryKnowledgeStore();
    const documents = new MemoryDocumentStore();
    const svc = new DocumentService({ documents, files: new MemoryFileStore(), scanner: new FakeScanner(), extractor: { extract: async (d) => ({ text: d.toString("utf8") }) }, knowledge });
    const upload = async (text: string) => {
      const { id } = await svc.register({ name: "politica.txt", data: Buffer.from(text), actor: 1 });
      await svc.process(id, { force: true });
      return id;
    };
    return { knowledge, svc, upload, ask: () => new KnowledgeService(knowledge).forConsumer({ channel: "whatsapp" }, "margen descuento") };
  };

  it("un fragmento ya marcado como confidencial no vuelve a ser información al aprobar el documento", async () => {
    const { knowledge, svc, upload, ask } = await docs();
    const id = await upload(`Margen y descuento internos ${SECRET} para la campaña.`);
    const [e] = await knowledge.list();
    await new KnowledgeService(knowledge).update(Number(e.id.slice(2)), { kind: "document", title: e.title, content: e.content, usage: "confidential" }, 1);
    expect((await svc.preview(id))?.classified).toBe(1);
    await svc.approve(id, 1, { level: "public" });
    expect((await knowledge.list())[0]).toMatchObject({ usage: "confidential", level: "restricted", channelMode: "none" });
    expect((await ask()).block).not.toContain(SECRET);
  });

  it("una versión nueva de un documento confidencial sigue siendo confidencial", async () => {
    const { svc, upload, ask } = await docs();
    await svc.approve(await upload(`Margen y descuento internos ${SECRET} versión uno.`), 1, { level: "restricted", usage: "confidential" });
    const v2 = await upload(`Margen y descuento internos ${SECRET} versión dos.`);
    expect((await svc.preview(v2))?.minUsage).toBe("confidential");
    await svc.approve(v2, 1, { level: "public" });
    expect((await ask()).block).not.toContain(SECRET);
  });
});
