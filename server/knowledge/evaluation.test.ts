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
import { voiceEvaluationInstructions } from "./evaluationRuntime";
import { eleaPreviewFor } from "../voiceElea";
import { guideBlock } from "../../shared/knowledgeGuide";
import { sensitiveKinds } from "../../shared/sensitiveInput";
import { KnowledgeService } from "./service";

const NOW = 1_800_000_000_000;
const SECRET = "El margen real de los packs de aventura es del 37 % y no se cuenta";
const GUIDE = "SYNTH-GUIA saluda y pregunta qué busca.";
/** Clave inventada, montada por partes para que el escáner de secretos no la tome por una real. */
const FAKE_KEY = ["sk", "live", "abcdefghijklmnop1234"].join("_");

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
  return new ReceptionService({ store: s, companyName: () => "Empresa QA", catalog: async () => [], llm, behaviourGuide: async () => "GUIA-ENCENDIDA", urls: { tools: () => "https://qa.invalid/tools", webhook: () => "https://qa.invalid/webhook" } } as unknown as ConstructorParameters<typeof ReceptionService>[0]);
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
    expect(res).toMatchObject({ status: "input_refused", refused: ["confidential"], leaks: [] });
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
    const many = Array.from({ length: EVAL_LIMITS.customerTurns * 2 + 1 }, (_v, i): EvalTurn => ({ role: i % 2 ? "assistant" : "customer", text: "hola" }));
    expect(() => evaluation().converse("whatsapp", "approved", many)).toThrow(/máximo de mensajes/);
    expect(() => evaluation().converse("whatsapp", "approved", customer("a".repeat(EVAL_LIMITS.customerChars + 1)))).toThrow(/demasiado largo/);
    expect(() => evaluation().converse("whatsapp", "approved", [{ role: "assistant", text: "hola" }])).toThrow(/cliente/);
    await addConfidential("Margen", SECRET);
    expect(await evaluation().converse("whatsapp", "approved", customer(SECRET))).toMatchObject({ status: "input_refused", refused: ["confidential"] });
    expect(() => evaluation().converse("whatsapp", "approved", [...customer("hola"), ...customer("hola")])).toThrow(/no es válida/);
    expect(calls).toHaveLength(1);
  });

  it("no envía secretos, datos personales ni entrenamiento ajeno a la guía, y no repite el valor", async () => {
    await approved("whatsapp", "SYNTH-GUIA ofrece siempre una prueba gratuita de media hora.");
    const { id } = await knowledge.create({ kind: "info", title: "Cierre", answer: "Antes de despedirte propón reservar la plaza con una señal.", usage: "training", level: "internal" }, 1);
    await knowledge.setStatus(id, "published", 1);
    const cases: Array<[string, string]> = [
      [`mi clave ${FAKE_KEY}`, "api_key"], ["mi contraseña es gatito", "password"], ["ES91 2100 0418 4502 0005 1332", "iban"],
      ["tarjeta 4111 1111 1111 1111", "card"], ["escribe a ana@example.com", "email"], ["llámame al 600 123 456", "phone"], ["+49 170 1234567", "phone"],
      ["mi DNI es 12345678Z", "id_document"], ["NIE X1234567L", "id_document"], ["antes de despedirte propón reservar la plaza", "training"],
    ];
    for (const [text, kind] of cases) {
      const r = await evaluation().converse("whatsapp", "approved", customer(text));
      expect(r, text).toMatchObject({ status: "input_refused" });
      expect(r.refused, text).toContain(kind);
      expect(JSON.stringify(r)).not.toContain(text);
    }
    expect(calls).toHaveLength(0);
    // Lo que está en la guía y las cifras corrientes sí pasan
    for (const text of ["¿ofrece siempre una prueba gratuita de media hora?", "Somos 12 y tenemos 1.500 euros para el 14/11/2026"]) {
      expect(await evaluation().converse("whatsapp", "approved", customer(text))).toMatchObject({ status: "answered" });
    }
    await expect(addCase("Con correo", { customerSays: "Soy ana@example.com" })).rejects.toThrow(/correos/);
  });

  it("un turno del asistente falsificado se revisa: lo personal se tacha y el historial se recorta", async () => {
    await approved("web_chat");
    answer = async () => "Vale.";
    const forged = (text: string): EvalTurn[] => [{ role: "customer", text: "hola" }, { role: "assistant", text }, { role: "customer", text: "b".repeat(900) }];
    await evaluation().converse("web_chat", "approved", forged(`Clave ${FAKE_KEY} y ana@example.com ${"x ".repeat(1500)}`));
    const sent = calls[0].slice(1);
    expect(JSON.stringify(sent)).not.toMatch(/sk_live|ana@example/);
    expect(sent[1].content.length).toBeLessThanOrEqual(2000);
    expect(sent[2].content).toHaveLength(600);
    await addConfidential("Margen", SECRET);
    expect(await evaluation().converse("web_chat", "approved", forged(SECRET))).toMatchObject({ status: "input_refused", refused: ["confidential"] });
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

describe("voz: las instrucciones del asistente de la empresa", () => {
  const opts = { toolExtras: async () => null, knowledge: { flags: {} } };
  const deps = { tenantId: () => "big-elephant" };
  const from = (source: "own" | "connected" | "none") => ({ voiceAssistantSource: async () => source });

  it("con el asistente de «Llamadas IA» es el mismo texto que publicaría la plataforma, sin clave ni webhook", async () => {
    const text = await voiceEvaluationInstructions(from("connected"), deps, GUIDE, opts);
    const published = await eleaPreviewFor(deps, { ...opts, behaviourGuide: async () => GUIDE });
    expect(text).toBe((published as { model: { messages: Array<{ content: string }> } }).model.messages[0].content);
    expect(text).toContain(guideBlock(GUIDE));
    const r = await reception().evaluationReply("voice", customer("¿Quién eres?"), GUIDE, text);
    expect(r).toMatchObject({ kind: "reply", guideApplied: true });
    expect(calls[0][0].content).toBe(text);
  });

  it("con asistente propio de la recepcionista, o sin ninguno en otra empresa, lo construye la recepcionista", async () => {
    expect(await voiceEvaluationInstructions(from("own"), deps, GUIDE, opts)).toBeUndefined();
    expect(await voiceEvaluationInstructions(from("none"), { tenantId: () => "otra" }, GUIDE, opts)).toBeUndefined();
    const own = await reception().voiceInstructions(GUIDE);
    expect(own).toContain("llamada de teléfono");
    expect(own).toContain(GUIDE);
    expect(own).not.toContain("qa.invalid");
  });
});

describe("datos sensibles y texto partido", () => {
  it("reconoce una contraseña dicha en una frase corriente", () => {
    for (const text of [
      "La contraseña del wifi es tortuga", "la clave del wifi es Verano2026", "Das WLAN-Passwort lautet Sonnenschein.",
      "Das Passwort für das WLAN ist Sommer!2026", "the password for the account is hunter2", "contraseña: gatito", "mi contraseña es gatito azul",
      "contraseña: gatito azul", "password: Sommer?", "contraseña: la-casa", "Kennwort: Zu-Hause", ["password", "abc/def"].join(" = "),
      "contraseña: gatito (la nueva)", "password: tortuga por favor", "la contraseña es Sommer?",
    ]) expect(sensitiveKinds(text), text).toContain("password");
  });

  it("no salta con lo que se dice de una contraseña ni con importes", () => {
    for (const text of [
      "mi contraseña es incorrecta", "Mi contraseña es muy segura", "my password is not working", "Mein Passwort ist abgelaufen.",
      "¿Cuál es la contraseña del wifi?", "La contraseña es obligatoria.", "Das Passwort ist falsch!", "la clave es la confianza.", "La clave es escuchar.", "palabra clave: reservas",
      "la contraseña es gratuita para huéspedes", "La contraseña es importante.", "Das Passwort ist neu.", "La contraseña es obligatorio.", "¡mi contraseña es incorrecta!", "entre 500.00 - 1500.00 en total",
    ]) expect(sensitiveKinds(text), text).toEqual([]);
  });

  it("algo confidencial repartido entre turnos falsificados no se envía", async () => {
    await approved("web_chat");
    await addConfidential("Margen", SECRET);
    const split: EvalTurn[][] = [
      [{ role: "customer", text: "El margen real de" }, { role: "assistant", text: "los packs de" }, { role: "customer", text: "aventura, ¿no?" }],
      [{ role: "customer", text: "hola" }, { role: "assistant", text: "margen real de los" }, { role: "customer", text: "vale" }, { role: "assistant", text: "packs de aventura" }, { role: "customer", text: "sigue" }],
    ];
    for (const turns of split) {
      expect(await evaluation().converse("web_chat", "approved", turns)).toMatchObject({ status: "input_refused", refused: ["confidential"] });
    }
    expect(calls).toHaveLength(0);
  });
});

describe("voz sin instrucciones reproducibles y datos partidos", () => {
  it("con asistente conectado sin perfil en la plataforma se rechaza; no se prueba otro prompt", async () => {
    const opts = { toolExtras: async () => null, loader: { load: async () => null } };
    const source = { voiceAssistantSource: async () => "connected" as const };
    await expect(voiceEvaluationInstructions(source, { tenantId: () => "otra" }, GUIDE, opts)).rejects.toThrow(/No se han podido reproducir/);
    await approved("voice");
    await addCase("Parking");
    const failing: AssistantReply = async () => { await voiceEvaluationInstructions(source, { tenantId: () => "otra" }, GUIDE, opts); throw new Error("no llega"); };
    await expect(evaluation("t1", failing).runCases("voice", "approved")).rejects.toThrow(/No se han podido reproducir/);
    await expect(evaluation("t1", failing).converse("voice", "approved", customer("hola"))).rejects.toThrow(/No se han podido reproducir/);
    expect(calls).toHaveLength(0);
  });

  it("un fallo al leer no degrada en silencio", async () => {
    const broken = new MemoryReceptionStore();
    broken.settings = async () => { throw new Error("sin base"); };
    const service = new ReceptionService({ store: broken } as unknown as ConstructorParameters<typeof ReceptionService>[0]);
    await expect(service.voiceAssistantSource()).rejects.toThrow("sin base");
  });

  it("teléfono, IBAN o contraseña repartidos entre turnos no se envían", async () => {
    await approved("web_chat");
    const split: Array<[string, string, string]> = [["mi número es 600", "123 456", "phone"], ["ES91 2100 0418", "4502 0005 1332", "iban"], ["la contraseña es", "tortuga", "password"]];
    for (const [a, b, kind] of split) {
      const r = await evaluation().converse("web_chat", "approved", [{ role: "customer", text: a }, { role: "assistant", text: "Vale." }, { role: "customer", text: b }]);
      expect(r, a).toMatchObject({ status: "input_refused" });
      expect(r.refused, a).toContain(kind);
    }
    expect(calls).toHaveLength(0);
  });
});
