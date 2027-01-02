// COM-11: actualizar las instrucciones tras activar la recepcionista: mismo asistente, herramientas presentes y ninguna llamada.
import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS } from "../shared/receptionAi";
import { applyAssistantForTenant, buildEleaAssistant, DICTATION_ANSWER, DICTATION_QUESTION, DICTATION_SPEAKING_PLAN, ELEA_PROFILE } from "./voiceElea";
import { markSent, packBackup, preserveLiveAssistant, redactAssistant } from "./voicePreserve";

const WEBHOOK = "https://qa.example/api/vapi/webhook";
const ID = "11111111-2222-4333-8444-555555555555";

function vapi() {
  const assistants: any[] = [];
  const calls: Array<{ method: string; path: string }> = [];
  const vault: Record<string, string> = { apiKey: "x".repeat(24), webhookSecret: "w".repeat(40) };
  const vapiFetch = async (url: string, init: any) => {
    const path = url.replace("https://api.vapi.ai", "");
    calls.push({ method: init.method, path });
    const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
    if (init.method === "GET") return reply(assistants);
    const body = JSON.parse(init.body);
    if (init.method === "POST") { assistants.push({ ...body, id: ID }); return reply(assistants[0], 201); }
    assistants[0] = { ...assistants[0], ...body };
    return reply(assistants[0]);
  };
  const deps = {
    multi: () => true, tenantId: () => "big-elephant", webhookUrl: () => WEBHOOK,
    vault: () => ({ resolve: async () => ({ ...vault }), save: async (_p: string, v: Record<string, string>) => { Object.assign(vault, v); return { saved: Object.keys(v) }; } }),
    vapiFetch, beforeVapi: async () => undefined, allow: () => true, lastCall: async () => null, now: () => new Date(), newSecret: () => "s".repeat(40),
  } as any;
  return { deps, calls, assistants };
}

describe("COM-11: actualizar instrucciones", { timeout: 60_000 }, () => {
  it("modifica el mismo asistente con lo guardado y sus herramientas, sin tocar números ni llamar", async () => {
    const v = vapi();
    await applyAssistantForTenant(v.deps, { id: 1 }, { toolExtras: async () => null });
    const settings = { ...DEFAULT_SETTINGS, enabled: true, assistantName: "Elea", greeting: "Hola, soy Elea.", leadEnabled: true, callbackEnabled: true, extraRules: "Sin citas el mismo día." };
    const r = await applyAssistantForTenant(v.deps, { id: 1 }, { toolExtras: async () => ({ settings, knowledgeTool: true }) });
    await applyAssistantForTenant(v.deps, { id: 1 }, { toolExtras: async () => ({ settings, knowledgeTool: true }) });
    expect(r).toMatchObject({ created: false, assistantId: ID });
    expect(v.assistants).toHaveLength(1);
    expect(v.calls.filter((c) => c.method === "POST")).toHaveLength(1);
    expect(v.calls.every((c) => c.path.startsWith("/assistant"))).toBe(true);
    const live = v.assistants[0];
    expect(live.name).toBe(ELEA_PROFILE.name);
    expect(live.firstMessage).toBe("Hola, soy Elea.");
    expect(live.model.messages[0].content).toContain("Sin citas el mismo día.");
    expect(live.model.tools.length).toBeGreaterThanOrEqual(2);
  });
});

