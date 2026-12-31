/**
 * receptionProfile.ts — perfil de la recepcionista virtual de CADA empresa (Elephant Reception AI).
 *
 * Complementa a `reception_settings` (nombre, idioma, tono, saludo, horarios, derivación y reglas, que no se tocan) con la
 * personalización que el producto necesita: voz, personalidad, trato, brevedad, mensajes, datos que pide o facilita,
 * departamentos, escalado e información prohibida. Todo es opcional: sin perfil guardado se aplican valores genéricos
 * razonables. NO contiene conocimiento empresarial (eso es de Elephant Knowledge) ni nada específico de Big Elephant.
 *
 * Módulo puro (sin base de datos ni red): lo usan el servidor y las pantallas.
 */
import { RECEPTION_LANGUAGES, type ReceptionLanguage } from "./receptionAi";

export const PROFILE_PERSONALITIES = ["profesional", "cercano", "comercial", "formal", "informativa", "personalizada"] as const;
export type ProfilePersonality = (typeof PROFILE_PERSONALITIES)[number];
export const PROFILE_FORMALITY = ["tu", "usted"] as const;
export type ProfileFormality = (typeof PROFILE_FORMALITY)[number];
export const PROFILE_BREVITY = ["breve", "normal", "detallado"] as const;
export type ProfileBrevity = (typeof PROFILE_BREVITY)[number];

/** Máximos por campo (coinciden con las columnas de `reception_profile`). */
export const PROFILE_LIMITS = {
  voiceId: 80, personalityCustom: 400, company: 120, extraLanguages: 60, farewell: 300, afterHoursGreeting: 400, transferMessage: 300,
  fallbackMessage: 300, dataToCollect: 600, dataToShare: 600, callReasons: 800, departments: 800, escalationRules: 800, forbiddenInfo: 800,
  pronunciations: 600, clarificationRules: 500,
} as const;

export interface ReceptionProfile {
  voiceId: string | null;
  personality: ProfilePersonality;
  personalityCustom: string | null;
  formality: ProfileFormality;
  brevity: ProfileBrevity;
  /** Nombre comercial que se muestra (si difiere del de la empresa en la plataforma). */
  displayCompany: string | null;
  /** Cómo debe presentarse/pronunciarse el nombre de la empresa al hablar. */
  spokenCompany: string | null;
  extraLanguages: ReceptionLanguage[];
  farewell: string | null;
  afterHoursGreeting: string | null;
  transferMessage: string | null;
  fallbackMessage: string | null;
  dataToCollect: string | null;
  dataToShare: string | null;
  callReasons: string | null;
  departments: string | null;
  escalationRules: string | null;
  forbiddenInfo: string | null;
  /** Una por línea: «Palabra = cómo se dice». */
  pronunciations: string | null;
  clarificationRules: string | null;
}

export const DEFAULT_PROFILE: ReceptionProfile = {
  voiceId: null, personality: "profesional", personalityCustom: null, formality: "usted", brevity: "breve", displayCompany: null, spokenCompany: null,
  extraLanguages: [], farewell: null, afterHoursGreeting: null, transferMessage: null, fallbackMessage: null, dataToCollect: null, dataToShare: null,
  callReasons: null, departments: null, escalationRules: null, forbiddenInfo: null, pronunciations: null, clarificationRules: null,
};

/**
 * Voces REALES que ofrece el proveedor actual (Azure, ya integrado en Vapi sin cuenta externa adicional), por idioma. Es el
 * único origen de las voces seleccionables: una voz fuera de esta lista se rechaza. Si el proveedor cambia, se sustituye aquí.
 */
