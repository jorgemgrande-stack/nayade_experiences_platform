/**
 * Catálogo de denominaciones de «Mis recursos» (es/de): cada métrica técnica del Resource Manager tiene un nombre
 * comprensible, una explicación breve y un tipo de unidad. Es la ÚNICA fuente de esos textos: el panel del CRM, las
 * alertas y los correos los leen de aquí, de modo que nunca se muestra un identificador técnico como «llm.tokens.input».
 *
 * Tipos de unidad (`UnitKind`): describen la cantidad CRUDA que mide el sistema; la pantalla la convierte a una unidad
 * legible (bytes → MB/GB, milisegundos → minutos/horas, segundos → minutos, micro-USD → USD).
 */
export type Locale = "es" | "de";
export const LOCALES: readonly Locale[] = ["es", "de"];
export const isLocale = (v: unknown): v is Locale => v === "es" || v === "de";
export const localeOf = (v: unknown): Locale => (isLocale(v) ? v : "es");

export type UnitKind =
  | "bytes" | "gb" | "mb" | "ms" | "seconds" | "microusd" | "tokens" | "credits"
  | "messages" | "requests" | "calls" | "images" | "runs" | "users" | "sites" | "entities" | "contacts" | "orders" | "websites" | "rooms" | "count";

type Text = { es: string; de: string };
export interface MetricMeta {
  label: Text;
  help: Text;
  unit: UnitKind;
}

const m = (unit: UnitKind, es: string, de: string, helpEs: string, helpDe: string): MetricMeta => ({ unit, label: { es, de }, help: { es: helpEs, de: helpDe } });

