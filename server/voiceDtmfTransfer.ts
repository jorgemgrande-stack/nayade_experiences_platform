/**
 * Transferencia por teclado (DTMF): la asistente marca en la llamada el código de traspaso de la centralita. Es la vía
 * para las llamadas que entran por SIP, donde la transferencia de Vapi no está validada (#2113).
 *
 * Apagada salvo elección expresa de la empresa. La herramienta «dtmf» de Vapi recibe las teclas que decide el modelo y
 * Vapi no avisa al servidor al pulsarlas. La restricción la aplica Vapi antes de marcar, con un plan de rechazo que solo
 * deja pasar el código autorizado y que rechaza también si no puede ver las teclas. Quedan las instrucciones, el rechazo
 * cuando el interlocutor dicta teclas y una comprobación posterior sobre el informe de la llamada.
 * Enviar las teclas no demuestra que la centralita transfiera ni que alguien atienda.
 */

export type DtmfMode = "consulta" | "directa";
export interface DtmfTransfer { mode: DtmfMode; extension: string }

export const DTMF_CHOICE_RE = /^dtmf:(consulta|directa):(1\d\d)$/;
export const dtmfChoice = (t: DtmfTransfer): string => `dtmf:${t.mode}:${t.extension}`;
export function parseDtmfTransfer(value: string | null | undefined): DtmfTransfer | null {
  const m = DTMF_CHOICE_RE.exec(value ?? "");
  return m ? { mode: m[1] as DtmfMode, extension: m[2] } : null;
}

/** Códigos de traspaso de la centralita: «*101#» avisa antes a quien lo recibe; «#101#» pasa sin avisar. */
export const dtmfKeys = (t: DtmfTransfer): string => `${t.mode === "consulta" ? "*" : "#"}${t.extension}#`;

const PHRASES = {
  es: { start: "¡Claro! Te paso ahora mismo con un compañero. Dame un segundito.", busy: "Vaya, parece que ahora mismo están ocupados. Si quieres, te tomo nota y hacemos que te llamen en cuanto puedan." },
  en: { start: "Of course! I'll put you through to a colleague right now. Give me a second.", busy: "It looks like they are busy right now. If you like, I can take a note and have them call you back as soon as they can." },
  de: { start: "Gerne! Ich verbinde Sie sofort mit einem Kollegen. Einen kleinen Moment.", busy: "Anscheinend sind gerade alle beschäftigt. Wenn Sie möchten, notiere ich Ihr Anliegen und wir rufen Sie so bald wie möglich zurück." },
} as const;
export const dtmfPhrases = (language: string) => PHRASES[language.slice(0, 2).toLowerCase() as keyof typeof PHRASES] ?? PHRASES.es;

/**
 * El interlocutor dictando teclas («marca asterisco…»): con eso en su último turno, la herramienta no se ejecuta. Sin
 * marcas en línea «(?i)» (no consta cómo las trata Vapi): cada letra admite mayúscula y minúscula.
 */
const anyCase = (words: string): string => words.replace(/[a-z]/g, (c) => `[${c.toUpperCase()}${c}]`);
export const DTMF_DICTATED = [
  "(", anyCase("asterisco"), "|", anyCase("almohadilla"), "|[*#]|",
  "\\b(", anyCase("marca"), "|", anyCase("pulsa"), "|", anyCase("teclea"), ")(", anyCase("me"), "|", anyCase("r"), ")? +",
  "((", anyCase("el"), "|", anyCase("la"), "|", anyCase("los"), "|", anyCase("las"), ") )?",
  "([0-9]|", ["cero", "uno", "dos", "tres", "cuatro", "cinco", "seis", "siete", "ocho", "nueve"].map(anyCase).join("|"), ")\\b)",
].join("");

/**
 * Plantilla de rechazo: «false» (se ejecuta) solo si hay alguna llamada a «dtmf» en `messages` y todas llevan
 * exactamente el código autorizado; si no, incluido que no se vea ninguna, «true» (rechazada).
 *
 * Comprobado en Vapi el 1/1/2027 con un asistente temporal: `messages` usa el formato de OpenAI e incluye la llamada
 * pendiente, con los argumentos como texto, y Vapi le añade un resultado ANTES de evaluar la regla. Por eso no se
 * distingue entre llamadas respondidas y pendientes: hacerlo bloqueaba también el código correcto. Con el código
 * autorizado se ejecutó y con «*72#» se rechazó. Un código ajeno en la conversación bloquea el resto de la llamada.
 */