export const VOICE_CATALOG: Readonly<Record<ReceptionLanguage, ReadonlyArray<{ id: string; label: string; locale: string }>>> = {
  es: [{ id: "es-ES-ElviraNeural", label: "Elvira (femenina)", locale: "es-ES" }, { id: "es-ES-AlvaroNeural", label: "Álvaro (masculina)", locale: "es-ES" }, { id: "es-ES-TrianaNeural", label: "Triana (femenina)", locale: "es-ES" }],
  de: [{ id: "de-DE-KatjaNeural", label: "Katja (weiblich)", locale: "de-DE" }, { id: "de-DE-ConradNeural", label: "Conrad (männlich)", locale: "de-DE" }],
  en: [{ id: "en-GB-SoniaNeural", label: "Sonia (female)", locale: "en-GB" }, { id: "en-GB-RyanNeural", label: "Ryan (male)", locale: "en-GB" }],
  fr: [{ id: "fr-FR-DeniseNeural", label: "Denise (féminine)", locale: "fr-FR" }, { id: "fr-FR-HenriNeural", label: "Henri (masculine)", locale: "fr-FR" }],
  it: [{ id: "it-IT-ElsaNeural", label: "Elsa (femminile)", locale: "it-IT" }, { id: "it-IT-DiegoNeural", label: "Diego (maschile)", locale: "it-IT" }],
  pt: [{ id: "pt-PT-RaquelNeural", label: "Raquel (feminina)", locale: "pt-PT" }, { id: "pt-PT-DuarteNeural", label: "Duarte (masculina)", locale: "pt-PT" }],
};

export const voicesFor = (language: ReceptionLanguage) => VOICE_CATALOG[language] ?? VOICE_CATALOG.es;
export const localeFor = (language: ReceptionLanguage): string => voicesFor(language)[0].locale;

/** Voz efectiva: la elegida si es real y del idioma principal; si no, la primera del idioma (nunca una inventada). */
export function effectiveVoice(language: ReceptionLanguage, voiceId: string | null | undefined): string {
  const list = voicesFor(language);
  return list.find((v) => v.id === voiceId)?.id ?? list[0].id;
}

const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;
const text = (v: unknown, max: number): string | null => {
  if (typeof v !== "string") return null;
  const t = v.replace(CONTROL, "").replace(/[ \t]+\n/g, "\n").trim().slice(0, max);
  return t || null;
};
const oneOf = <T extends string>(v: unknown, list: readonly T[], fb: T): T => (list.includes(v as T) ? (v as T) : fb);

/** Normaliza y valida lo que llega del cliente. Lo desconocido se descarta; nunca lanza (valores genéricos como respaldo). */
export function sanitizeProfile(input: Partial<Record<keyof ReceptionProfile, unknown>> | null | undefined): ReceptionProfile {
  const i = input ?? {};
  const langs = Array.isArray(i.extraLanguages) ? i.extraLanguages : typeof i.extraLanguages === "string" ? i.extraLanguages.split(",") : [];
  const extra = Array.from(new Set(langs.map((l) => String(l).trim()).filter((l): l is ReceptionLanguage => (RECEPTION_LANGUAGES as readonly string[]).includes(l))));
  const allVoices = new Set(Object.values(VOICE_CATALOG).flat().map((v) => v.id));
  const voice = typeof i.voiceId === "string" && allVoices.has(i.voiceId) ? i.voiceId : null;
  const P = PROFILE_LIMITS;
  return {
    voiceId: voice,
    personality: oneOf(i.personality, PROFILE_PERSONALITIES, DEFAULT_PROFILE.personality),
    personalityCustom: text(i.personalityCustom, P.personalityCustom),
    formality: oneOf(i.formality, PROFILE_FORMALITY, DEFAULT_PROFILE.formality),
    brevity: oneOf(i.brevity, PROFILE_BREVITY, DEFAULT_PROFILE.brevity),
    displayCompany: text(i.displayCompany, P.company),
    spokenCompany: text(i.spokenCompany, P.company),
    extraLanguages: extra.slice(0, 5),
    farewell: text(i.farewell, P.farewell),
    afterHoursGreeting: text(i.afterHoursGreeting, P.afterHoursGreeting),
    transferMessage: text(i.transferMessage, P.transferMessage),
    fallbackMessage: text(i.fallbackMessage, P.fallbackMessage),
    dataToCollect: text(i.dataToCollect, P.dataToCollect),
    dataToShare: text(i.dataToShare, P.dataToShare),
    callReasons: text(i.callReasons, P.callReasons),
    departments: text(i.departments, P.departments),
    escalationRules: text(i.escalationRules, P.escalationRules),
    forbiddenInfo: text(i.forbiddenInfo, P.forbiddenInfo),
    pronunciations: text(i.pronunciations, P.pronunciations),
    clarificationRules: text(i.clarificationRules, P.clarificationRules),
  };
}
