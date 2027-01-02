import { describe, expect, it } from "vitest";
import { availableActions, channelPayload, usedInChannels, canPublish, dateToMs, emptyForm, isLegacy, numericId, parseTags, schemaState, toPayload, toggleChannel, validateForm } from "../client/src/components/admin/conocimiento/logic";
import es from "../shared/i18n/locales/es/conocimiento";
import de from "../shared/i18n/locales/de/conocimiento";

const keys = (o: object, p = ""): string[] => Object.entries(o).flatMap(([k, v]) => (typeof v === "object" ? keys(v as object, `${p}${k}.`) : [`${p}${k}`]));

describe("conocimiento UI (lógica pura)", () => {
  it("identifica entradas históricas y ids numéricos", () => {
    expect(isLegacy({ id: "r:5", source: "x" })).toBe(true);
    expect(isLegacy({ id: "k:5", source: "reception_legacy" })).toBe(true);
    expect(numericId({ id: "k:12" })).toBe(12);
    expect(numericId({ id: "r:12" })).toBeNull();
  });
  it("acciones por estado; las históricas no tienen", () => {
    expect(availableActions({ id: "k:1", source: "manual", status: "draft", level: null })).toEqual(["publish", "archive"]);
    expect(availableActions({ id: "k:1", source: "manual", status: "published", level: "public" })).toEqual(["disable", "archive"]);
    expect(availableActions({ id: "k:1", source: "manual", status: "archived", level: null })).toEqual(["restore"]);
    expect(availableActions({ id: "r:1", source: "reception_legacy", status: "published", level: "public" })).toEqual([]);
    expect(canPublish({ level: null })).toBe(false);
  });
  it("valida el formulario", () => {
    expect(validateForm(emptyForm("faq"))).toEqual(["title", "question", "answer"]);
    expect(validateForm({ ...emptyForm("info"), title: "T", content: "x", url: "ftp://a" })).toEqual(["url"]);
    expect(validateForm({ ...emptyForm("info"), title: "T", content: "x", validFrom: "2026-02-01", validUntil: "2026-01-01" })).toEqual(["dates"]);
  });
  it("payload: canales solo con nivel comercial y etiquetas limpias", () => {
    const f = { ...emptyForm("faq"), title: " T ", question: "q", answer: "a", level: "commercial" as const, channels: ["whatsapp" as const, "admin" as const], tags: "A, a, b" };
    const p = toPayload(f);
    expect(p.channels).toEqual(["whatsapp"]);
    expect(p.tags).toEqual(["a", "b"]);
    expect(toPayload({ ...f, level: "public" }).channels).toEqual([]);
    expect(toPayload({ ...f, level: "none" }).level).toBeNull();
  });
  it("utilidades", () => {
    expect(parseTags("x,\ny, x")).toEqual(["x", "y"]);
    expect(toggleChannel(["voice"], "voice")).toEqual([]);
    expect(dateToMs("")).toBeNull();
    expect(schemaState({ ready: false, missing: ["a"], legacyReady: true })).toBe("missing");
    expect(schemaState({ ready: null, missing: [], legacyReady: null })).toBe("unknown");
  });
  it("es y de tienen las mismas claves", () => {
    expect(keys(de).sort()).toEqual(keys(es).sort());
  });
});

describe("fuentes: etiquetas y estados", () => {
  it("reconoce la fuente empresa y traduce el resultado de la última sincronización", async () => {
    const { sourceKey, sourceStatusKey } = await import("../client/src/components/admin/conocimiento/logic");
    expect(sourceKey("company")).toBe("company");
    expect(sourceStatusKey("ok")).toBe("ok");
    expect(sourceStatusKey("empty_extraction")).toBe("empty_extraction");
    expect(sourceStatusKey("read_failed")).toBe("read_failed");
    expect(sourceStatusKey("algo raro")).toBe("other");
    expect(sourceStatusKey(null)).toBe("other");
  });
});

