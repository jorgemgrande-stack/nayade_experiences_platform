import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS } from "../shared/receptionAi";
import { DEFAULT_PROFILE, effectiveVoice, localeFor, sanitizeProfile, VOICE_CATALOG, voicesFor } from "../shared/receptionProfile";
import { buildTenantAssistantProfile, buildTenantPrompt, toProfile } from "./receptionProfile";

const src = (profile: unknown = {}, settings: Partial<typeof DEFAULT_SETTINGS> = {}) => ({
  settings: { ...DEFAULT_SETTINGS, assistantName: "Lucía", ...settings }, profile: sanitizeProfile(profile as any), company: "Casa Rural Luna", knowledgeBlock: "# Negocio\nNombre: Casa Rural Luna",
});

describe("perfil de la recepcionista: validación", () => {
  it("sin datos devuelve los valores genéricos", () => {
    expect(sanitizeProfile(null)).toEqual(DEFAULT_PROFILE);
    expect(sanitizeProfile({})).toEqual(DEFAULT_PROFILE);
  });
  it("descarta lo desconocido, recorta y limpia caracteres de control", () => {
    const p = sanitizeProfile({ personality: "pirata", formality: "vos", brevity: "infinita", voiceId: "inventada", farewell: "  Adiós\u0000  ", extraLanguages: ["en", "xx", "de", "en"], departments: "x".repeat(5000) });
    expect(p.personality).toBe("profesional");
    expect(p.formality).toBe("usted");
    expect(p.brevity).toBe("breve");
    expect(p.voiceId).toBeNull();
    expect(p.farewell).toBe("Adiós");
    expect(p.extraLanguages).toEqual(["en", "de"]);
    expect(p.departments!.length).toBe(800);
  });
  it("solo acepta voces del catálogo real; la efectiva siempre es real y del idioma", () => {
    expect(sanitizeProfile({ voiceId: "de-DE-KatjaNeural" }).voiceId).toBe("de-DE-KatjaNeural");
    expect(effectiveVoice("es", "de-DE-KatjaNeural")).toBe("es-ES-ElviraNeural");
    expect(effectiveVoice("de", null)).toBe("de-DE-KatjaNeural");
    for (const lang of Object.keys(VOICE_CATALOG) as Array<keyof typeof VOICE_CATALOG>) expect(voicesFor(lang).length).toBeGreaterThan(0);
    expect(localeFor("en")).toBe("en-GB");
  });
  it("toProfile (fila de la BD) pasa por la misma validación", () => {
    expect(toProfile({ personality: "comercial", extra_languages: "en,fr,zz", formality: "tu" })).toMatchObject({ personality: "comercial", extraLanguages: ["en", "fr"], formality: "tu" });
  });
});

describe("recepcionista de la empresa: prompt y perfil", () => {
  it("identidad, trato y brevedad salen de la configuración de la empresa", () => {
    const t = buildTenantPrompt(src({ formality: "tu", brevity: "detallado", personality: "personalizada", personalityCustom: "tranquila y rural", departments: "Reservas; Administración", forbiddenInfo: "precios de proveedores" }));
    expect(t).toContain("Eres Lucía, la recepcionista virtual de Casa Rural Luna");
    expect(t).toContain("de tú");
    expect(t).toContain("tranquila y rural");
    expect(t).toContain("Departamentos: Reservas; Administración");
    expect(t).toContain("NUNCA debes dar: precios de proveedores");
    expect(t.endsWith("Nombre: Casa Rural Luna")).toBe(true);
  });
  it("el nombre hablado de la empresa tiene prioridad y se declara la pronunciación", () => {
    const t = buildTenantPrompt(src({ spokenCompany: "Casa Rural «La Luna»", pronunciations: "Zürs = Tsürs\nAlcúdia = Al-cú-dia" }));
    expect(t).toContain("recepcionista virtual de Casa Rural «La Luna»");
    expect(t).toContain("Pronunciación: Zürs = Tsürs; Alcúdia = Al-cú-dia");
  });
  it("sin perfil guardado, valores genéricos razonables y saludo/despedida en el idioma de la empresa", () => {
    const a = buildTenantAssistantProfile(src({}, { language: "de", greeting: null }));
    expect(a.voiceId).toBe("de-DE-KatjaNeural");
    expect(a.language).toBe("de-DE");
    expect(a.endCallMessage).toContain("Vielen Dank");
    expect(a.firstMessage).toContain("Casa Rural Luna");
    expect(a.systemPrompt).toContain("alemán");
  });
  it("el saludo propio de la empresa se respeta tal cual", () => {
    expect(buildTenantAssistantProfile(src({}, { greeting: "Buenas, casa Luna, ¿dígame?" })).firstMessage).toBe("Buenas, casa Luna, ¿dígame?");
  });
  it("nada de Elea ni de Big Elephant en un perfil de empresa", () => {
    const a = buildTenantAssistantProfile(src({}));
    expect(JSON.stringify(a)).not.toMatch(/Elea|Big Elephant/);
  });
});