describe("PHONE-04: actualizar no devuelve el asistente a los valores de serie", { timeout: 60_000 }, () => {
  const tuned = () => ({
    voice: { provider: "azure", voiceId: "es-ES-TrianaNeural", speed: 1.21 },
    transcriber: { provider: "deepgram", model: "nova-3", language: "es" },
    firstMessage: "¡Hola! Saludo afinado en Vapi.",
    startSpeakingPlan: { waitSeconds: 0.3 },
  });
  const colgar = { type: "endCall" };

  it("dos actualizaciones seguidas conservan voz, velocidad, escucha, modelo, saludo y herramientas añadidas", async () => {
    const v = vapi();
    const extras = async () => ({ settings: { ...DEFAULT_SETTINGS, enabled: true, leadEnabled: true }, knowledgeTool: true });
    await applyAssistantForTenant(v.deps, { id: 1 }, { toolExtras: extras });
    const first = v.assistants[0];
    Object.assign(first, tuned(), { model: { ...first.model, model: "gpt-4.1-mini", temperature: 0.7, toolIds: ["t1"], tools: [...first.model.tools, colgar] } });
    const own = first.model.tools.length - 1;
    await applyAssistantForTenant(v.deps, { id: 1 }, { toolExtras: extras });
    await applyAssistantForTenant(v.deps, { id: 1 }, { toolExtras: extras });
    const live = v.assistants[0];
    expect(live).toMatchObject(tuned());
    expect(live.model).toMatchObject({ model: "gpt-4.1-mini", temperature: 0.7, toolIds: ["t1"] });
    expect(live.model.tools).toHaveLength(own + 1);
    expect(live.model.tools.filter((t: any) => t.type === "endCall")).toHaveLength(1);
    expect(live.model.messages[0].content).toContain("Elea");
  });

  // La configuración viva de Elea (1/1/2027): una actualización de instrucciones no puede cambiar ni uno de estos valores
  it("conserva el modelo elegido en Vapi con todos sus parámetros, la voz a 1,13 y la escucha", async () => {
    const v = vapi();
    const extras = async () => ({ settings: { ...DEFAULT_SETTINGS, enabled: true, leadEnabled: true }, knowledgeTool: true });
    await applyAssistantForTenant(v.deps, { id: 1 }, { toolExtras: extras });
    const first = v.assistants[0];
    const params = { provider: "openai", model: "gpt-6.1-terra", reasoningEffort: "low", serviceTier: "fast", maxTokens: 1024, temperature: 0.4 };
    const voice = { provider: "11labs", voiceId: "voz-sintetica", model: "eleven_flash_v2_5", language: "es", speed: 1.13, stability: 0.56, similarityBoost: 0.75, chunkPlan: { enabled: true, minCharacters: 50 } };
    const transcriber = { provider: "deepgram", model: "nova-2", language: "es" };
    Object.assign(first, { voice, transcriber, model: { ...first.model, ...params } });
    await applyAssistantForTenant(v.deps, { id: 1 }, { toolExtras: extras });
    const live = v.assistants[0];
    const { messages: _m, tools: _t, ...sent } = live.model;
    expect(sent).toEqual(params);
    expect(live.voice).toEqual(voice);
    expect(live.transcriber).toEqual(transcriber);
  });

  it("guarda antes una copia sin credenciales ni destino; sin copia no actualiza", async () => {
    const v = vapi();
    const extras = async () => null;
    await applyAssistantForTenant(v.deps, { id: 1 }, { toolExtras: extras });
    Object.assign(v.assistants[0], tuned());
    const saved: unknown[] = [];
    v.deps.backup = async (live: unknown) => void saved.push(redactAssistant(live));
    await applyAssistantForTenant(v.deps, { id: 1 }, { toolExtras: extras });
    expect(saved[0]).toMatchObject({ voice: tuned().voice });
    expect(redactAssistant({ server: { url: "https://a", secret: "s", headers: {} }, destinations: [{ sipUri: "sip:1@x", number: "+34600111222" }] })).toEqual({ server: { url: "https://a" }, destinations: [{ sipUri: "[oculto]", number: "[oculto]" }] });
    const before = v.calls.filter((c) => c.method === "PATCH").length;
    v.deps.backup = async () => { throw new Error("sin base"); };
    await expect(applyAssistantForTenant(v.deps, { id: 1 }, { toolExtras: extras })).rejects.toThrow(/copia/);
    expect(v.calls.filter((c) => c.method === "PATCH")).toHaveLength(before);
  });

  it("lo elegido en el panel sí se aplica, sin perder la velocidad", async () => {
    const out = preserveLiveAssistant({ voice: { provider: "azure", voiceId: "es-ES-AlvaroNeural" }, firstMessage: "Nuevo" }, tuned(), { voice: true, greeting: true });
    expect(out.voice).toEqual({ provider: "azure", voiceId: "es-ES-AlvaroNeural", speed: 1.21 });
    expect(out.firstMessage).toBe("Nuevo");
    expect(preserveLiveAssistant({ voice: { provider: "azure", voiceId: "x" } }, null)).toEqual({ voice: { provider: "azure", voiceId: "x" } });
  });
});