const METRICS: Record<string, MetricMeta> = {
  "http.request": m("requests", "Peticiones al servidor", "Serverzugriffe", "Número de peticiones que recibe la plataforma (páginas, API y paneles).", "Anzahl der Anfragen an die Plattform (Seiten, API und Panels)."),
  "http.request.ms": m("ms", "Tiempo de servidor (peticiones)", "Serverzeit (Anfragen)", "Tiempo que el servidor emplea en atender las peticiones. Es tiempo de reloj, no de procesador: una cota superior.", "Zeit, die der Server für die Bearbeitung der Anfragen aufwendet. Wanduhrzeit, keine CPU-Zeit: eine Obergrenze."),
  "http.response.bytes": m("bytes", "Tráfico saliente", "Ausgehender Datenverkehr", "Datos que la plataforma envía a los navegadores (páginas, imágenes, descargas).", "Daten, die die Plattform an Browser sendet (Seiten, Bilder, Downloads)."),
  "job.run.ms": m("ms", "Tiempo de servidor (tareas)", "Serverzeit (Hintergrundaufgaben)", "Tiempo que emplean las tareas programadas y en segundo plano.", "Zeit, die geplante Aufgaben und Hintergrundprozesse benötigen."),
  "storage.write.bytes": m("bytes", "Almacenamiento escrito", "Geschriebener Speicher", "Ficheros guardados en el mes (imágenes, documentos, adjuntos). Solo mide lo escrito, no lo borrado.", "Im Monat gespeicherte Dateien (Bilder, Dokumente, Anhänge). Gemessen wird nur das Geschriebene, nicht das Gelöschte."),
  "email.sent": m("messages", "Correos enviados", "Versendete E-Mails", "Correos enviados por el servicio de correo de la plataforma.", "Über den E-Mail-Dienst der Plattform versendete E-Mails."),
  "email.own.sent": m("messages", "Correos por cuenta propia", "E-Mails über das eigene Konto", "Correos enviados con la cuenta propia de la empresa: se miden, pero no son coste de la plataforma.", "Mit dem eigenen Konto des Unternehmens versendete E-Mails: werden gemessen, sind aber keine Plattformkosten."),
  "data_export.bytes": m("bytes", "Datos exportados", "Exportierte Daten", "Volumen de las exportaciones de datos generadas.", "Volumen der erzeugten Datenexporte."),
  "data_export.runs": m("runs", "Exportaciones de datos", "Datenexporte", "Número de exportaciones de datos solicitadas.", "Anzahl der angeforderten Datenexporte."),
  "data_export.ms": m("ms", "Tiempo de exportaciones", "Zeit für Exporte", "Duración de la generación de las exportaciones.", "Dauer der Erzeugung der Exporte."),
  "llm.tokens.input": m("tokens", "IA: tokens de entrada", "KI: Eingabe-Tokens", "Texto que se envía al modelo de inteligencia artificial (una palabra son 1-2 tokens).", "An das KI-Modell gesendeter Text (ein Wort entspricht 1-2 Tokens)."),
  "llm.tokens.output": m("tokens", "IA: tokens de salida", "KI: Ausgabe-Tokens", "Texto que genera el modelo de inteligencia artificial.", "Vom KI-Modell erzeugter Text."),
  "llm.own.tokens": m("tokens", "IA con cuenta propia (tokens)", "KI mit eigenem Konto (Tokens)", "Tokens consumidos con la cuenta de IA propia: se miden, pero no son coste de la plataforma.", "Mit dem eigenen KI-Konto verbrauchte Tokens: werden gemessen, sind aber keine Plattformkosten."),
  "ai.credits": m("credits", "Créditos de Elephant IA", "Elephant-KI-Credits", "Créditos de las funciones de Elephant IA consumidos en el periodo.", "Im Zeitraum verbrauchte Credits der Elephant-KI-Funktionen."),
  "ai.image.generated": m("images", "IA: imágenes generadas", "KI: erzeugte Bilder", "Imágenes creadas con inteligencia artificial.", "Mit künstlicher Intelligenz erzeugte Bilder."),
  "ai.audio.seconds": m("seconds", "IA: audio transcrito", "KI: transkribiertes Audio", "Minutos de audio convertidos a texto.", "In Text umgewandelte Audiominuten."),
  "ext.vapi.seconds": m("seconds", "Voz IA: minutos de llamada", "Sprach-KI: Gesprächsminuten", "Minutos de conversación del asistente de voz, con la duración que devuelve el proveedor.", "Gesprächsminuten des Sprachassistenten, mit der vom Anbieter gemeldeten Dauer."),
  "ext.vapi.cost.measured_microusd": m("microusd", "Voz IA: coste devuelto por el proveedor", "Sprach-KI: vom Anbieter gemeldete Kosten", "Importe real que informa el proveedor de voz.", "Vom Sprachanbieter gemeldeter tatsächlicher Betrag."),
  "ext.vapi.cost.estimated_microusd": m("microusd", "Voz IA: coste estimado", "Sprach-KI: geschätzte Kosten", "Minutos por la tarifa pública de referencia: una estimación, no una factura.", "Minuten mal öffentlicher Referenztarif: eine Schätzung, keine Rechnung."),
  "ext.maps.cost.estimated_microusd": m("microusd", "Mapas: coste estimado", "Karten: geschätzte Kosten", "Llamadas a mapas por la tarifa pública de referencia: una estimación, no una factura.", "Kartenaufrufe mal öffentlicher Referenztarif: eine Schätzung, keine Rechnung."),
  "academy.delivery.bytes": m("bytes", "Contenido de formación servido", "Ausgelieferte Schulungsinhalte", "Datos del aula virtual entregados a quien abre un curso. Solo medición.", "An Teilnehmende ausgelieferte Daten des virtuellen Klassenraums. Nur Messung."),
  // Telefonía (Zadarma): las llamadas, minutos y SMS los paga la empresa al proveedor; aquí solo se miden
  "telephony.api.retries": m("calls", "Telefonía: reintentos de lectura", "Telefonie: Wiederholungen beim Lesen", "Lecturas al proveedor de telefonía que hubo que repetir.", "Lesezugriffe auf den Telefonieanbieter, die wiederholt werden mussten."),
  "telephony.webhook.events": m("count", "Telefonía: avisos recibidos", "Telefonie: empfangene Meldungen", "Avisos que el proveedor de telefonía envía a la plataforma (llamadas, estados).", "Meldungen, die der Telefonieanbieter an die Plattform sendet (Anrufe, Status)."),
  "telephony.webhook.duplicates": m("count", "Telefonía: avisos repetidos", "Telefonie: doppelte Meldungen", "Avisos repetidos del proveedor, descartados para no contar dos veces.", "Doppelte Meldungen des Anbieters, verworfen, um nichts doppelt zu zählen."),
  "telephony.calls.in": m("calls", "Llamadas entrantes", "Eingehende Anrufe", "Llamadas recibidas en los números de la empresa. Cantidad orientativa: se paga al proveedor.", "Auf den Nummern des Unternehmens eingegangene Anrufe. Richtwert: wird beim Anbieter bezahlt."),
  "telephony.calls.out": m("calls", "Llamadas salientes", "Ausgehende Anrufe", "Llamadas hechas desde los números de la empresa. Cantidad orientativa: se paga al proveedor.", "Von den Nummern des Unternehmens geführte Anrufe. Richtwert: wird beim Anbieter bezahlt."),
  "telephony.minutes.in": m("count", "Minutos entrantes", "Eingehende Minuten", "Minutos de las llamadas recibidas. Cantidad orientativa: se paga al proveedor.", "Minuten der eingegangenen Anrufe. Richtwert: wird beim Anbieter bezahlt."),
  "telephony.minutes.out": m("count", "Minutos salientes", "Ausgehende Minuten", "Minutos de las llamadas realizadas. Cantidad orientativa: se paga al proveedor.", "Minuten der geführten Anrufe. Richtwert: wird beim Anbieter bezahlt."),
  "telephony.sms.in": m("messages", "SMS recibidos", "Empfangene SMS", "SMS recibidos en los números de la empresa. Cantidad orientativa: se paga al proveedor.", "Auf den Nummern des Unternehmens empfangene SMS. Richtwert: wird beim Anbieter bezahlt."),
  "telephony.sms.out": m("messages", "SMS enviados", "Gesendete SMS", "SMS enviados desde los números de la empresa. Cantidad orientativa: se paga al proveedor.", "Von den Nummern des Unternehmens gesendete SMS. Richtwert: wird beim Anbieter bezahlt."),
  "telephony.numbers.ordered": m("count", "Números pedidos", "Bestellte Nummern", "Números de teléfono pedidos al proveedor. Cantidad orientativa: el coste lo cobra el proveedor.", "Beim Anbieter bestellte Telefonnummern. Richtwert: die Kosten stellt der Anbieter in Rechnung."),
  // Límites de negocio (cantidades totales, no consumo acumulado)
  users: m("users", "Usuarios", "Benutzer", "Personas con acceso al panel de la empresa.", "Personen mit Zugang zum Panel des Unternehmens."),
  sites: m("sites", "Sedes", "Standorte", "Sedes (centros de trabajo) dadas de alta.", "Angelegte Standorte (Betriebsstätten)."),
  fiscal_entities: m("entities", "Entidades fiscales", "Steuerliche Einheiten", "Entidades con datos fiscales propios para facturar.", "Einheiten mit eigenen Steuerdaten für die Rechnungsstellung."),
  storage_gb: m("gb", "Almacenamiento", "Speicherplatz", "Espacio ocupado por imágenes, documentos y adjuntos (no incluye la formación).", "Von Bildern, Dokumenten und Anhängen belegter Platz (ohne Schulungen)."),
  learning_storage_gb: m("gb", "Almacenamiento de formación", "Speicherplatz für Schulungen", "Espacio de los vídeos, audios y PDF educativos.", "Platz für Lehrvideos, Audiodateien und PDFs."),
  media_file_mb: m("mb", "Tamaño máximo por imagen", "Maximale Bildgröße", "Peso máximo de cada imagen que se sube.", "Maximale Dateigröße je hochgeladenem Bild."),
  contacts: m("contacts", "Contactos", "Kontakte", "Contactos dados de alta en el CRM de la empresa.", "Im CRM des Unternehmens angelegte Kontakte."),
  orders_month: m("orders", "Pedidos al mes", "Bestellungen pro Monat", "Pedidos recibidos en el mes natural. Solo avisa: nunca se bloquea un pedido.", "Im Kalendermonat eingegangene Bestellungen. Warnt nur: eine Bestellung wird nie blockiert."),
  websites: m("websites", "Webs gestionadas", "Verwaltete Websites", "Sitios web gestionados por el equipo.", "Vom Team verwaltete Websites."),
  rooms: m("rooms", "Habitaciones", "Zimmer", "Habitaciones del módulo hotelero.", "Zimmer des Hotelmoduls."),
};

