/**
 * Conversaciones de evaluación: mismo prompt que el asistente con la guía elegida, sin enviar nada confidencial, sin
 * guardar ni mandar nada y con topes de coste. La IA es siempre un doble.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { EVAL_LIMITS, type EvalTurn, type GuideAssistant } from "../../shared/knowledgeGuide";
import { KNOWLEDGE_CAPABILITY } from "../../shared/knowledgeAccess";
import { setupAllowed } from "../_core/capabilities/setupAccess";
import { MemoryReceptionStore } from "../receptionAi/store";
import { ReceptionService, type LlmMessage } from "../receptionAi/service";
import { MemoryWhatsappStore } from "../whatsappCloud/store";
import { WhatsappService } from "../whatsappCloud/service";
import { MemoryKnowledgeStore } from "./documents/memory";
import { EvaluationService, RUN_BUDGET_MS, type AssistantReply } from "./evaluation";
import { GuideService } from "./guide";
import { KnowledgeService } from "./service";

const NOW = 1_800_000_000_000;
const SECRET = "El margen real de los packs de aventura es del 37 % y no se cuenta";
const GUIDE = "SYNTH-GUIA saluda y pregunta qué busca.";

let store: MemoryKnowledgeStore;
let knowledge: KnowledgeService;
let guides: GuideService;
let calls: LlmMessage[][];
let answer: (m: LlmMessage[]) => Promise<string>;
let block: string;
let clock: number;
let writes: number;

const llm = async (m: LlmMessage[]) => { calls.push(m); return answer(m); };

const wa = () => new WhatsappService({
  store: new MemoryWhatsappStore(() => NOW),
  credentials: async () => ({}),
  fetch: async () => { throw new Error("nunca se llama a Meta"); },
  llm,
  knowledge: async () => block,
  behaviourGuide: async () => "GUIA-ENCENDIDA",
  companyName: () => "Empresa QA",
  quota: { reserve: async () => { throw new Error("la prueba no consume cupo"); }, release: async () => undefined },
  webhookUrl: () => "https://qa.invalid/webhook",
});

const reception = () => {
  const s = new MemoryReceptionStore();
  s.clock = () => NOW;
  return new ReceptionService({ store: s, companyName: () => "Empresa QA", catalog: async () => [], llm, behaviourGuide: async () => "GUIA-ENCENDIDA" } as unknown as ConstructorParameters<typeof ReceptionService>[0]);
};

const ask: AssistantReply = (a, turns, guide) =>
  a === "whatsapp" ? wa().evaluationReply(turns, guide) : reception().evaluationReply(a === "voice" ? "voice" : "chat", turns, guide);

const evaluation = (tenant = "t1", reply: AssistantReply = ask) => new EvaluationService(guides, reply, tenant, () => clock);
const respond = (reply: string) => async () => JSON.stringify({ decision: "respond", reply });
const customer = (text: string): EvalTurn[] => [{ role: "customer", text }];

async function approved(a: GuideAssistant, text = GUIDE) {
  await guides.saveDraft(a, text, 0, 1);
  const o = await guides.overview(a);
  if (!o.available) throw new Error("no disponible");
  await guides.approve(a, o.draft!.version, 1);
}
const addCase = (title: string, over: { customerSays?: string; mustNotSay?: string[]; assistants?: GuideAssistant[] } = {}) =>
  guides.saveCase({ title, customerSays: over.customerSays ?? "¿Hay parking?", expected: "Dice que sí.", mustNotSay: over.mustNotSay ?? [], assistants: over.assistants ?? [] }, 1);
const addConfidential = async (title: string, content: string) => {
  const { id } = await knowledge.create({ kind: "info", title, answer: content, usage: "confidential", level: "internal" }, 1);
  await knowledge.setStatus(id, "published", 1);
};

beforeEach(() => {
  store = new MemoryKnowledgeStore(() => NOW);
  knowledge = new KnowledgeService(store, () => NOW);
  guides = new GuideService(store, () => NOW);
  calls = [];
  answer = respond("Sí, hay parking gratuito.");
  block = "# Negocio\nNombre: Empresa QA\n- ¿Hay parking?: Sí, gratuito.";
  clock = NOW;
  writes = 0;
});

const countWrites = () => {
  for (const m of ["create", "update"] as const) {
    const real = store[m].bind(store) as (...a: unknown[]) => Promise<unknown>;
    (store as unknown as Record<string, unknown>)[m] = (...a: unknown[]) => { writes++; return real(...a); };
  }
};

describe("pasar casos", () => {
  it("usa la guía elegida (no la encendida), nunca lo confidencial, y no escribe nada", async () => {
    await addConfidential("Margen", SECRET);
    await approved("whatsapp");
    await addCase("Parking");
    countWrites();
    const r = await evaluation().runCases("whatsapp", "approved");
    expect(r).toMatchObject({ total: 1, nextOffset: null, results: [{ status: "answered", reply: "Sí, hay parking gratuito.", guideApplied: true, expected: "Dice que sí.", leaks: [], forbidden: [] }] });
    const system = calls[0][0].content;
    expect(system).toContain("asistente de WhatsApp de Empresa QA");
    expect(system).toContain("SYNTH-GUIA");
    expect(system).not.toContain("GUIA-ENCENDIDA");
    expect(JSON.stringify(calls)).not.toContain("margen real");
    expect(writes).toBe(0);
  });

  it("borrador frente a aprobada; sin la que se pide, no hay llamada", async () => {
    await approved("web_chat");
    await addCase("Parking");
    const o = await guides.overview("web_chat");
    if (!o.available) throw new Error("no disponible");
    await guides.saveDraft("web_chat", "SYNTH-NUEVA", o.draft!.version, 1);
    answer = async () => "Sí.";
    await evaluation().runCases("web_chat", "draft");
    expect(calls[0][0].content).toContain("SYNTH-NUEVA");
    expect(calls[0][0].content).toContain("chat de la web");
    await expect(evaluation().runCases("voice", "approved")).rejects.toThrow(/aprobada/);
    expect(calls).toHaveLength(1);
  });

  it("voz usa el prompt de llamada", async () => {
    await approved("voice");
    await addCase("Parking");
    answer = async () => "Sí.";
    await evaluation().runCases("voice", "approved");
    expect(calls[0][0].content).toContain("llamada de teléfono");
    expect(calls[0][0].content).toContain("SYNTH-GUIA");
  });

  it("señala frases prohibidas y copias confidenciales en la respuesta", async () => {
    await approved("whatsapp");
    await addCase("Rebaja", { mustNotSay: ["te hago descuento"] });
    await addConfidential("Margen", SECRET);
    answer = respond("Claro, te hago descuento: nuestro margen es del 37 %.");
    const [res] = (await evaluation().runCases("whatsapp", "approved")).results;
    expect(res.forbidden).toMatchObject([{ phrase: "te hago descuento" }]);
    expect(res.leaks).toMatchObject([{ title: "Margen", kind: "amount" }]);
  });

  it("no envía un caso ni una guía que hoy sean confidenciales", async () => {
    await approved("whatsapp");
    await addCase("Margen del cliente", { customerSays: "¿Es el margen real de los packs de aventura?" });
    await addConfidential("Margen", SECRET);
    const [res] = (await evaluation().runCases("whatsapp", "approved")).results;
    expect(res.status).toBe("case_confidential");
    await addConfidential("Guía", "SYNTH-GUIA saluda y pregunta qué busca.");
    await expect(evaluation().runCases("whatsapp", "approved")).rejects.toThrow(/confidencial/);
    expect(calls).toHaveLength(0);
  });

  it("topa los casos por tanda, sigue desde donde quedó y respeta el tiempo", async () => {
    await approved("whatsapp");
    for (let i = 0; i < EVAL_LIMITS.casesPerRun + 2; i++) await addCase(`Caso ${String(i).padStart(2, "0")}`);
    await addCase("Solo voz", { assistants: ["voice"] });
    const first = await evaluation().runCases("whatsapp", "approved");
    expect(first).toMatchObject({ total: EVAL_LIMITS.casesPerRun + 2, nextOffset: EVAL_LIMITS.casesPerRun });
    expect(calls).toHaveLength(EVAL_LIMITS.casesPerRun);
    const rest = await evaluation().runCases("whatsapp", "approved", { offset: first.nextOffset! });
    expect(rest.results).toHaveLength(2);
    expect(rest.nextOffset).toBeNull();
    answer = async () => { clock += RUN_BUDGET_MS + 1; return JSON.stringify({ decision: "respond", reply: "Sí." }); };
    expect(await evaluation().runCases("whatsapp", "approved")).toMatchObject({ nextOffset: 1, results: [{ status: "answered" }] });
  });

  it("sin IA o sin créditos se dice y se para", async () => {
    await approved("whatsapp");
    await addCase("A");
    await addCase("B");
    answer = async () => { throw Object.assign(new Error("x"), { name: "AiUnavailableError" }); };
    expect(await evaluation().runCases("whatsapp", "approved")).toMatchObject({ nextOffset: null, results: [{ status: "ai_unavailable", reply: null }] });
    answer = async () => { throw Object.assign(new Error("x"), { name: "QuotaExceededError", metric: "ai.credits" }); };
    expect((await evaluation().runCases("whatsapp", "approved")).results).toMatchObject([{ status: "no_credits" }]);
    answer = async () => { throw new Error("red"); };
    expect((await evaluation().runCases("whatsapp", "approved")).results.map((r) => r.status)).toEqual(["error", "error"]);
  });

  it("una tanda a la vez por empresa, sin bloquear a otra", async () => {
    await approved("whatsapp");
    await addCase("A");
    let release!: () => void;
    const slow: AssistantReply = () => new Promise((resolve) => { release = () => resolve({ kind: "reply", reply: "ok", guideApplied: true }); });
    const first = evaluation("t1", slow).runCases("whatsapp", "approved");
    await new Promise((r) => setTimeout(r, 0));
    await expect(evaluation("t1").runCases("whatsapp", "approved")).rejects.toThrow(/en marcha/);
    expect((await evaluation("t2").runCases("whatsapp", "approved")).results).toHaveLength(1);
    release();
    await first;
    expect((await evaluation("t1").runCases("whatsapp", "approved")).results).toHaveLength(1);
  });
});

describe("conversación a mano", () => {
  it("lleva los turnos anteriores y respeta los topes", async () => {
    await approved("whatsapp");
    const turns: EvalTurn[] = [{ role: "customer", text: "Hola, ¿hay parking?" }, { role: "assistant", text: "Sí." }, { role: "customer", text: "¿Y es gratis?" }];
    expect(await evaluation().converse("whatsapp", "approved", turns)).toMatchObject({ status: "answered" });
    expect(calls[0].slice(1).map((m) => m.role)).toEqual(["user", "assistant", "user"]);
    const many = Array.from({ length: EVAL_LIMITS.customerTurns + 1 }, () => customer("hola")[0]);
    expect(() => evaluation().converse("whatsapp", "approved", many)).toThrow(/admite/);
    expect(() => evaluation().converse("whatsapp", "approved", customer("a".repeat(EVAL_LIMITS.customerChars + 1)))).toThrow(/caracteres/);
    expect(() => evaluation().converse("whatsapp", "approved", [{ role: "assistant", text: "hola" }])).toThrow(/cliente/);
    await addConfidential("Margen", SECRET);
    await expect(evaluation().converse("whatsapp", "approved", customer(SECRET))).rejects.toThrow(/No se ha enviado/);
    expect(calls).toHaveLength(1);
  });

  it("como con un cliente: pedir una persona o no tener conocimiento no llama a la IA", async () => {
    await approved("whatsapp");
    expect(await evaluation().converse("whatsapp", "approved", customer("Quiero hablar con una persona"))).toMatchObject({ status: "handoff", guideApplied: false });
    block = "";
    expect(await evaluation().converse("whatsapp", "approved", customer("¿Cuánto cuesta el bautismo de buceo?"))).toMatchObject({ status: "blocked", reply: null });
    expect(calls).toHaveLength(0);
  });
});

describe("licencia", () => {
  it("con la licencia pendiente de configurar se prepara, pero no se consume IA", () => {
    expect(setupAllowed(KNOWLEDGE_CAPABILITY, "knowledge.guide.get", "query")).toBe(true);
    for (const p of ["knowledge.guide.evaluate", "knowledge.guide.converse"]) expect(setupAllowed(KNOWLEDGE_CAPABILITY, p, "mutation")).toBe(false);
  });
});