import { IMPROVEMENT_TYPES, SIM_CHANNELS, filterImprovements, parseOutdated, simChannel, validateApprove, validateProposal } from "../client/src/components/admin/conocimiento/logic";

describe("conocimiento UI: mejoras sugeridas y simulador por canal", () => {
  it("filtra por tipo sin tocar el original", () => {
    const l = [{ type: "outdated" }, { type: "employee" }, { type: "outdated" }];
    expect(filterImprovements(l, "outdated")).toHaveLength(2);
    expect(filterImprovements(l, "all")).toHaveLength(3);
    expect(l).toHaveLength(3);
  });
  it("valida aprobación y propuesta", () => {
    expect(validateApprove({ question: "", answer: "" })).toEqual(["question", "answer"]);
    expect(validateApprove({ question: "q", answer: "a".repeat(2001) })).toEqual(["answerTooLong"]);
    expect(validateApprove({ question: "q", answer: "a" })).toEqual([]);
    expect(validateProposal({ title: " " })).toEqual(["title"]);
  });
  it("interpreta el motivo de «desactualizada»", () => {
    expect(parseOutdated("expired")).toEqual({ reason: "expired", term: null });
    expect(parseOutdated("legacy_term:Reception")).toEqual({ reason: "legacy_term", term: "Reception" });
  });
  it("los cuatro canales del simulador mapean a su canal y público/interno", () => {
    expect(SIM_CHANNELS.map((c) => c.id)).toEqual(["whatsapp_ai", "reception_ai", "web_chat", "copilot"]);
    expect(simChannel("reception_ai").channel).toBe("voice");
    expect(simChannel("copilot").audience).toBe("internal");
    expect(SIM_CHANNELS.filter((c) => c.audience === "public")).toHaveLength(3);
  });
  it("todos los tipos y canales tienen texto en es y de", () => {
    for (const l of [es, de] as any[]) {
      IMPROVEMENT_TYPES.forEach((t) => expect(l.improvements.type[t]).toBeTruthy());
      SIM_CHANNELS.forEach((c) => expect(l.sim.ch[c.id]).toBeTruthy());
    }
  });
});

describe('conocimiento UI: distribución por canales', () => {
  const base = emptyForm('faq');
  it('público: todos (sin configurar), algunos o ninguno; elegir canales vacíos nunca significa «todos»', () => {
    expect(channelPayload({ ...base, level: 'public', channelMode: 'unset', channels: ['voice'] })).toEqual({ channels: [], channelMode: 'unset' });
    expect(channelPayload({ ...base, level: 'public', channelMode: 'selected', channels: ['whatsapp', 'web_chat'] })).toEqual({ channels: ['whatsapp', 'web_chat'], channelMode: 'selected' });
    expect(channelPayload({ ...base, level: 'public', channelMode: 'selected', channels: [] })).toEqual({ channels: [], channelMode: 'none' });
    expect(channelPayload({ ...base, level: 'public', channelMode: 'none', channels: ['whatsapp'] })).toEqual({ channels: [], channelMode: 'none' });
  });
  it('interno, restringido y sin clasificar no guardan canales; comercial exige elegirlos', () => {
    for (const level of ['internal', 'restricted', 'none'] as const) expect(channelPayload({ ...base, level, channelMode: 'selected', channels: ['whatsapp'] })).toEqual({ channels: [], channelMode: 'unset' });
    expect(channelPayload({ ...base, level: 'commercial', channelMode: 'unset', channels: ['voice'] })).toEqual({ channels: ['voice'], channelMode: 'selected' });
  });
  it('las claves nuevas existen en ES y DE', () => {
    for (const k of ['form.distTitle', 'form.distHint', 'form.dist.unset', 'form.dist.selectedHelp', 'form.dist.none', 'form.distNoneNotice']) {
      expect(keys(es).includes(k), 'es ' + k).toBe(true);
      expect(keys(de).includes(k), 'de ' + k).toBe(true);
    }
  });
});