const PROVIDER_NAMES: Record<string, string> = { ghl: "GoHighLevel", vapi: "Vapi", maps: "Google Maps", brevo: "Brevo", veturis: "Veturis", zadarma: "Zadarma" };

/** Nombre y ayuda de una métrica en el idioma pedido. Una métrica desconocida nunca enseña su identificador técnico. */
export function metricMeta(metric: string, lang: Locale): { key: string; label: string; help: string; unit: UnitKind; known: boolean } {
  const hit = METRICS[metric];
  if (hit) return { key: metric, label: hit.label[lang], help: hit.help[lang], unit: hit.unit, known: true };
  const ext = /^ext\.([a-z0-9_-]+)\.(calls|errors|ms)$/.exec(metric);
  if (ext) {
    const p = PROVIDER_NAMES[ext[1]] ?? (lang === "de" ? "Dienst" : "servicio");
    const t = {
      calls: { es: `Llamadas a ${p}`, de: `Aufrufe an ${p}`, hEs: "Llamadas salientes a la integración externa.", hDe: "Ausgehende Aufrufe an die externe Integration.", unit: "calls" as UnitKind },
      errors: { es: `Errores de ${p}`, de: `Fehler bei ${p}`, hEs: "Llamadas a la integración que han fallado (red o respuesta de error).", hDe: "Fehlgeschlagene Aufrufe der Integration (Netzwerk oder Fehlerantwort).", unit: "calls" as UnitKind },
      ms: { es: `Tiempo de respuesta de ${p}`, de: `Antwortzeit von ${p}`, hEs: "Tiempo acumulado de espera a la integración.", hDe: "Summierte Wartezeit auf die Integration.", unit: "ms" as UnitKind },
    }[ext[2] as "calls" | "errors" | "ms"];
    return { key: metric, label: lang === "de" ? t.de : t.es, help: lang === "de" ? t.hDe : t.hEs, unit: t.unit, known: true };
  }
  return { key: metric, label: lang === "de" ? "Weitere gemessene Ressource" : "Otro recurso medido", help: lang === "de" ? "Ressource ohne eigene Beschreibung." : "Recurso medido sin descripción propia.", unit: "count", known: false };
}