describe("PHONE-04: casos de la revisión", () => {
  const sent = { firstMessage: "Saludo de la plataforma", endCallMessage: "Adiós", transcriber: { language: "es" }, voice: { provider: "azure", voiceId: "es-ES-ElviraNeural" } };
  const german = { ...sent, firstMessage: "Hallo", endCallMessage: "Tschüss", transcriber: { language: "de" }, voice: { provider: "azure", voiceId: "de-DE-KatjaNeural" } };
  const created = markSent(sent);

  it("un texto escrito por la plataforma se puede cambiar; uno ajustado en Vapi se conserva", () => {
    expect(preserveLiveAssistant({ ...sent, firstMessage: "Otro" }, created).firstMessage).toBe("Otro");
    const tunedOnce = preserveLiveAssistant({ ...sent, firstMessage: "Otro" }, { ...created, firstMessage: "A mano" });
    expect(tunedOnce.firstMessage).toBe("A mano");
    expect(preserveLiveAssistant({ ...sent, firstMessage: "Otro" }, tunedOnce).firstMessage).toBe("A mano");
  });

  it("cambiar de idioma cambia voz, escucha y textos; «multi» no es un cambio", () => {
    expect(preserveLiveAssistant(german, { ...created, firstMessage: "A mano" })).toMatchObject(german);
    expect(preserveLiveAssistant(sent, { ...created, transcriber: { language: "multi", model: "nova-3" } }).transcriber).toEqual({ language: "multi", model: "nova-3" });
  });

  it("la transferencia añadida a mano se conserva y la nuestra se retira si se desactiva; nunca hay grabación", () => {
    const manual = { type: "transferCall", destinations: [{ type: "sip", sipUri: "sip:x@y", message: "Le paso." }] };
    const platform = { type: "transferCall", destinations: [{ type: "number", number: "+34600111222", message: "Te paso con el equipo, un momento." }] };
    const out = preserveLiveAssistant({ model: { messages: [] } }, { model: { tools: [manual, platform] }, artifactPlan: { recordingEnabled: true } }) as any;
    expect(out.model.tools).toEqual([manual]);
    expect(out.artifactPlan.recordingEnabled).toBe(false);
  });

  it("la copia conserva maxTokens, oculta teléfonos con espacios y cabe aunque las instrucciones sean enormes", async () => {
    expect(redactAssistant({ maxTokens: 250, n: "+34 600 111 222", u: "https://a/b?token=1" })).toEqual({ maxTokens: 250, n: "[oculto]", u: "https://a/b" });
    const noise = Array.from({ length: 9000 }, (_, i) => Math.sin(i).toString(36)).join("");
    const packed = await packBackup({ voice: { speed: 1.21 }, model: { messages: [{ content: noise }] } });
    expect(packed.length).toBeLessThan(60_000);
    const { gunzipSync } = await import("node:zlib");
    expect(JSON.parse(gunzipSync(Buffer.from(packed.slice(5), "base64")).toString()).assistant.voice.speed).toBe(1.21);
  });
});