describe('conocimiento UI: «La usan»', () => {
  const e = (over: object) => ({ id: 'k:1', kind: 'faq', title: 't', question: 'q', answer: 'a', content: null, category: null, lang: null, tags: [], level: 'public', channels: [], status: 'published', origin: 'manual', source: 'manual', sourceRef: null, url: null, priority: 0, validFrom: null, validUntil: null, updatedAt: 0, hash: '', version: 1, conflictKey: null, manualOverride: true, dynamic: false, ...over }) as never;
  it('refleja la política real: borrador, caducada, interna o sin canal no la usa nadie', () => {
    expect(usedInChannels(e({}))).toEqual(['whatsapp', 'voice', 'web_chat']);
    expect(usedInChannels(e({ channels: ['whatsapp'], channelMode: 'selected' }))).toEqual(['whatsapp']);
    expect(usedInChannels(e({ channelMode: 'none' }))).toEqual([]);
    expect(usedInChannels(e({ status: 'draft' }))).toEqual([]);
    expect(usedInChannels(e({ level: 'internal', channels: ['whatsapp'], channelMode: 'selected' }))).toEqual([]);
    expect(usedInChannels(e({ validUntil: 5 }), 10)).toEqual([]);
    expect(usedInChannels(e({ level: 'commercial', channels: ['voice'], channelMode: 'selected' }))).toEqual(['voice']);
  });
  it('las claves nuevas existen en ES y DE', () => {
    for (const k of ['entries.colUsedIn', 'entries.usedNone']) { expect(keys(es).includes(k)).toBe(true); expect(keys(de).includes(k)).toBe(true); }
  });
});

describe('conocimiento UI: tarjeta de transición de Reception', () => {
  it('todas las acciones, campos y motivos del plan tienen texto en ES y DE', () => {
    const acciones = ['import', 'review', 'conflict', 'duplicate', 'already_migrated', 'behavior', 'archived'];
    const campos = ['businessSummary', 'address', 'openingHours', 'greeting', 'extraRules', 'tone', 'transferNumber', 'transferEnabled'];
    const motivos = ['contains_price', 'contains_link', 'contains_phone', 'possible_secret', 'behavior_instruction', 'behavior_setting', 'same_as_native', 'differs_from_native', 'same_as_legacy', 'differs_from_legacy'];
    const need = ['transition.title', 'transition.help', 'transition.open', 'transition.readOnly', 'transition.notInstalled', 'transition.nothing',
      ...acciones.map((a) => `transition.action.${a}`), ...campos.map((c) => `transition.field.${c}`), ...motivos.map((m) => `transition.reason.${m}`)];
    for (const k of need) { expect(keys(es).includes(k), `es ${k}`).toBe(true); expect(keys(de).includes(k), `de ${k}`).toBe(true); }
  });
  it('la tarjeta no ofrece aplicar: solo lectura', () => {
    const src = require('node:fs').readFileSync(require('node:path').resolve(__dirname, '../client/src/components/admin/conocimiento/TransitionCard.tsx'), 'utf8');
    expect(src.replace(/\/\*[\s\S]*?\*\//g, '')).not.toMatch(/apply|aplicar|useMutation/i);
  });
});

describe("conocimiento UI: números de las reglas comerciales", () => {
  it("lee miles y decimales de es/de y rechaza lo ambiguo", async () => {
    const { parseDecimal } = await import("../client/src/components/admin/conocimiento/logic");
    for (const [text, n] of [["1000", 1000], ["1.000", 1000], ["1.000,50", 1000.5], ["12.500.000", 12500000], ["12,5", 12.5], ["12.5", 12.5], [" 7 ", 7], ["0,5", 0.5]] as const) expect(parseDecimal(text), text).toBe(n);
    for (const text of ["", "1,000", "0.500", "1.00.0", "1,000.50", "1.0000", "1 000", "10%", "-5", "abc", "1e3", ",5"]) expect(parseDecimal(text), text).toBeNull();
  });
});