export const AREA_TEXT: Record<string, { label: Text; help: Text; providerLabel: Text }> = {
  plataforma: { label: { es: "Plataforma (tráfico y servidor)", de: "Plattform (Datenverkehr und Server)" }, help: { es: "Servidor y tráfico de red que consume la empresa.", de: "Server und Netzwerkverkehr, die das Unternehmen verbraucht." }, providerLabel: { es: "Railway", de: "Railway" } },
  comunicaciones: { label: { es: "Comunicaciones (correo)", de: "Kommunikation (E-Mail)" }, help: { es: "Correos enviados desde la plataforma.", de: "Von der Plattform versendete E-Mails." }, providerLabel: { es: "Postmark", de: "Postmark" } },
  ia: { label: { es: "Inteligencia artificial", de: "Künstliche Intelligenz" }, help: { es: "Texto, imágenes y audio generados o transcritos con IA.", de: "Mit KI erzeugte oder transkribierte Texte, Bilder und Audio." }, providerLabel: { es: "OpenAI", de: "OpenAI" } },
  voz: { label: { es: "Voz y telefonía IA", de: "Sprach-KI und Telefonie" }, help: { es: "Asistente de voz por teléfono.", de: "Sprachassistent am Telefon." }, providerLabel: { es: "Vapi", de: "Vapi" } },
  mapas: { label: { es: "Mapas", de: "Karten" }, help: { es: "Llamadas a servicios de mapas.", de: "Aufrufe von Kartendiensten." }, providerLabel: { es: "Google Maps", de: "Google Maps" } },
  integraciones: { label: { es: "Otras integraciones", de: "Weitere Integrationen" }, help: { es: "Resto de servicios externos medidos.", de: "Übrige gemessene externe Dienste." }, providerLabel: { es: "Otros proveedores", de: "Weitere Anbieter" } },
};
export const areaText = (area: string, lang: Locale) => {
  const a = AREA_TEXT[area];
  return { label: a?.label[lang] ?? area, help: a?.help[lang] ?? "", providerLabel: a?.providerLabel[lang] ?? area };
};