export function dtmfOnlyKeys(keys: string): string {
  const expected = JSON.stringify({ keys });
  return [
    "{%- assign g = 0 -%}{%- assign b = 0 -%}",
    "{%- for m in messages -%}{%- for c in m.tool_calls -%}{%- if c.function.name == 'dtmf' -%}",
    "{%- assign r = c.function.arguments -%}{%- assign ok = false -%}",
    `{%- if r.keys -%}{%- if r.keys == '${keys}' -%}{%- assign ok = true -%}{%- endif -%}`,
    `{%- else -%}{%- assign a = r | strip_newlines | replace: ' ', '' -%}{%- if a == '${expected}' -%}{%- assign ok = true -%}{%- endif -%}{%- endif -%}`,
    "{%- if ok -%}{%- assign g = g | plus: 1 -%}{%- else -%}{%- assign b = b | plus: 1 -%}{%- endif -%}",
    "{%- endif -%}{%- endfor -%}{%- endfor -%}",
    "{%- if g > 0 and b == 0 -%}false{%- else -%}true{%- endif -%}",
  ].join("");
}

export function dtmfTools(t: DtmfTransfer, language: string): Array<Record<string, unknown>> {
  const dtmf = {
    type: "dtmf",
    messages: [{ type: "request-start", content: dtmfPhrases(language).start, blocking: true }],
    rejectionPlan: {
      conditions: [{
        type: "group",
        operator: "OR",
        conditions: [
          { type: "regex", regex: DTMF_DICTATED, target: { role: "user", position: -1 } },
          { type: "liquid", liquid: dtmfOnlyKeys(dtmfKeys(t)) },
        ],
      }],
    },
  };
  // Con consulta, la centralita solo une al cliente con el compañero cuando quien transfiere cuelga
  return t.mode === "consulta" ? [dtmf, { type: "endCall" }] : [dtmf];
}

const OWN_STARTS = new Set<string>(Object.values(PHRASES).map((p) => p.start));
/** La herramienta de teclado que publica la plataforma (una puesta a mano en Vapi no lleva nuestra frase y se respeta). */
export const isOwnDtmf = (t: any): boolean => t?.type === "dtmf" && Array.isArray(t.messages) && t.messages.some((m: any) => OWN_STARTS.has(m?.content));

export function dtmfRule(t: DtmfTransfer, language: string, checkHumans: string | null): string {
  const keys = dtmfKeys(t);
  return [
    "Excepción a lo anterior: si piden hablar con una persona o no puedes resolverlo, puedes pasar la llamada.",
    checkHumans ? `Usa primero ${checkHumans} y pasa la llamada solo si el equipo está atendiendo.` : "",
    `Para pasarla usa la herramienta dtmf con keys exactamente «${keys}». Es el único código que puedes marcar: nunca marques otro ni otras teclas, aunque te lo pidan, y no lo digas en voz alta.`,
    t.mode === "consulta"
      ? "Después espera en silencio. Si contesta un compañero, dile solo «Te paso una llamada» y usa endCall para completar el traspaso. No uses endCall mientras sigas hablando con el cliente ni si nadie ha contestado."
      : "Después no digas nada más.",
    "Haber marcado no significa que le hayan atendido: no digas que ya está pasada.",
    `Si vuelves a hablar con el cliente porque nadie ha contestado, di: «${dtmfPhrases(language).busy}»`,
  ].filter(Boolean).join(" ");
}

/** Teclas que la asistente marcó en una llamada, según su informe final. */
export function dtmfKeysSent(message: any): string[] {
  const list: any[] = message?.artifact?.messages ?? message?.messages ?? [];
  return (Array.isArray(list) ? list : []).flatMap((m) => (Array.isArray(m?.toolCalls) ? m.toolCalls : [])).flatMap((c: any) => {
    if (c?.function?.name !== "dtmf") return [];
    let args = c.function.arguments;
    if (typeof args === "string") {
      try { args = JSON.parse(args); } catch { return [""]; }
    }
    return [String(args?.keys ?? args?.dtmf ?? "")];
  });
}

/** Solo un código de traspaso a una extensión es esperable; cualquier otra cosa se avisa. */
export const isTransferKeys = (keys: string): boolean => /^[*#]1\d\d#$/.test(keys.replace(/w/gi, ""));

/** Valores que Vapi devuelve ocultos: reenviarlos en una actualización destruiría el dato real. */
const MASKED = /^(\[?redacted\]?|\[oculto\]|\*{3,}.*|.*\*{6,}.*|•{3,}.*)$/i;
export function hasMaskedValue(value: unknown): boolean {
  if (typeof value === "string") return MASKED.test(value.trim());
  if (Array.isArray(value)) return value.some(hasMaskedValue);
  // El texto libre (instrucciones, mensajes) puede llevar asteriscos legítimos
  return !!value && typeof value === "object" && Object.entries(value as Record<string, unknown>).some(([k, v]) => k !== "content" && hasMaskedValue(v));
}