describe("turnos para quien dicta", () => {
  const question = new RegExp(DICTATION_QUESTION, "i");
  const answer = new RegExp(DICTATION_ANSWER, "i");

  it.each([
    "¿Me facilitas un teléfono de contacto?", "¿A qué número podemos llamarte?", "¿Dónde te enviamos la propuesta?",
    "¿Cuál es la dirección de correo electrónico?", "¿Puedes repetírmelo?", "¿Me lo puedes deletrear?", "¿Me dices las últimas cifras?",
    "¿Qué viene después de la arroba?", "¿Cuál es tu correo?", "¿Me das tu nombre y tu teléfono?", "Dime un teléfono de contacto.",
    "Deletréamelo, por favor.", "¿Me lo repites?", "¿Cómo te llamas?", "Perdona, dímelo otra vez.",
    "¿Me das el correo?", "¿Me puedes dar el teléfono?", "¿Me facilitas el correo?", "¿Me confirmas el teléfono?", "¿Me das el número, por favor?",
    "¿Y el correo?", "¿Tienes email?", "¿Me pasas tu mail?", "¿Y tu apellido?", "¿A qué teléfono te llamamos?",
    "¿Cuál es el mejor número para localizarte?", "¿Podrías repetir el número?", "¿Cómo se escribe?", "¿Con quién hablo?",
    "¿Cómo se llama tu empresa?", "¿Me das tus datos de contacto?", "¿Me dejas algún teléfono o correo?",
    "Necesito tu correo para anotarlo.", "Déjame un teléfono y te llamamos.", "¿A dónde quieres que te lo mandemos?",
  ])("al pedir un dato espera: %s", (t) => expect(question.test(t)).toBe(true));

  it.each([
    "El plan Essential cuesta 29 euros al mes. ¿Te cuadra?", "¿Cuántos profesores tenéis?", "¿Qué fecha te viene bien para la demostración?",
    "¿Te interesa que atendamos por teléfono o por WhatsApp?", "¿Quieres saber el número de sedes que incluye?", "Te llamamos por teléfono. ¿Algo más?",
    "¿Buscas gestionar citas o vender por internet?", "¿Es correcto?",
    "¿Quieres mantener su número de teléfono actual?", "¿Necesitas un número de teléfono nuevo?", "El asistente atiende tu teléfono las veinticuatro horas, ¿te cuadra?",
    "¿Te gustaría un correo profesional con tu nombre?", "¿Buscas un nombre de dominio?", "¿Quieres que te llamemos o prefieres un correo?",
    "¿Os llegan muchas consultas por correo electrónico?", "¿Manejáis muchas cifras o informes?", "¿A qué número de alumnos llegáis?",
    "¿En qué dirección quieres llevar el negocio?", "Dime, ¿qué te interesa del correo?",
  ])("en la conversación comercial no: %s", (t) => expect(question.test(t)).toBe(false));

  it("también si el cliente dicta sin que se lo pidan", () => {
    for (const t of ["mi teléfono es 611", "ana arroba ejemplo", "a n a", "mi correo, ana"]) expect(answer.test(t)).toBe(true);
    for (const t of ["tengo 45 profesores", "cuesta 29 euros", "quiero una web y WhatsApp"]) expect(answer.test(t)).toBe(false);
  });

  it("Elea lleva el plan; uno ajustado en Vapi no se pisa y el nuestro anterior sí se renueva", () => {
    expect((buildEleaAssistant() as any).startSpeakingPlan).toEqual(DICTATION_SPEAKING_PLAN);
    const first = preserveLiveAssistant({ startSpeakingPlan: { waitSeconds: 0.4 } }, {}) as any;
    expect(first.startSpeakingPlan).toEqual({ waitSeconds: 0.4 });
    const renewed = preserveLiveAssistant({ startSpeakingPlan: { waitSeconds: 0.5 } }, first) as any;
    expect(renewed.startSpeakingPlan).toEqual({ waitSeconds: 0.5 });
    const manual = preserveLiveAssistant({ startSpeakingPlan: { waitSeconds: 0.5 } }, { ...first, startSpeakingPlan: { waitSeconds: 0.9 } }) as any;
    expect(manual.startSpeakingPlan).toEqual({ waitSeconds: 0.9 });
  });
});