/** Textos de las alertas y los correos de consumo, por idioma. */
export const ALERT_TEXT = {
  es: {
    total: "Total de la empresa",
    budgetExceeded: (label: string, pct: number) => `${label}: presupuesto superado (${pct} %)`,
    budgetNear: (label: string, pct: number) => `${label}: cerca del presupuesto (${pct} %)`,
    limitNear: (label: string, pct: number) => `${label}: al ${pct} % de su límite`,
    limitReached: (label: string) => `${label}: límite alcanzado`,
    subjectBudgetExceeded: (company: string, label: string) => `[${company}] Presupuesto superado: ${label}`,
    subjectBudgetNear: (company: string, label: string) => `[${company}] Cerca del presupuesto: ${label}`,
    subjectLimitNear: (company: string, label: string) => `[${company}] Consumo cerca del límite: ${label}`,
    subjectLimitReached: (company: string, label: string) => `[${company}] Límite alcanzado: ${label}`,
    greeting: (name: string) => `Hola ${name},`,
    bodyBudget: (label: string, spent: string, budget: string, pct: number, period: string) => `El gasto de «${label}» en ${period} es de ${spent} sobre un presupuesto de ${budget} (${pct} %).`,
    bodyLimit: (label: string, used: string, limit: string, pct: number) => `El consumo de «${label}» es ${used} de un límite de ${limit} (${pct} %).`,
    footer: "Un presupuesto solo informa y avisa: no corta el servicio. Puedes cambiar estos avisos en Mi Big Elephant → Mis recursos → Avisos.",
    nobody: "equipo",
  },
  de: {
    total: "Gesamtes Unternehmen",
    budgetExceeded: (label: string, pct: number) => `${label}: Budget überschritten (${pct} %)`,
    budgetNear: (label: string, pct: number) => `${label}: nahe am Budget (${pct} %)`,
    limitNear: (label: string, pct: number) => `${label}: bei ${pct} % des Limits`,
    limitReached: (label: string) => `${label}: Limit erreicht`,
    subjectBudgetExceeded: (company: string, label: string) => `[${company}] Budget überschritten: ${label}`,
    subjectBudgetNear: (company: string, label: string) => `[${company}] Nahe am Budget: ${label}`,
    subjectLimitNear: (company: string, label: string) => `[${company}] Verbrauch nahe am Limit: ${label}`,
    subjectLimitReached: (company: string, label: string) => `[${company}] Limit erreicht: ${label}`,
    greeting: (name: string) => `Hallo ${name},`,
    bodyBudget: (label: string, spent: string, budget: string, pct: number, period: string) => `Die Ausgaben für «${label}» betragen in ${period} ${spent} bei einem Budget von ${budget} (${pct} %).`,
    bodyLimit: (label: string, used: string, limit: string, pct: number) => `Der Verbrauch von «${label}» beträgt ${used} bei einem Limit von ${limit} (${pct} %).`,
    footer: "Ein Budget informiert und warnt nur: Der Dienst wird nicht abgeschaltet. Diese Hinweise lassen sich unter Mi Big Elephant → Mis recursos → Hinweise ändern.",
    nobody: "Team",
  },
} as const;

const NUMBER_LOCALE: Record<Locale, string> = { es: "es-ES", de: "de-DE" };
const COUNT_NOUN: Partial<Record<UnitKind, Text>> = {
  tokens: { es: "tokens", de: "Tokens" }, credits: { es: "créditos", de: "Credits" }, messages: { es: "correos", de: "E-Mails" }, requests: { es: "peticiones", de: "Anfragen" },
  calls: { es: "llamadas", de: "Aufrufe" }, images: { es: "imágenes", de: "Bilder" }, runs: { es: "exportaciones", de: "Exporte" }, users: { es: "usuarios", de: "Benutzer" },
  sites: { es: "sedes", de: "Standorte" }, entities: { es: "entidades", de: "Einheiten" }, contacts: { es: "contactos", de: "Kontakte" }, orders: { es: "pedidos", de: "Bestellungen" },
  websites: { es: "webs", de: "Websites" }, rooms: { es: "habitaciones", de: "Zimmer" },
};

/** Nombre del tipo de unidad para recuentos («mensajes», «tokens»…); vacío si la unidad es de medida (GB, minutos…). */
export const unitNoun = (kind: UnitKind, lang: Locale): string => COUNT_NOUN[kind]?.[lang] ?? "";

/** Cantidad CRUDA → texto con la unidad adecuada y el formato del idioma (bytes → MB/GB, ms → min/h, segundos → min, micro-USD → USD). */
export function formatQuantity(kind: UnitKind, raw: number, lang: Locale): string {
  const loc = NUMBER_LOCALE[lang];
  const n = (v: number, max = 2) => new Intl.NumberFormat(loc, { maximumFractionDigits: max }).format(v);
  switch (kind) {
    case "bytes": return raw >= 1e9 ? `${n(raw / 1e9)} GB` : `${n(raw / 1e6)} MB`;
    case "gb": return `${n(raw)} GB`;
    case "mb": return `${n(raw)} MB`;
    case "ms": return raw >= 3_600_000 ? `${n(raw / 3_600_000)} ${lang === "de" ? "Std." : "h"}` : `${n(raw / 60_000)} min`;
    case "seconds": return `${n(raw / 60)} min`;
    case "microusd": return `${n(raw / 1e6)} USD`;
    default: return `${n(raw, 0)} ${unitNoun(kind, lang)}`.trim();
  }
}

export const formatEuros = (cents: number, lang: Locale): string => new Intl.NumberFormat(NUMBER_LOCALE[lang], { style: "currency", currency: "EUR" }).format(cents / 100);
