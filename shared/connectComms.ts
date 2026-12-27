/**
 * Elephant Connect · familia «Comunicaciones»: FUENTE DE VERDAD COMERCIAL (decisión de Dirección del 25/12/2026).
 *
 * Tres productos independientes. Contratar uno NO activa ninguno de los otros dos:
 *
 *  - Elephant Voice          → centralita telefónica virtual (internamente «Elephant Phone»).
 *  - Elephant Reception AI   → recepcionista virtual de voz con IA sobre Vapi (internamente voice, voice-ai).
 *  - Elephant WhatsApp AI    → WhatsApp Business con bandeja compartida e IA propia (Meta + Elephant IA).
 *
 * Este módulo NO cambia identificadores técnicos (claves de producto, capacidades, SKU, Prices de Stripe, rutas): los
 * recoge en `COMMS_IDENTITY` para que haya una sola correspondencia entre nombre comercial y nombre interno. Tampoco
 * contiene precios: los importes salen siempre del catálogo (`item.prices` / `item.monthly`).
 *
 * Los textos están escritos aquí, en español, con su alemán al lado (`t(es, de)`): la tabla `ES_TO_DE` se rellena sola, de
 * modo que el cliente traduce con `commsText(es, locale)` sin que español y alemán puedan separarse.
 *
 * Regla editorial: solo se anuncia lo que existe y está en production. Lo que está en desarrollo, en piloto o sin
 * verificar se dice como tal («en preparación») o no se dice. Ninguna cifra interna de Big Elephant (números, créditos,
 * minutos de nuestra cuenta) se presenta como condición comercial.
 */
import type { Locale } from "./i18n/core";
import { AI_INCLUDED_CREDITS } from "./aiCredits";

// ── Traducción ES → DE ───────────────────────────────────────────────────────

const ES_TO_DE = new Map<string, string>();
/** Registra un texto español con su alemán y devuelve el español (el servidor siempre envía español). */
function t(es: string, de: string): string {
  ES_TO_DE.set(es, de);
  return es;
}
/** Registro de textos de otros módulos de esta fuente (p. ej. shared/connectPack.ts): mismo diccionario ES→DE. */
export const commsT = t;
/** Texto en el idioma pedido; sin traducción, el propio texto en español. */
export function commsText(es: string, locale: Locale): string {
  return locale === "de" ? (ES_TO_DE.get(es) ?? es) : es;
}

// ── Identidad y correspondencias ─────────────────────────────────────────────

export const VOICE_KEY = "connect-voice";
export const RECEPTION_KEY = "connect-reception-ai";
export const WHATSAPP_KEY = "connect-whatsapp-ai";
/** Clave histórica de la centralita: es el MISMO producto comercial que Elephant Voice (se conserva por compatibilidad). */
export const PHONE_ALIAS_KEY = "connect-phone";

export type CommsKey = typeof VOICE_KEY | typeof RECEPTION_KEY | typeof WHATSAPP_KEY;
export const COMMS_KEYS: readonly CommsKey[] = [VOICE_KEY, RECEPTION_KEY, WHATSAPP_KEY];
export const isCommsKey = (key: string): key is CommsKey => (COMMS_KEYS as readonly string[]).includes(key);

export interface CommsIdentity {
  /** Clave del catálogo (= slug del marketplace). */
  key: CommsKey;
  /** Nombre comercial definitivo. */
  name: string;
  /** Ruta de la ficha en el panel. */
  route: string;
  /** Capacidades que concede la licencia de este producto (identificadores técnicos vigentes, NO se renombran). */
  grants: readonly string[];
  /** Otras capacidades que, por compatibilidad con licencias históricas, abren también sus pantallas. */
  alsoOpenedBy: readonly string[];
  /** Nombres internos con los que aparece en código, documentación y conversaciones de equipo. */
  internalNames: readonly string[];
  /** Proveedor de infraestructura actual. */
  provider: string;
  /** Pantalla principal una vez contratado (la de «Abrir módulo»). */
  openPath: string;
  /** Pantalla de configuración, para «Completar configuración». */
  setupPath: string;
}

export const COMMS_IDENTITY: Readonly<Record<CommsKey, CommsIdentity>> = {
  [VOICE_KEY]: {
    key: VOICE_KEY,
    name: "Elephant Voice",
    route: `/admin/ampliar/${VOICE_KEY}`,
    grants: ["phone"],
    alsoOpenedBy: ["voice-ai"],
    internalNames: ["Elephant Phone", "connect-phone", "phone", "centralita", "zadarma"],
    provider: "Zadarma",
    openPath: "/admin/atencion-comercial/centralita",
    setupPath: "/admin/atencion-comercial/telefonia/configurar",
  },
  [RECEPTION_KEY]: {
    key: RECEPTION_KEY,
    name: "Elephant Reception AI",
    route: `/admin/ampliar/${RECEPTION_KEY}`,
    grants: ["reception-ai"],
    alsoOpenedBy: ["voice-ai"],
    internalNames: ["Voice IA", "voice-ai", "Llamadas IA", "agente IA", "recepcionista IA", "receptionAi"],
    provider: "Vapi",
    openPath: "/admin/atencion-comercial/recepcionista",
    setupPath: "/admin/atencion-comercial/agente-ia/puesta-en-marcha",
  },
  [WHATSAPP_KEY]: {
    key: WHATSAPP_KEY,
    name: "Elephant WhatsApp AI",
    route: `/admin/ampliar/${WHATSAPP_KEY}`,
    grants: ["whatsapp-ai"],
    alsoOpenedBy: [],
    internalNames: ["whatsapp-ai", "whatsapp-business", "whatsappCloud", "ghlInbox"],
    provider: "Meta (WhatsApp Cloud API)",
    openPath: "/admin/atencion-comercial/whatsapp-business",
    setupPath: "/admin/atencion-comercial/whatsapp-business",
  },
};

/** Ruta de la ficha de un producto (relativa: nunca un dominio fijo). */
export const commsRoute = (key: string): string => `/admin/ampliar/${encodeURIComponent(key)}`;

// ── Contenido de las fichas ──────────────────────────────────────────────────

export interface CommsFaq {
  q: string;
  a: string;
}
export interface CommsStep {
  title: string;
  text: string;
}
export interface CommsContent {
  tagline: string;
  description: string;
  headline: string;
  valueProposition: string;
  longDescription: string;
  problem: string;
  forWho: string;
  benefits: string[];
  howItWorks: CommsStep[];
  includes: string[];
  excludes: string[];
  coreIntegration: string[];
  integrations: string[];
  requirements: string[];
  /** Costes que NO cobra Big Elephant, explicados por separado. */
  thirdPartyCosts: string;
  example: string;
  faq: CommsFaq[];
  terms: { activation: string };
}

const VOICE: CommsContent = {
  tagline: t("Toda la telefonía de tu empresa, en un solo lugar.", "Die gesamte Telefonie deines Unternehmens an einem Ort."),
  description: t(
    "Centralita telefónica virtual: gestiona tus números, tus extensiones y el historial de llamadas desde Elephant Core, y atiende desde el navegador.",
    "Virtuelle Telefonanlage: Verwalte deine Rufnummern, Nebenstellen und den Anrufverlauf in Elephant Core und telefoniere direkt im Browser.",
  ),
  headline: t("Toda la telefonía de tu empresa, en un solo lugar.", "Die gesamte Telefonie deines Unternehmens an einem Ort."),
  valueProposition: t(
    "Convierte tu ordenador en un teléfono profesional y organiza la atención telefónica de tu empresa desde Elephant Core. Gestiona tus números, reparte las llamadas entre tu equipo y consulta el historial de cada conversación en el mismo entorno en el que trabajas.",
    "Mach deinen Computer zu einem professionellen Telefon und organisiere die Telefonie deines Unternehmens in Elephant Core. Verwalte deine Rufnummern, verteile Anrufe im Team und sieh dir den Verlauf jedes Gesprächs in derselben Umgebung an, in der du arbeitest.",
  ),
  longDescription: t(
    "Elephant Voice es la centralita telefónica virtual de Big Elephant. Se apoya en tu propia cuenta con un proveedor de telefonía (hoy, Zadarma) y la integra con tu panel: números, extensiones, teléfono en el navegador, historial de llamadas y consumo. No incluye una recepcionista de inteligencia artificial: si la quieres, se complementa con Elephant Reception AI.",
    "Elephant Voice ist die virtuelle Telefonanlage von Big Elephant. Sie nutzt dein eigenes Konto bei einem Telefonieanbieter (derzeit Zadarma) und bindet es in dein Panel ein: Rufnummern, Nebenstellen, Telefon im Browser, Anrufverlauf und Verbrauch. Eine KI-Rezeptionistin ist nicht enthalten: Wenn du sie möchtest, ergänzt du Elephant Reception AI.",
  ),
  problem: t(
    "Los números, las extensiones y las llamadas viven en herramientas separadas, y nadie sabe con claridad quién ha llamado ni quién lo ha atendido.",
    "Rufnummern, Nebenstellen und Anrufe liegen in getrennten Werkzeugen, und niemand weiß genau, wer angerufen hat und wer den Anruf angenommen hat.",
  ),
  forWho: t("Empresas que quieren una centralita en la nube para su equipo, integrada con su panel.", "Unternehmen, die eine Cloud-Telefonanlage für ihr Team wollen, integriert in ihr Panel."),
  benefits: [
    t("Atiende en equipo: cada persona con su extensión", "Im Team telefonieren: jede Person mit ihrer Nebenstelle"),
    t("Atiende desde el navegador, sin teléfonos físicos obligatorios", "Telefoniere im Browser, ohne zwingend Tischtelefone zu brauchen"),
    t("Historial de llamadas siempre a mano, con su consumo", "Anrufverlauf immer griffbereit, samt Verbrauch"),
    t("Puedes sumar una recepcionista virtual cuando tu equipo no pueda contestar", "Du kannst eine virtuelle Rezeptionistin ergänzen, wenn dein Team nicht abheben kann"),
  ],
  howItWorks: [
    { title: t("Conecta tu cuenta de telefonía", "Verbinde dein Telefoniekonto"), text: t("Usas tu propia cuenta con el proveedor de telefonía y la conectas desde el asistente del panel.", "Du nutzt dein eigenes Konto beim Telefonieanbieter und verbindest es mit dem Assistenten im Panel.") },
    { title: t("Revisa tus números y extensiones", "Prüfe Rufnummern und Nebenstellen"), text: t("Consulta tus números y qué extensión tiene cada persona, y cómo se reparten hoy las llamadas.", "Sieh dir deine Rufnummern an, welche Nebenstelle wer hat und wie Anrufe derzeit verteilt werden.") },
    { title: t("Atiende desde el navegador", "Telefoniere im Browser"), text: t("Tu equipo llama y contesta desde el teléfono web del panel.", "Dein Team telefoniert und nimmt Anrufe über das Webtelefon im Panel an.") },
    { title: t("Consulta el historial", "Sieh dir den Verlauf an"), text: t("Cada llamada queda registrada, con su duración y su consumo.", "Jeder Anruf wird mit Dauer und Verbrauch festgehalten.") },
  ],
  includes: [
    t("Centralita virtual en la nube con una extensión por persona", "Virtuelle Cloud-Telefonanlage mit einer Nebenstelle pro Person"),
    t("Consulta de las extensiones y de los números de tu centralita", "Einsicht in Nebenstellen und Rufnummern deiner Telefonanlage"),
    t("Teléfono web: llamar y contestar desde el navegador", "Webtelefon: im Browser anrufen und Anrufe annehmen"),
    t("Historial de llamadas con duración y estado", "Anrufverlauf mit Dauer und Status"),
    t("Reparto actual de llamadas consultable en el panel (solo lectura)", "Aktuelle Anrufverteilung im Panel einsehbar (nur Lesen)"),
    t("Enlace a la grabación cuando tu proveedor la ofrece", "Link zur Aufzeichnung, wenn dein Anbieter sie anbietet"),
    t("Medición del consumo de llamadas", "Messung des Anrufverbrauchs"),
    t("Llamadas perdidas con devolución pendiente y su seguimiento en el puesto de trabajo del panel", "Verpasste Anrufe mit offenem Rückruf und deren Nachverfolgung am Arbeitsplatz im Panel"),
    t("Contactos del CRM vinculados a cada llamada y aviso de llamada entrante en el panel", "CRM-Kontakte zu jedem Anruf und Hinweis auf eingehende Anrufe im Panel"),
    t("Continúa la conversación por WhatsApp: desde el historial de llamadas, tu empleado puede abrir la conversación de WhatsApp con ese contacto. Requiere Elephant WhatsApp AI y una configuración compatible; no se envía ningún mensaje automáticamente", "Setze die Unterhaltung per WhatsApp fort: Aus dem Anrufverlauf kann dein Mitarbeiter die WhatsApp-Unterhaltung mit diesem Kontakt öffnen. Erfordert Elephant WhatsApp AI und eine kompatible Konfiguration; es wird keine Nachricht automatisch gesendet"),
  ],
  excludes: [
    t("Recepcionista de inteligencia artificial (es un módulo aparte: Elephant Reception AI)", "KI-Rezeptionistin (separates Modul: Elephant Reception AI)"),
    t("Numeración, minutos y SMS: los factura tu proveedor de telefonía", "Rufnummern, Minuten und SMS: Sie werden von deinem Telefonieanbieter abgerechnet"),
    t("Cambios de horarios, festivos y reparto aplicados en el proveedor: por ahora se hacen en el panel de tu proveedor", "Änderungen an Zeiten, Feiertagen und Verteilung beim Anbieter: Sie werden derzeit im Panel deines Anbieters vorgenommen"),
    t("Transferencias, retención de llamadas y llamar con un clic desde el CRM", "Weiterleitungen, Halten von Anrufen und Anrufe per Klick aus dem CRM"),
    t("Grabación automática de todas las llamadas", "Automatische Aufzeichnung aller Anrufe"),
  ],
  coreIntegration: [
    t("Entrada «Centralita» y «Telefonía» en el menú de atención comercial", "Einträge „Telefonanlage“ und „Telefonie“ im Menü Kundenbetreuung"),
    t("Los números y las llamadas se muestran junto al resto de tu panel", "Rufnummern und Anrufe erscheinen neben dem Rest deines Panels"),
    t("Se puede complementar con Elephant Reception AI y Elephant WhatsApp AI", "Lässt sich mit Elephant Reception AI und Elephant WhatsApp AI ergänzen"),
  ],
  integrations: [t("Zadarma (proveedor de telefonía, con tu propia cuenta)", "Zadarma (Telefonieanbieter, mit deinem eigenen Konto)")],
  requirements: [
    t("Una cuenta propia en el proveedor de telefonía (hoy, Zadarma).", "Ein eigenes Konto beim Telefonieanbieter (derzeit Zadarma)."),
    t("Un número: puedes contratar numeración con el proveedor o usar un número compatible. No todos los números existentes pueden conectarse directamente: confírmalo con tu proveedor.", "Eine Rufnummer: Du kannst beim Anbieter Nummern buchen oder eine kompatible Nummer nutzen. Nicht jede bestehende Nummer lässt sich direkt anbinden: Kläre das mit deinem Anbieter."),
    t("Un ordenador con navegador, auriculares y micrófono para atender desde el panel.", "Ein Computer mit Browser, Headset und Mikrofon, um im Panel zu telefonieren."),
  ],
  thirdPartyCosts: t(
    "Aparte de la cuota mensual de Elephant Voice (más IVA), el proveedor de telefonía te factura directamente la numeración, los minutos y los SMS según su tarifa.",
    "Zusätzlich zur Monatsgebühr für Elephant Voice (zzgl. MwSt.) berechnet dir der Telefonieanbieter Rufnummern, Minuten und SMS direkt nach seinem Tarif.",
  ),
  example: t(
    "Un cliente llama a tu empresa. La llamada se distribuye entre las personas configuradas para atenderla. Desde el panel puedes consultar quién ha llamado y revisar el historial.",
    "Ein Kunde ruft dein Unternehmen an. Der Anruf wird auf die dafür eingerichteten Personen verteilt. Im Panel siehst du, wer angerufen hat, und prüfst den Verlauf.",
  ),
  faq: [
    {
      q: t("¿Puedo utilizar mi número actual?", "Kann ich meine bisherige Nummer weiterverwenden?"),
      a: t("Depende de tu operador y del proveedor de telefonía: no todos los números existentes pueden conectarse directamente. Si no es posible, puedes contratar un número nuevo con el proveedor. Confírmalo con él antes de empezar.", "Das hängt von deinem Betreiber und vom Telefonieanbieter ab: Nicht jede bestehende Nummer lässt sich direkt anbinden. Falls das nicht geht, kannst du beim Anbieter eine neue Nummer buchen. Kläre das vorab mit ihm."),
    },
    { q: t("¿Necesito comprar teléfonos físicos?", "Muss ich Tischtelefone kaufen?"), a: t("No es obligatorio: puedes atender desde el teléfono web del panel con auriculares y micrófono.", "Nein, das ist nicht zwingend: Du kannst über das Webtelefon im Panel mit Headset und Mikrofon telefonieren.") },
    { q: t("¿Puedo atender desde el ordenador?", "Kann ich vom Computer aus telefonieren?"), a: t("Sí, con el teléfono web de Elephant Core, desde el navegador.", "Ja, mit dem Webtelefon von Elephant Core direkt im Browser.") },
    { q: t("¿Puedo utilizarlo desde el móvil?", "Kann ich es vom Handy aus nutzen?"), a: t("La atención se hace desde el navegador. El uso con otros dispositivos depende de las aplicaciones compatibles de tu proveedor de telefonía: consúltalo con él.", "Die Annahme erfolgt im Browser. Die Nutzung mit anderen Geräten hängt von den kompatiblen Apps deines Telefonieanbieters ab: Frag ihn danach.") },
    { q: t("¿Pueden atender varios empleados?", "Können mehrere Mitarbeitende Anrufe annehmen?"), a: t("Sí. Cada persona tiene su extensión y las llamadas se reparten entre las que configures.", "Ja. Jede Person hat eine eigene Nebenstelle, und die Anrufe werden auf die von dir festgelegten Personen verteilt.") },
    { q: t("¿Qué ocurre si nadie contesta?", "Was passiert, wenn niemand abhebt?"), a: t("Lo define el reparto de la centralita (por ejemplo, un buzón o un destino alternativo). Los cambios de horarios y de reparto se aplican por ahora en el panel de tu proveedor. Si quieres que alguien atienda esas llamadas, puedes añadir Elephant Reception AI.", "Das legt die Verteilung der Telefonanlage fest (zum Beispiel eine Mailbox oder ein alternatives Ziel). Änderungen an Zeiten und Verteilung nimmst du derzeit im Panel deines Anbieters vor. Wenn jemand diese Anrufe beantworten soll, kannst du Elephant Reception AI ergänzen.") },
    { q: t("¿Incluye una recepcionista de inteligencia artificial?", "Ist eine KI-Rezeptionistin enthalten?"), a: t("No. Es un módulo independiente, Elephant Reception AI, que puedes contratar si lo necesitas.", "Nein. Das ist ein eigenständiges Modul, Elephant Reception AI, das du bei Bedarf dazubuchen kannst.") },
    { q: t("¿Cuánto cuestan las llamadas?", "Was kosten die Anrufe?"), a: t("Las llamadas, la numeración y los SMS los cobra tu proveedor de telefonía según su tarifa, directamente a ti. Elephant Voice añade su cuota mensual, que se muestra en la columna de contratación.", "Anrufe, Rufnummern und SMS berechnet dir dein Telefonieanbieter nach seinem Tarif direkt. Elephant Voice kommt mit seiner Monatsgebühr hinzu, die du in der Spalte zur Buchung siehst.") },
    { q: t("¿Qué necesito para empezar?", "Was brauche ich für den Start?"), a: t("Una cuenta con el proveedor de telefonía, un número y un ordenador con navegador y auriculares. Después, conectas la cuenta con el asistente del panel.", "Ein Konto beim Telefonieanbieter, eine Rufnummer und einen Computer mit Browser und Headset. Danach verbindest du das Konto mit dem Assistenten im Panel.") },
  ],
  terms: { activation: t("Tras contratarlo, conectas tu cuenta de telefonía con el asistente del panel.", "Nach der Buchung verbindest du dein Telefoniekonto mit dem Assistenten im Panel.") },
};

const RECEPTION: CommsContent = {
  tagline: t("Una recepcionista virtual que conoce tu empresa.", "Eine virtuelle Rezeptionistin, die dein Unternehmen kennt."),
  description: t(
    "Asistente de inteligencia artificial que atiende llamadas con conversaciones naturales y recoge lo que necesita tu equipo para el seguimiento.",
    "KI-Assistentin, die Anrufe in natürlichen Gesprächen annimmt und aufnimmt, was dein Team für die Nachverfolgung braucht.",
  ),
  headline: t("Una recepcionista virtual que conoce tu empresa.", "Eine virtuelle Rezeptionistin, die dein Unternehmen kennt."),
  valueProposition: t(
    "Incorpora a tu negocio una asistente de inteligencia artificial capaz de mantener conversaciones naturales por teléfono, responder consultas sobre tus productos y servicios, identificar las necesidades de cada cliente y recoger información para que tu equipo pueda continuar la atención.",
    "Hol dir eine KI-Assistentin in dein Unternehmen, die am Telefon natürliche Gespräche führt, Fragen zu deinen Produkten und Leistungen beantwortet, die Anliegen jeder Kundin und jedes Kunden erkennt und Informationen aufnimmt, damit dein Team die Betreuung fortsetzen kann.",
  ),
  longDescription: t(
    "Elephant Reception AI es la recepcionista virtual de voz de Big Elephant. Funciona con la cuenta de Vapi de tu empresa, que creas y controlas tú. Nos encargamos de acompañarte en la configuración de tu recepcionista virtual y su integración con Elephant Core. Actualmente necesitas una cuenta propia de Vapi para el servicio de voz: Big Elephant factura la licencia del módulo y Vapi factura directamente los consumos de tu cuenta. Es un módulo independiente: no necesitas Elephant Voice para contratarlo, aunque sí una configuración de telefonía compatible para recibir llamadas reales.",
    "Elephant Reception AI ist die virtuelle Sprach-Rezeptionistin von Big Elephant. Sie arbeitet mit dem Vapi-Konto deines Unternehmens, das du selbst anlegst und kontrollierst. Wir begleiten dich bei der Einrichtung deiner virtuellen Rezeptionistin und ihrer Anbindung an Elephant Core. Derzeit brauchst du ein eigenes Vapi-Konto für den Sprachdienst: Big Elephant stellt die Lizenz des Moduls in Rechnung, Vapi berechnet die Verbräuche direkt deinem Konto. Es ist ein eigenständiges Modul: Du brauchst Elephant Voice nicht, um es zu buchen, wohl aber eine kompatible Telefoniekonfiguration, um echte Anrufe zu empfangen.",
  ),
  problem: t(
    "Cuando tu equipo está ocupado o fuera de horario, quien llama se encuentra con un tono sin respuesta y la oportunidad se enfría.",
    "Wenn dein Team beschäftigt oder außerhalb der Geschäftszeiten ist, hört die anrufende Person nur ein Freizeichen, und die Gelegenheit kühlt ab.",
  ),
  forWho: t("Negocios con consultas y reservas por teléfono que quieren no perder la información de cada llamada.", "Unternehmen mit Anfragen und Reservierungen per Telefon, die keine Information aus Anrufen verlieren wollen."),
  benefits: [
    t("Una asistente de voz con IA conectada a tu propia cuenta de Vapi", "Eine KI-Sprachassistentin, verbunden mit deinem eigenen Vapi-Konto"),
    t("Conversaciones naturales por voz que recogen el motivo de la llamada y los datos de contacto", "Natürliche Sprachgespräche, die Anrufgrund und Kontaktdaten aufnehmen"),
    t("Solicitudes de devolución de llamada listas para tu equipo", "Rückrufwünsche, die für dein Team bereitstehen"),
    t("Puedes probarla desde el navegador antes de usarla con clientes", "Du kannst sie im Browser testen, bevor Kunden sie nutzen"),
  ],
  howItWorks: [
    { title: t("Conecta tu cuenta de Vapi", "Verbinde dein Vapi-Konto"), text: t("Introduces la clave de tu propia cuenta de Vapi en el asistente de puesta en marcha.", "Du hinterlegst den Schlüssel deines eigenen Vapi-Kontos im Einrichtungsassistenten.") },
    { title: t("Crea a tu asistente", "Lege deine Assistentin an"), text: t("El asistente de puesta en marcha crea (o reutiliza) la asistente en tu cuenta de Vapi.", "Der Einrichtungsassistent legt die Assistentin in deinem Vapi-Konto an (oder verwendet eine vorhandene).") },
    { title: t("Pruébala por voz", "Teste sie per Sprache"), text: t("Habla con ella desde el navegador antes de usarla con clientes.", "Sprich im Browser mit ihr, bevor Kunden sie nutzen.") },
    { title: t("Consulta las conversaciones", "Sieh dir die Gespräche an"), text: t("En el panel ves el historial de conversaciones, con su duración y su fin.", "Im Panel siehst du den Gesprächsverlauf, mit Dauer und Ende.") },
  ],
  includes: [
    t("Conexión con tu propia cuenta de Vapi, con la clave guardada cifrada", "Anbindung an dein eigenes Vapi-Konto, Schlüssel verschlüsselt gespeichert"),
    t("Asistente de voz con IA creada (o reutilizada) desde el panel", "KI-Sprachassistentin, vom Panel aus angelegt (oder wiederverwendet)"),
    t("Prueba por voz desde el navegador", "Sprachtest im Browser"),
    t("Historial de conversaciones con duración y fin", "Gesprächsverlauf mit Dauer und Ende"),
    t("En validación: resultado de cada conversación (motivo, contacto y solicitud de devolución), coste por llamada y atención de llamadas reales mediante un destino SIP", "In Validierung: Ergebnis jedes Gesprächs (Grund, Kontakt und Rückrufwunsch), Kosten pro Anruf und Annahme echter Anrufe über ein SIP-Ziel"),
    t("Personalización desde el panel: nombre, idioma, tono, saludo, horarios, reglas y preguntas frecuentes de tu negocio", "Anpassung im Panel: Name, Sprache, Ton, Begrüßung, Zeiten, Regeln und häufige Fragen deines Unternehmens"),
    t("Acompañamiento de Big Elephant en la configuración y puesta en marcha", "Begleitung durch Big Elephant bei Einrichtung und Inbetriebnahme"),
  ],
  excludes: [
    t("Minutos ilimitados: las conversaciones las factura Vapi según su tarifa", "Unbegrenzte Minuten: Die Gespräche werden von Vapi nach dessen Tarif abgerechnet"),
    t("Grabaciones y transcripciones completas de las llamadas (no se guardan)", "Aufzeichnungen und vollständige Transkripte der Anrufe (werden nicht gespeichert)"),
    t("Reservas automáticas, agenda de citas, cambios de agenda o presupuestos", "Automatische Reservierungen, Terminkalender, Terminänderungen oder Angebote"),
    t("Una centralita o numeración: para eso está Elephant Voice o tu proveedor", "Eine Telefonanlage oder Rufnummern: Dafür gibt es Elephant Voice oder deinen Anbieter"),
  ],
  coreIntegration: [
    t("Entrada «Recepcionista IA» en el menú de atención comercial", "Eintrag „KI-Rezeptionistin“ im Menü Kundenbetreuung"),
    t("Los resultados y el historial se consultan en tu panel", "Ergebnisse und Verlauf siehst du in deinem Panel"),
    t("Puede trabajar junto a Elephant Voice cuando la conexión telefónica está configurada", "Kann zusammen mit Elephant Voice arbeiten, sobald die Telefonanbindung eingerichtet ist"),
  ],
  integrations: [t("Vapi (con tu propia cuenta)", "Vapi (mit deinem eigenen Konto)")],
  requirements: [
    t("Una cuenta propia en Vapi, con saldo para las conversaciones.", "Ein eigenes Vapi-Konto mit Guthaben für die Gespräche."),
    t("Para recibir llamadas reales: una configuración de telefonía compatible, por ejemplo una centralita que desvíe a la asistente o un número de Vapi. Probar por voz desde el navegador no requiere telefonía.", "Für echte Anrufe: eine kompatible Telefoniekonfiguration, etwa eine Telefonanlage, die an die Assistentin weiterleitet, oder eine Vapi-Nummer. Der Sprachtest im Browser braucht keine Telefonie."),
      ],
  thirdPartyCosts: t(
    "La cuota mensual de Elephant Reception AI es el software. Las conversaciones (telefonía e IA de voz) las factura Vapi a tu cuenta según su tarifa y su consumo; la numeración, tu proveedor de telefonía. El consumo de IA del chat web se descuenta de tu bolsa mensual de créditos de IA.",
    "Die Monatsgebühr für Elephant Reception AI gilt für die Software. Die Gespräche (Telefonie und Sprach-KI) berechnet Vapi deinem Konto nach Tarif und Verbrauch; die Rufnummern dein Telefonieanbieter. Der KI-Verbrauch im Web-Chat wird von deinen KI-Guthaben abgezogen, sofern du welche hast.",
  ),
  example: t(
    "Una persona llama interesada en tus servicios cuando tu equipo está ocupado. La recepcionista virtual atiende la consulta, recoge sus necesidades y deja la información disponible para que puedas hacer el seguimiento.",
    "Eine Person ruft an und interessiert sich für deine Leistungen, während dein Team beschäftigt ist. Die virtuelle Rezeptionistin beantwortet die Anfrage, nimmt die Anliegen auf und stellt die Informationen für deine Nachverfolgung bereit.",
  ),
  faq: [
    { q: t("¿Puedo contratarla sin Elephant Voice?", "Kann ich sie ohne Elephant Voice buchen?"), a: t("Sí. Es un módulo independiente. Para recibir llamadas reales necesitas una configuración de telefonía compatible, que no tiene por qué ser Elephant Voice.", "Ja. Es ist ein eigenständiges Modul. Für echte Anrufe brauchst du eine kompatible Telefoniekonfiguration, die nicht Elephant Voice sein muss.") },
    { q: t("¿Puedo utilizar mi número?", "Kann ich meine Nummer verwenden?"), a: t("Sí, si tu centralita o tu proveedor pueden desviar las llamadas a la asistente. No todos los números ni proveedores lo permiten: confírmalo con el tuyo.", "Ja, wenn deine Telefonanlage oder dein Anbieter Anrufe an die Assistentin weiterleiten kann. Nicht jede Nummer und nicht jeder Anbieter erlaubt das: Kläre es mit deinem.") },
    { q: t("¿Puedo personalizar mi recepcionista virtual?", "Kann ich meine virtuelle Rezeptionistin anpassen?"), a: t("Sí. Desde el panel puedes darle nombre y adaptar su idioma, su tono, el saludo, tus horarios, las reglas de tu negocio y tus preguntas frecuentes. Cada empresa tiene su propia recepcionista, creada en su cuenta de Vapi. Cambiar la configuración y sincronizarla con Vapi se hace desde el panel.", "Ja. Im Panel kannst du ihr einen Namen geben und Sprache, Ton, Begrüßung, Zeiten, Regeln deines Unternehmens und häufige Fragen anpassen. Jedes Unternehmen hat seine eigene Rezeptionistin, angelegt in seinem Vapi-Konto. Die Konfiguration änderst und synchronisierst du mit Vapi im Panel.") },
    { q: t("¿Qué información utiliza para responder?", "Welche Informationen nutzt sie für ihre Antworten?"), a: t("La que tú configuras en el panel: resumen de tu negocio, horarios, servicios, preguntas frecuentes y reglas. Conviene revisar sus respuestas con llamadas de prueba antes de usarla con clientes.", "Die Angaben, die du im Panel hinterlegst: Unternehmensbeschreibung, Zeiten, Leistungen, häufige Fragen und Regeln. Prüfe ihre Antworten vor dem Einsatz mit Kunden mit Testanrufen.") },
    { q: t("¿Quién factura qué?", "Wer stellt was in Rechnung?"), a: t("Big Elephant comercializa y factura la licencia de Elephant Reception AI y te acompaña en la configuración y la puesta en marcha. Actualmente usas tu propia cuenta de Vapi: Vapi factura directamente a tu cuenta los consumos de voz e inteligencia artificial, según las condiciones de esa cuenta. La licencia no incluye minutos de conversación.", "Big Elephant vertreibt und berechnet die Lizenz von Elephant Reception AI und begleitet dich bei Einrichtung und Inbetriebnahme. Derzeit nutzt du dein eigenes Vapi-Konto: Vapi berechnet die Verbräuche für Sprache und künstliche Intelligenz direkt deinem Konto, nach den Bedingungen dieses Kontos. Die Lizenz enthält keine Gesprächsminuten.") },
    { q: t("¿Puede atender fuera de horario?", "Kann sie außerhalb der Geschäftszeiten annehmen?"), a: t("Sí, si tu telefonía está configurada para desviarle las llamadas fuera de horario. Esa configuración depende de tu centralita o proveedor.", "Ja, wenn deine Telefonie so eingerichtet ist, dass Anrufe außerhalb der Zeiten an sie gehen. Diese Einrichtung hängt von deiner Telefonanlage oder deinem Anbieter ab.") },
    { q: t("¿Qué sucede cuando necesita intervenir una persona?", "Was passiert, wenn eine Person eingreifen muss?"), a: t("La asistente no transfiere la llamada: registra una solicitud de devolución para que tu equipo contacte a la persona.", "Die Assistentin leitet den Anruf nicht weiter: Sie erfasst einen Rückrufwunsch, damit dein Team die Person kontaktiert.") },
    { q: t("¿Puedo consultar el resultado de una llamada?", "Kann ich das Ergebnis eines Anrufs einsehen?"), a: t("Sí, en el historial del panel, con su duración y su fin. El resultado estructurado de cada conversación (motivo y solicitud de devolución) está en validación.", "Ja, im Verlauf im Panel, mit Dauer und Ende. Das strukturierte Ergebnis jedes Gesprächs (Grund und Rückrufwunsch) ist in Validierung.") },
    { q: t("¿Cuánto cuesta cada conversación?", "Was kostet jedes Gespräch?"), a: t("Lo factura Vapi a tu cuenta según su tarifa vigente y los minutos consumidos (consulta su tarifa antes de empezar). No hay minutos incluidos en la cuota de Elephant Reception AI.", "Das berechnet Vapi deinem Konto nach aktuellem Tarif und den verbrauchten Minuten (prüfe den Tarif vor dem Start). In der Gebühr von Elephant Reception AI sind keine Minuten enthalten.") },
    { q: t("¿Cómo se integra con mi centralita?", "Wie wird sie in meine Telefonanlage eingebunden?"), a: t("Tu centralita desvía las llamadas que elijas a la asistente. Con Elephant Voice la configuración se hace desde el mismo panel cuando la conexión está disponible; con otra centralita, se hace en esa centralita.", "Deine Telefonanlage leitet die gewählten Anrufe an die Assistentin weiter. Mit Elephant Voice richtest du das im selben Panel ein, sobald die Anbindung verfügbar ist; bei einer anderen Anlage geschieht es dort.") },
  ],
  terms: { activation: t("Tras contratarlo, te acompañamos en la configuración: conectas tu cuenta de Vapi y creas tu recepcionista con el asistente de puesta en marcha.", "Nach der Buchung begleiten wir dich bei der Einrichtung: Du verbindest dein Vapi-Konto und legst deine Rezeptionistin im Einrichtungsassistenten an.") },
};

const WHATSAPP: CommsContent = {
  tagline: t("El WhatsApp de tu empresa, con toda la inteligencia de tu negocio.", "Das WhatsApp deines Unternehmens, mit der ganzen Intelligenz deines Geschäfts."),
  description: t(
    "Bandeja compartida de WhatsApp Business para todo tu equipo, con inteligencia artificial que usa la información de tu empresa.",
    "Gemeinsamer WhatsApp-Business-Posteingang für dein ganzes Team, mit KI, die die Informationen deines Unternehmens nutzt.",
  ),
  headline: t("El WhatsApp de tu empresa, con toda la inteligencia de tu negocio.", "Das WhatsApp deines Unternehmens, mit der ganzen Intelligenz deines Geschäfts."),
  valueProposition: t(
    "Centraliza las conversaciones de WhatsApp Business en Elephant Core y permite que todo tu equipo atienda a los clientes desde una bandeja compartida. Incorpora inteligencia artificial que utiliza la información de tu empresa para preparar respuestas, resolver consultas habituales y automatizar la atención cuando tú lo decidas.",
    "Bündle die WhatsApp-Business-Gespräche in Elephant Core und lass dein ganzes Team Kunden über einen gemeinsamen Posteingang betreuen. Eine KI nutzt die Informationen deines Unternehmens, um Antworten vorzubereiten, häufige Fragen zu beantworten und die Betreuung zu automatisieren, wenn du es willst.",
  ),
  longDescription: t(
    "Elephant WhatsApp AI conecta tu número de WhatsApp Business con la API oficial de Meta. Los mensajes llegan a una bandeja compartida del panel, con su estado de envío, entrega y lectura. La inteligencia artificial es propia de este módulo: consulta la información que has cargado de tu empresa y trabaja en el modo de atención que elijas. No necesitas Elephant Voice ni Elephant Reception AI.",
    "Elephant WhatsApp AI verbindet deine WhatsApp-Business-Nummer mit der offiziellen Meta-API. Die Nachrichten landen in einem gemeinsamen Posteingang im Panel, mit Status für Versand, Zustellung und Lesen. Die künstliche Intelligenz gehört zu diesem Modul: Sie nutzt die Informationen über dein Unternehmen, die du hinterlegt hast, und arbeitet im gewählten Betreuungsmodus. Elephant Voice oder Elephant Reception AI brauchst du nicht.",
  ),
  problem: t(
    "Cuando el WhatsApp de la empresa vive en un solo móvil, se pierden mensajes, nadie sabe quién ha contestado y las consultas repetidas consumen horas.",
    "Wenn das WhatsApp des Unternehmens auf einem einzigen Handy liegt, gehen Nachrichten verloren, niemand weiß, wer geantwortet hat, und wiederkehrende Fragen kosten Stunden.",
  ),
  forWho: t("Empresas que atienden a sus clientes por WhatsApp con más de una persona.", "Unternehmen, die Kunden per WhatsApp mit mehr als einer Person betreuen."),
  benefits: [
    t("Una bandeja compartida: todo el equipo atiende desde el panel con tu propio número", "Ein gemeinsamer Posteingang: Das ganze Team antwortet im Panel mit deiner eigenen Nummer"),
    t("La IA prepara la respuesta con la información de tu empresa y tú decides si se envía", "Die KI bereitet die Antwort mit den Informationen deines Unternehmens vor, und du entscheidest, ob sie gesendet wird"),
    t("Tres modos de atención: manual, asistida y automática, que controlas tú", "Drei Betreuungsmodi: manuell, assistiert und automatisch, von dir gesteuert"),
    t("Registro de la actividad de la IA y de los créditos consumidos", "Protokoll der KI-Aktivität und der verbrauchten Guthaben"),
  ],
  howItWorks: [
    { title: t("Conecta tu número", "Verbinde deine Nummer"), text: t("Enlazas tu cuenta de WhatsApp Business con la API oficial de Meta, con tu propia app de Meta, siguiendo los pasos del panel.", "Du verknüpfst dein WhatsApp-Business-Konto mit der offiziellen Meta-API, über deine eigene Meta-App, anhand der Schritte im Panel.") },
    { title: t("Carga el conocimiento de tu empresa", "Hinterlege das Wissen deines Unternehmens"), text: t("Añades la información sobre tus productos y servicios que la IA debe usar.", "Du fügst die Informationen zu deinen Produkten und Leistungen hinzu, die die KI nutzen soll.") },
    { title: t("Elige cómo atiende la IA", "Wähle, wie die KI betreut"), text: t("Apagada, solo sugerencias o respuesta automática en horario.", "Aus, nur Vorschläge oder automatische Antwort zu bestimmten Zeiten.") },
    { title: t("Atiende con tu equipo", "Betreue mit deinem Team"), text: t("Revisas, editas y envías, o dejas que responda sola las consultas que decidas.", "Du prüfst, bearbeitest und sendest, oder lässt sie die Anfragen, die du bestimmst, selbst beantworten.") },
  ],
  includes: [
    t("Número empresarial conectado con la API oficial de Meta", "Geschäftsnummer, verbunden mit der offiziellen Meta-API"),
    t("Bandeja compartida con historial de conversaciones y estados de envío, entrega y lectura", "Gemeinsamer Posteingang mit Gesprächsverlauf und Status für Versand, Zustellung und Lesen"),
    t("Conocimiento de empresa: información de productos y servicios para la IA", "Unternehmenswissen: Informationen zu Produkten und Leistungen für die KI"),
    t("Sugerencias de respuesta que revisas y editas antes de enviar", "Antwortvorschläge, die du vor dem Senden prüfst und bearbeitest"),
    t("Respuesta automática en horario, con límite por conversación", "Automatische Antwort zu bestimmten Zeiten, mit Limit pro Gespräch"),
    t("Control del modo de atención: apagada, sugerencias o automática", "Steuerung des Betreuungsmodus: aus, Vorschläge oder automatisch"),
    t("Registro de actividad de la IA y consumo de créditos de IA", "KI-Aktivitätsprotokoll und Verbrauch von KI-Guthaben"),
    t("Fotos, documentos, vídeos y notas de voz admitidos según los límites de WhatsApp (en validación con tráfico real)", "Fotos, Dokumente, Videos und Sprachnachrichten innerhalb der WhatsApp-Grenzen (in Validierung mit echtem Datenverkehr)"),
    t("Uso de las plantillas aprobadas en Meta para retomar conversaciones pasadas 24 horas", "Nutzung der bei Meta genehmigten Vorlagen, um Gespräche nach 24 Stunden wieder aufzunehmen"),
    t("Llama a tus clientes sin salir de WhatsApp: desde la conversación, un botón prepara la llamada con la centralita de Elephant Voice y tu empleado la confirma; nunca se llama solo. Requiere Elephant Voice, una extensión disponible y los permisos correspondientes. Es telefonía convencional, no llamadas nativas de WhatsApp, pueden aplicarse las tarifas de tu operador y la conversación y las llamadas no forman una cronología unificada", "Ruf deine Kunden an, ohne WhatsApp zu verlassen: Aus der Unterhaltung bereitet ein Button den Anruf über die Telefonanlage von Elephant Voice vor, und dein Mitarbeiter bestätigt ihn; es wird nie automatisch angerufen. Erfordert Elephant Voice, eine verfügbare Nebenstelle und die entsprechenden Berechtigungen. Es ist herkömmliche Telefonie, keine nativen WhatsApp-Anrufe, die Tarife deines Anbieters können anfallen, und Unterhaltung und Anrufe bilden keinen einheitlichen Verlauf"),
  ],
  excludes: [
    t("Las conversaciones de WhatsApp: las factura Meta a tu empresa", "Die WhatsApp-Gespräche: Sie werden von Meta deinem Unternehmen berechnet"),
    t("Crear o editar plantillas desde Elephant (se hace en el Administrador de WhatsApp de Meta)", "Vorlagen in Elephant erstellen oder bearbeiten (das geschieht im WhatsApp-Manager von Meta)"),
    t("Campañas masivas de WhatsApp", "WhatsApp-Massenkampagnen"),
    t("La atención de llamadas telefónicas: es Elephant Reception AI", "Die Annahme von Telefonanrufen: Das ist Elephant Reception AI"),
    t("Créditos de IA por encima de tu cupo mensual", "KI-Guthaben über deinem Monatskontingent"),
    t("Interpretación de imágenes o documentos por la IA", "Auswertung von Bildern oder Dokumenten durch die KI"),
  ],
  coreIntegration: [
    t("Entrada «WhatsApp» en el menú de atención comercial, para el equipo comercial", "Eintrag „WhatsApp“ im Menü Kundenbetreuung, für das Vertriebsteam"),
    t("Las conversaciones se vinculan con tus contactos", "Die Gespräche werden mit deinen Kontakten verknüpft"),
    t("La IA consume los créditos de Elephant IA de tu empresa", "Die KI verbraucht die Elephant-IA-Guthaben deines Unternehmens"),
  ],
  integrations: [t("Meta WhatsApp Cloud API, con tu número verificado y tu cuenta de WhatsApp Business", "Meta WhatsApp Cloud API, mit deiner verifizierten Nummer und deinem WhatsApp-Business-Konto")],
  requirements: [
    t("Una cuenta de WhatsApp Business y un número compatible, verificado por Meta.", "Ein WhatsApp-Business-Konto und eine kompatible, von Meta verifizierte Nummer."),
    t("Completar la conexión con Meta con tu propia app de Meta, en Configuración › Integraciones › WhatsApp Business. No todos los números pueden activarse, y el botón «Conectar con Meta» (autorizar sin crear una app) todavía no está disponible.", "Die Verbindung mit Meta mit deiner eigenen Meta-App abschließen, unter Einstellungen › Integrationen › WhatsApp Business. Nicht jede Nummer lässt sich aktivieren, und die Schaltfläche „Mit Meta verbinden“ (ohne eigene App autorisieren) ist noch nicht verfügbar."),
    t("Para la IA: créditos de Elephant IA disponibles en tu cupo mensual e información de tu negocio cargada.", "Für die KI: verfügbare Elephant-IA-Guthaben im Monatskontingent und hinterlegte Informationen zu deinem Geschäft."),
  ],
  thirdPartyCosts: t(
    "La cuota mensual de Elephant WhatsApp AI es la del software. Aparte, Meta factura a tu empresa las conversaciones de WhatsApp según su tarifa. La IA descuenta créditos de Elephant IA de tu cupo mensual: son un concepto distinto de las tarifas de Meta.",
    "Die Monatsgebühr für Elephant WhatsApp AI gilt für die Software. Zusätzlich berechnet Meta deinem Unternehmen die WhatsApp-Gespräche nach seinem Tarif. Die KI zieht Elephant-IA-Guthaben von deinem Monatskontingent ab: Das ist etwas anderes als die Meta-Tarife.",
  ),
  example: t(
    "Un cliente pregunta por WhatsApp por tus servicios. La inteligencia artificial consulta la información disponible de tu empresa y prepara una respuesta que puedes revisar, modificar y enviar. Si prefieres automatizar determinadas consultas, puedes configurar la respuesta automática.",
    "Ein Kunde fragt per WhatsApp nach deinen Leistungen. Die künstliche Intelligenz nutzt die verfügbaren Informationen deines Unternehmens und bereitet eine Antwort vor, die du prüfen, ändern und senden kannst. Wenn du bestimmte Anfragen automatisieren willst, kannst du die automatische Antwort einrichten.",
  ),
  faq: [
    { q: t("¿Puedo utilizar mi número de WhatsApp Business?", "Kann ich meine WhatsApp-Business-Nummer verwenden?"), a: t("Sí, siempre que sea compatible con la API oficial de Meta y esté verificado por Meta (por SMS o llamada de voz). Meta decide qué números pueden activarse: no se puede asegurar que cualquier número valga.", "Ja, sofern sie mit der offiziellen Meta-API kompatibel und verifiziert ist. Meta entscheidet, welche Nummern aktiviert werden können: Dass jede Nummer geeignet ist, lässt sich nicht zusichern.") },
    { q: t("¿Pueden responder varios empleados?", "Können mehrere Mitarbeitende antworten?"), a: t("Sí. La bandeja es compartida y todo el equipo comercial atiende desde el panel, con el historial de cada conversación.", "Ja. Der Posteingang ist gemeinsam, und das gesamte Vertriebsteam antwortet im Panel, mit dem Verlauf jedes Gesprächs.") },
    { q: t("¿La inteligencia artificial responde automáticamente?", "Antwortet die künstliche Intelligenz automatisch?"), a: t("Solo si tú lo decides. Hay tres modos: apagada, sugerencias (la IA propone y una persona revisa y envía) y respuesta automática en horario, con límite por conversación. Nada sale de forma automática mientras no actives la respuesta automática. La respuesta automática solo funciona si está disponible para tu empresa, configurada y habilitada, y si dispones de créditos de IA.", "Nur, wenn du es entscheidest. Es gibt drei Modi: aus, Vorschläge (die KI schlägt vor, eine Person prüft und sendet) und automatische Antwort zu bestimmten Zeiten, mit Limit pro Gespräch. Solange du die automatische Antwort nicht aktivierst, wird nichts automatisch gesendet. Die automatische Antwort funktioniert nur, wenn sie für dein Unternehmen verfügbar, eingerichtet und aktiviert ist und du über KI-Guthaben verfügst.") },
    { q: t("¿Puedo revisar las respuestas antes de enviarlas?", "Kann ich die Antworten vor dem Senden prüfen?"), a: t("Sí. En modo sugerencias la IA prepara la respuesta y tú la lees, la editas y la envías.", "Ja. Im Vorschlagsmodus bereitet die KI die Antwort vor, und du liest, bearbeitest und sendest sie.") },
    { q: t("¿Cómo aprende la información de mi empresa?", "Wie lernt sie die Informationen meines Unternehmens?"), a: t("Tú cargas en el panel la información de tus productos y servicios (conocimiento de empresa) y la IA responde a partir de ella. Si algo no está en esa información, conviene que lo revise una persona.", "Du hinterlegst im Panel die Informationen zu deinen Produkten und Leistungen (Unternehmenswissen), und die KI antwortet auf dieser Grundlage. Was dort nicht steht, sollte eine Person prüfen.") },
    { q: t("¿Qué ocurre cuando quiero intervenir personalmente?", "Was passiert, wenn ich selbst eingreifen möchte?"), a: t("Puedes contestar tú en cualquier momento desde la bandeja y cambiar el modo de atención o apagar la IA.", "Du kannst jederzeit selbst im Posteingang antworten und den Betreuungsmodus ändern oder die KI ausschalten.") },
    { q: t("¿Puedo enviar y recibir archivos?", "Kann ich Dateien senden und empfangen?"), a: t("El panel admite fotos, documentos, vídeos y notas de voz dentro de los límites de tamaño de WhatsApp. Es una funcionalidad en validación con tráfico real: su uso en tu número depende también de las condiciones de Meta.", "Das Panel unterstützt Fotos, Dokumente, Videos und Sprachnachrichten innerhalb der Größenbeschränkungen von WhatsApp. Die Funktion wird noch mit echtem Datenverkehr validiert: Die Nutzung mit deiner Nummer hängt auch von den Bedingungen von Meta ab.") },
    { q: t("¿Qué son los créditos de IA?", "Was sind KI-Guthaben?"), a: t(`Toda empresa dispone de ${AI_INCLUDED_CREDITS} créditos de IA al mes, sin contratar nada más: no hace falta tener Elephant IA para empezar. Elephant IA descuenta créditos de tu cupo mensual (una bolsa compartida por todas las funciones de IA de tu empresa) por cada sugerencia o respuesta automática, según su longitud y la información que maneja, también si la sugerencia no se envía. Si se agotan, los mensajes siguen llegando y tu equipo puede responder; la IA vuelve el día 1 o al ampliar el cupo con Elephant IA. Con la clave de IA propia de tu empresa no se consumen créditos. Son independientes de lo que cobra Meta.`, `Jedes Unternehmen hat ${AI_INCLUDED_CREDITS} KI-Guthaben pro Monat, ohne etwas weiteres zu buchen: Elephant IA ist nicht nötig, um zu starten. Elephant IA zieht für jeden Vorschlag oder jede automatische Antwort Guthaben von deinem Monatskontingent ab (ein gemeinsamer Topf für alle KI-Funktionen deines Unternehmens), je nach Länge und verarbeiteter Information, auch wenn der Vorschlag nicht gesendet wird. Sind sie aufgebraucht, kommen Nachrichten weiter an und dein Team kann antworten; die KI ist ab dem 1. des Monats oder nach Erweiterung des Kontingents mit Elephant IA wieder verfügbar. Mit dem eigenen KI-Schlüssel deines Unternehmens werden keine Guthaben verbraucht. Sie sind unabhängig von dem, was Meta berechnet.`) },
    { q: t("¿Qué costes cobra Meta?", "Welche Kosten berechnet Meta?"), a: t("Meta factura a tu empresa las conversaciones de WhatsApp según su tarifa y su política, con un método de pago en tu cuenta de WhatsApp Business. Elephant no las cobra ni las incluye.", "Meta berechnet deinem Unternehmen die WhatsApp-Gespräche nach seinem Tarif und seinen Richtlinien, über eine Zahlungsmethode in deinem WhatsApp-Business-Konto. Elephant berechnet und enthält sie nicht.") },
    { q: t("¿Necesito contratar telefonía o recepción virtual?", "Muss ich Telefonie oder die virtuelle Rezeption buchen?"), a: t("No. Elephant WhatsApp AI es independiente de Elephant Voice y de Elephant Reception AI. Si quieres los tres, forman parte de Elephant Connect, que se contrata mediante una solicitud y una puesta en marcha asistida. Los créditos de IA son una bolsa mensual compartida: el pack no los multiplica.", "Nein. Elephant WhatsApp AI ist unabhängig von Elephant Voice und Elephant Reception AI. Wenn du alle drei möchtest, sind sie in Elephant Connect enthalten, das auf Anfrage mit begleiteter Einführung gebucht wird. Die KI-Guthaben sind ein gemeinsames Monatskontingent: Das Paket vervielfacht sie nicht.") },
  ],
  terms: { activation: t("Tras contratarlo, conectas tu número con Meta siguiendo los pasos del panel y eliges el modo de atención.", "Nach der Buchung verbindest du deine Nummer anhand der Schritte im Panel mit Meta und wählst den Betreuungsmodus.") },
};

export const COMMS_CONTENT: Readonly<Record<CommsKey, CommsContent>> = { [VOICE_KEY]: VOICE, [RECEPTION_KEY]: RECEPTION, [WHATSAPP_KEY]: WHATSAPP };

// ── Elephant Connect: el pack integral de comunicaciones ─────────────────────

/** Clave del pack en el catálogo: se reutiliza el producto existente (no hay duplicado). Incluye los tres de la familia. */
export const PACK_KEY = "connect-pack-communications";
export const PACK_ROUTE = `/admin/ampliar/${PACK_KEY}`;
/** Etiqueta secundaria del pack. */
export const PACK_LABEL = t("Pack de comunicaciones", "Kommunikationspaket");
/** Capacidades que concede el pack: las de sus tres productos (el pack no tiene capacidades propias). */
export const PACK_GRANTS = ["phone", "reception-ai", "whatsapp-ai"] as const;

/** Qué hace cada producto dentro del pack (capacidades que existen hoy; nada anunciado que no esté en production). */
export const PACK_MODULE_HIGHLIGHTS: Readonly<Record<CommsKey, string[]>> = {
  [VOICE_KEY]: [
    t("Centralita virtual con una extensión por persona", "Virtuelle Telefonanlage mit einer Nebenstelle pro Person"),
    t("Teléfono web para llamar y contestar desde el navegador", "Webtelefon zum Anrufen und Annehmen im Browser"),
    t("Historial de llamadas con duración y estado", "Anrufverlauf mit Dauer und Status"),
    t("Llamadas perdidas con devolución pendiente", "Verpasste Anrufe mit offenem Rückruf"),
    t("Contactos del CRM y aviso de llamada entrante", "CRM-Kontakte und Hinweis auf eingehende Anrufe"),
  ],
  [RECEPTION_KEY]: [
    t("Recepcionista virtual de voz con inteligencia artificial", "Virtuelle Sprach-Rezeptionistin mit künstlicher Intelligenz"),
    t("Conocimiento de tu empresa para responder con tu información", "Unternehmenswissen, um mit deinen Informationen zu antworten"),
    t("Asistente que configuras y pruebas desde el panel", "Assistentin, die du im Panel einrichtest und testest"),
    t("Historial de llamadas atendidas y sus resultados", "Verlauf der angenommenen Anrufe und ihrer Ergebnisse"),
  ],
  [WHATSAPP_KEY]: [
    t("Bandeja compartida de WhatsApp Business para todo el equipo", "Gemeinsamer WhatsApp-Business-Posteingang für das ganze Team"),
    t("Sugerencias de respuesta con IA que revisas antes de enviar", "KI-Antwortvorschläge, die du vor dem Senden prüfst"),
    t("Respuesta automática en horario, con límite por conversación", "Automatische Antwort zu bestimmten Zeiten, mit Limit pro Gespräch"),
    t("Conocimiento de empresa y registro de actividad de la IA", "Unternehmenswissen und KI-Aktivitätsprotokoll"),
  ],
};

const PACK: CommsContent = {
  tagline: t("Tu centralita, tu recepcionista virtual y tu WhatsApp empresarial. Todo conectado.", "Deine Telefonanlage, deine virtuelle Rezeptionistin und dein Unternehmens-WhatsApp. Alles verbunden."),
  description: t(
    "Tres soluciones. Una única suscripción: Elephant Voice, Elephant Reception AI y Elephant WhatsApp AI juntas, a un precio conjunto inferior a contratarlas por separado.",
    "Drei Lösungen. Ein einziges Abonnement: Elephant Voice, Elephant Reception AI und Elephant WhatsApp AI zusammen, zu einem Gesamtpreis unter dem Einzelkauf.",
  ),
  headline: t("Tu centralita, tu recepcionista virtual y tu WhatsApp empresarial. Todo conectado.", "Deine Telefonanlage, deine virtuelle Rezeptionistin und dein Unternehmens-WhatsApp. Alles verbunden."),
  valueProposition: t(
    "Tres soluciones. Una única suscripción. Atiende a tus clientes. Organiza a tu equipo. Aprovecha la inteligencia artificial.",
    "Drei Lösungen. Ein einziges Abonnement. Betreue deine Kunden. Organisiere dein Team. Nutze die künstliche Intelligenz.",
  ),
  longDescription: t(
    "Elephant Connect reúne en una sola suscripción las tres soluciones de comunicaciones de Big Elephant: Elephant Voice (tu centralita telefónica), Elephant Reception AI (la recepcionista virtual de voz con inteligencia artificial) y Elephant WhatsApp AI (WhatsApp Business con bandeja compartida e IA). No es un cuarto motor ni duplica servicios: cada módulo sigue funcionando de forma independiente, se abre y se configura por separado, y puedes empezar por el que más te urge. Elephant Core se contrata aparte.",
    "Elephant Connect vereint die drei Kommunikationslösungen von Big Elephant in einem Abonnement: Elephant Voice (deine Telefonanlage), Elephant Reception AI (die virtuelle Sprach-Rezeptionistin mit künstlicher Intelligenz) und Elephant WhatsApp AI (WhatsApp Business mit gemeinsamem Posteingang und KI). Es ist kein vierter Motor und doppelt keine Dienste: Jedes Modul arbeitet weiterhin eigenständig, wird separat geöffnet und eingerichtet, und du kannst mit dem beginnen, der dir am dringendsten ist. Elephant Core wird separat gebucht.",
  ),
  problem: t(
    "El teléfono, la recepción de llamadas y el WhatsApp de la empresa suelen vivir en herramientas distintas, con facturas distintas y sin que nadie los vea juntos.",
    "Telefon, Anrufannahme und WhatsApp des Unternehmens liegen oft in getrennten Werkzeugen, mit getrennten Rechnungen und ohne dass jemand sie gemeinsam sieht.",
  ),
  forWho: t("Empresas que atienden a sus clientes por teléfono y por WhatsApp y quieren una sola suscripción para ambos canales y su inteligencia artificial.", "Unternehmen, die Kunden per Telefon und WhatsApp betreuen und ein einziges Abonnement für beide Kanäle und ihre künstliche Intelligenz wollen."),
  benefits: [
    t("Tres soluciones en una única suscripción, con un precio conjunto inferior a la suma de las tres por separado", "Drei Lösungen in einem Abonnement, zu einem Gesamtpreis unter der Summe der drei Einzelprodukte"),
    t("Cada módulo funciona por sí solo: no hay que activarlos todos a la vez", "Jedes Modul funktioniert für sich: Es müssen nicht alle gleichzeitig aktiviert werden"),
    t("Un único acompañamiento para configurar telefonía, recepcionista y WhatsApp", "Eine einzige Begleitung für die Einrichtung von Telefonie, Rezeptionistin und WhatsApp"),
    t("El equipo trabaja en el mismo panel de Elephant Core, con sus permisos habituales", "Das Team arbeitet im selben Elephant-Core-Panel, mit den gewohnten Berechtigungen"),
    t("Puedes ampliar o reducir por módulo sin perder la configuración de los demás", "Du kannst pro Modul erweitern oder verkleinern, ohne die Einrichtung der anderen zu verlieren"),
  ],
  // Cómo trabajan juntos: cinco casos reales de uso conjunto
  howItWorks: [
    { title: t("Atención telefónica", "Telefonische Betreuung"), text: t("Tu equipo llama y contesta desde la centralita de Elephant Voice, con cada llamada en el historial y las perdidas con su devolución pendiente.", "Dein Team telefoniert und nimmt Anrufe über die Telefonanlage von Elephant Voice an, jeder Anruf steht im Verlauf und verpasste Anrufe haben ihren offenen Rückruf.") },
    { title: t("Recepción inteligente", "Intelligente Rezeption"), text: t("Cuando la integración de la recepcionista con tu centralita está configurada, Elephant Reception AI atiende las llamadas que tu equipo no puede coger y deja su resultado en el panel.", "Wenn die Integration der Rezeptionistin mit deiner Telefonanlage eingerichtet ist, nimmt Elephant Reception AI Anrufe an, die dein Team nicht annehmen kann, und legt das Ergebnis im Panel ab.") },
    { title: t("Seguimiento por WhatsApp desde el historial telefónico", "Nachverfolgung per WhatsApp aus dem Anrufverlauf"), text: t("Desde el historial de llamadas, tu empleado abre la conversación de WhatsApp con ese contacto y continúa por ahí. No se envía nada automáticamente.", "Aus dem Anrufverlauf öffnet dein Mitarbeiter die WhatsApp-Unterhaltung mit diesem Kontakt und macht dort weiter. Es wird nichts automatisch gesendet.") },
    { title: t("Llamar desde WhatsApp", "Aus WhatsApp anrufen"), text: t("Desde la conversación, un botón prepara la llamada con tu centralita y tu empleado la confirma. Es telefonía convencional, no llamadas nativas de WhatsApp.", "Aus der Unterhaltung bereitet ein Button den Anruf über deine Telefonanlage vor, und dein Mitarbeiter bestätigt ihn. Es ist herkömmliche Telefonie, keine nativen WhatsApp-Anrufe.") },
    { title: t("Seguimiento comercial en el CRM", "Vertriebsnachverfolgung im CRM"), text: t("Las llamadas y las conversaciones se vinculan a los contactos del CRM de Elephant Core, para que tu equipo comercial las retome donde las dejó.", "Anrufe und Unterhaltungen werden mit den Kontakten im CRM von Elephant Core verknüpft, damit dein Vertriebsteam dort weitermacht, wo es aufgehört hat.") },
  ],
  includes: [
    t("Elephant Voice: centralita telefónica virtual con extensiones, teléfono web e historial de llamadas", "Elephant Voice: virtuelle Telefonanlage mit Nebenstellen, Webtelefon und Anrufverlauf"),
    t("Elephant Reception AI: recepcionista virtual de voz con inteligencia artificial", "Elephant Reception AI: virtuelle Sprach-Rezeptionistin mit künstlicher Intelligenz"),
    t("Elephant WhatsApp AI: WhatsApp Business con bandeja compartida e IA propia", "Elephant WhatsApp AI: WhatsApp Business mit gemeinsamem Posteingang und eigener KI"),
    t("Acompañamiento de nuestro equipo en la configuración de los tres módulos", "Begleitung durch unser Team bei der Einrichtung der drei Module"),
  ],
  excludes: [
    t("Elephant Core: se contrata aparte", "Elephant Core: wird separat gebucht"),
    t("Numeración telefónica, minutos y tarifas del proveedor de telefonía", "Rufnummern, Minuten und Tarife des Telefonieanbieters"),
    t("La IA de voz externa (Vapi) que utiliza la recepcionista", "Die externe Sprach-KI (Vapi), die die Rezeptionistin nutzt"),
    t("Las tarifas de Meta por las conversaciones de WhatsApp", "Die Meta-Tarife für die WhatsApp-Gespräche"),
    t("Recargas de créditos de Elephant IA e impuestos", "Aufladungen von Elephant-IA-Guthaben und Steuern"),
    t("Una cronología única de llamadas y conversaciones, memoria compartida entre canales o llamadas nativas de WhatsApp", "Einen einheitlichen Verlauf aus Anrufen und Unterhaltungen, ein gemeinsames Gedächtnis über Kanäle oder native WhatsApp-Anrufe"),
  ],
  coreIntegration: [
    t("Contactos y seguimiento comercial del CRM de Elephant Core", "Kontakte und Vertriebsnachverfolgung im CRM von Elephant Core"),
    t("Permisos y roles del panel para cada módulo", "Berechtigungen und Rollen des Panels für jedes Modul"),
  ],
  integrations: [
    t("Proveedor de telefonía (hoy, Zadarma), con tu propia cuenta", "Telefonieanbieter (derzeit Zadarma), mit deinem eigenen Konto"),
    t("Vapi, para la voz de la recepcionista, con tu propia cuenta", "Vapi für die Stimme der Rezeptionistin, mit deinem eigenen Konto"),
    t("Meta WhatsApp Cloud API, con tu número verificado", "Meta WhatsApp Cloud API, mit deiner verifizierten Nummer"),
  ],
  requirements: [
    t("Tener contratado Elephant Core (se contrata aparte).", "Elephant Core gebucht haben (wird separat gebucht)."),
    t("Una cuenta con un proveedor de telefonía, una cuenta de Vapi y una cuenta de WhatsApp Business con un número compatible verificado por Meta; cada una la conectas desde el panel.", "Ein Konto bei einem Telefonieanbieter, ein Vapi-Konto und ein WhatsApp-Business-Konto mit einer kompatiblen, von Meta verifizierten Nummer; jedes verbindest du im Panel."),
    t("La puesta en marcha de los tres módulos se hace con el acompañamiento de nuestro equipo.", "Die Inbetriebnahme der drei Module erfolgt mit Begleitung durch unser Team."),
  ],
  thirdPartyCosts: t(
    "La cuota de Elephant Connect es la del software. No incluye el plan de Elephant Core, la numeración ni los minutos de telefonía, la IA de voz externa, las tarifas de Meta por las conversaciones de WhatsApp, recargas de créditos ni impuestos. Los créditos de Elephant IA siguen siendo una bolsa mensual compartida por empresa: el pack no la multiplica ni añade créditos o minutos gratuitos.",
    "Die Gebühr von Elephant Connect gilt für die Software. Sie enthält weder den Plan von Elephant Core noch Rufnummern und Telefonieminuten, die externe Sprach-KI, die Meta-Tarife für WhatsApp-Gespräche, Guthaben-Aufladungen noch Steuern. Die Elephant-IA-Guthaben bleiben ein gemeinsames Monatskontingent pro Unternehmen: Das Paket vervielfacht es nicht und fügt keine kostenlosen Guthaben oder Minuten hinzu.",
  ),
  example: t(
    "Un cliente llama y nadie coge: la recepcionista atiende la llamada y deja el resultado en el panel. Tu empleado lo ve en el historial, abre la conversación de WhatsApp con ese contacto y continúa por ahí.",
    "Ein Kunde ruft an und niemand nimmt ab: Die Rezeptionistin nimmt den Anruf an und legt das Ergebnis im Panel ab. Dein Mitarbeiter sieht es im Verlauf, öffnet die WhatsApp-Unterhaltung mit diesem Kontakt und macht dort weiter.",
  ),
  faq: [
    { q: t("¿Qué incluye Elephant Connect?", "Was enthält Elephant Connect?"), a: t("Elephant Voice, Elephant Reception AI y Elephant WhatsApp AI en una única suscripción por empresa. Elephant Core se contrata aparte.", "Elephant Voice, Elephant Reception AI und Elephant WhatsApp AI in einem Abonnement pro Unternehmen. Elephant Core wird separat gebucht.") },
    { q: t("¿Es un cuarto producto o un nuevo motor?", "Ist es ein viertes Produkt oder ein neuer Motor?"), a: t("No. Es una forma de contratar juntos los tres productos existentes; no duplica servicios ni añade funciones propias.", "Nein. Es ist eine Möglichkeit, die drei bestehenden Produkte zusammen zu buchen; es doppelt keine Dienste und fügt keine eigenen Funktionen hinzu.") },
    { q: t("¿Cuánto ahorro frente a contratarlos por separado?", "Wie viel spare ich gegenüber dem Einzelkauf?"), a: t("La comparativa de esta ficha se calcula a partir de las tarifas vigentes del catálogo: cuota mensual conjunta, suma de las tres por separado y diferencia. El ahorro anual son doce mensualidades de esa diferencia, sin implicar permanencia. Si deja de haber ahorro, no se muestra.", "Der Vergleich auf dieser Seite wird aus den aktuellen Katalogtarifen berechnet: gemeinsame Monatsgebühr, Summe der drei Einzelprodukte und Differenz. Die jährliche Ersparnis sind zwölf Monatsbeträge dieser Differenz, ohne Mindestlaufzeit. Gibt es keine Ersparnis mehr, wird sie nicht angezeigt.") },
    { q: t("¿Puedo contratar los productos por separado?", "Kann ich die Produkte einzeln buchen?"), a: t("Sí. Elephant Voice, Elephant Reception AI y Elephant WhatsApp AI siguen disponibles por separado.", "Ja. Elephant Voice, Elephant Reception AI und Elephant WhatsApp AI bleiben einzeln verfügbar.") },
    { q: t("¿Tengo que usar los tres módulos a la vez?", "Muss ich alle drei Module gleichzeitig nutzen?"), a: t("No. Cada módulo se abre y se configura por separado, y uno pendiente de configurar no impide usar los otros.", "Nein. Jedes Modul wird separat geöffnet und eingerichtet, und ein noch nicht eingerichtetes Modul hindert nicht an der Nutzung der anderen.") },
    { q: t("¿Cómo se contrata?", "Wie wird gebucht?"), a: t("Por solicitud y con implantación asistida: pulsas «Solicitar Elephant Connect» y nuestro equipo te acompaña en la configuración de los tres módulos. No hay cargo automático al solicitarlo.", "Auf Anfrage und mit begleiteter Einführung: Du klickst auf „Elephant Connect anfragen“ und unser Team begleitet dich bei der Einrichtung der drei Module. Beim Anfragen entsteht keine automatische Belastung.") },
    { q: t("¿Se cobra algo al solicitarlo?", "Wird beim Anfragen etwas berechnet?"), a: t("No. La solicitud no genera ningún cargo ni activa ningún proveedor; la contratación definitiva se confirma con nuestro equipo.", "Nein. Die Anfrage löst keine Belastung aus und aktiviert keinen Anbieter; die endgültige Buchung bestätigst du mit unserem Team.") },
    { q: t("¿Necesito Elephant Core?", "Brauche ich Elephant Core?"), a: t("Sí. Elephant Connect amplía Elephant Core; el plan de Core se contrata aparte.", "Ja. Elephant Connect erweitert Elephant Core; der Core-Plan wird separat gebucht.") },
    { q: t("¿Incluye numeración, minutos o tarifas de telefonía?", "Sind Rufnummern, Minuten oder Telefontarife enthalten?"), a: t("No. La cuota es la del software; la numeración, los minutos y las tarifas los factura tu proveedor de telefonía.", "Nein. Die Gebühr gilt für die Software; Rufnummern, Minuten und Tarife stellt dein Telefonieanbieter in Rechnung.") },
    { q: t("¿Incluye las conversaciones de WhatsApp?", "Sind die WhatsApp-Gespräche enthalten?"), a: t("No. Meta factura a tu empresa las conversaciones de WhatsApp según su tarifa; Elephant no las cobra ni las incluye.", "Nein. Meta berechnet deinem Unternehmen die WhatsApp-Gespräche nach seinem Tarif; Elephant berechnet und enthält sie nicht.") },
    { q: t("¿Incluye la inteligencia artificial de voz?", "Ist die Sprach-KI enthalten?"), a: t("La recepcionista usa Vapi con tu propia cuenta; sus costes los factura Vapi y no están incluidos en la cuota.", "Die Rezeptionistin nutzt Vapi mit deinem eigenen Konto; deren Kosten stellt Vapi in Rechnung und sie sind nicht in der Gebühr enthalten.") },
    { q: t("¿El pack multiplica los créditos de Elephant IA?", "Vervielfacht das Paket die Elephant-IA-Guthaben?"), a: t(`No. Cada empresa dispone de ${AI_INCLUDED_CREDITS} créditos de IA al mes en una bolsa mensual compartida para todas las funciones de IA de texto: el pack no los multiplica por tres ni añade créditos ni minutos gratuitos.`, `Nein. Jedes Unternehmen hat ${AI_INCLUDED_CREDITS} KI-Guthaben pro Monat in einem gemeinsamen Monatskontingent für alle Text-KI-Funktionen: Das Paket vervielfacht sie nicht um das Dreifache und fügt weder Guthaben noch kostenlose Minuten hinzu.`) },
    { q: t("¿Qué pasa si ya tengo alguno de los módulos?", "Was passiert, wenn ich schon eines der Module habe?"), a: t("No se contrata dos veces ni se duplican cobros. Si quieres pasar al pack, escríbenos y lo gestionamos de forma asistida y revisada, conservando tu configuración, tus números, tu conocimiento y tu historial.", "Es wird nicht doppelt gebucht und nichts doppelt berechnet. Wenn du auf das Paket wechseln möchtest, schreib uns: Wir wickeln es begleitet und geprüft ab und behalten deine Einrichtung, Rufnummern, dein Wissen und deinen Verlauf bei.") },
    { q: t("¿Las llamadas y los mensajes aparecen en una única cronología?", "Erscheinen Anrufe und Nachrichten in einem einheitlichen Verlauf?"), a: t("No. Cada canal conserva su historial. Lo que sí existe son dos accesos: abrir la conversación de WhatsApp desde el historial de llamadas y preparar una llamada desde WhatsApp; el empleado confirma y nada se envía automáticamente.", "Nein. Jeder Kanal behält seinen eigenen Verlauf. Es gibt zwei Zugänge: die WhatsApp-Unterhaltung aus dem Anrufverlauf öffnen und einen Anruf aus WhatsApp vorbereiten; der Mitarbeiter bestätigt und nichts wird automatisch gesendet.") },
    { q: t("¿Qué ocurre si cancelo el pack?", "Was passiert, wenn ich das Paket kündige?"), a: t("Lo que tengas vigente por otro origen (un módulo contratado por separado, una concesión de tu equipo comercial) no se retira. La baja y su efecto se acuerdan con nuestro equipo.", "Was du aus anderer Quelle gültig hast (ein einzeln gebuchtes Modul, eine Zusage deines Vertriebsteams), wird nicht entzogen. Die Kündigung und ihre Wirkung stimmst du mit unserem Team ab.") },
    { q: t("¿Hay permanencia?", "Gibt es eine Mindestlaufzeit?"), a: t("El ahorro anual de la comparativa es una referencia de doce mensualidades y no implica permanencia. Las condiciones de la contratación te las confirma nuestro equipo al solicitarlo.", "Die jährliche Ersparnis im Vergleich ist ein Richtwert aus zwölf Monatsbeträgen und bedeutet keine Mindestlaufzeit. Die Vertragsbedingungen bestätigt dir unser Team bei der Anfrage.") },
  ],
  terms: { activation: t("Tras solicitarlo, nuestro equipo te acompaña en la configuración de los tres módulos.", "Nach der Anfrage begleitet dich unser Team bei der Einrichtung der drei Module.") },
};

/** Contenido comercial del pack Elephant Connect (fuente de verdad; lo usa también la revisión de textos persistidos). */
export const PACK_CONTENT: CommsContent = PACK;

/** Contenido de una ficha de la familia o del pack; null si la clave no es de esta fuente. */
const contentOf = (key: string): CommsContent | null => (isCommsKey(key) ? COMMS_CONTENT[key] : key === PACK_KEY ? PACK : null);
export const isCommsOrPackKey = (key: string): boolean => isCommsKey(key) || key === PACK_KEY;

// ── Módulos complementarios ──────────────────────────────────────────────────

export const COMPLEMENTS_TITLE = t("Potencia tu empresa con Elephant Connect", "Stärke dein Unternehmen mit Elephant Connect");
export const COMPLEMENTS_SUBTITLE = t(
  "Combina los módulos que necesitas y crea una experiencia de atención al cliente adaptada a tu negocio.",
  "Kombiniere die Module, die du brauchst, und gestalte ein Kundenerlebnis, das zu deinem Geschäft passt.",
);

export interface ComplementPair {
  /** Titular de la combinación de los dos productos. */
  headline: string;
  /** Beneficio concreto de combinarlos (se muestra en la tarjeta del complementario). */
  benefit: string;
  /** Ruta de una pantalla REAL de integración entre ambos, si existe; sin ella no se ofrece «Configurar integración». */
  integrationPath?: string;
}

const pair = (headline: string, headlineDe: string, benefit: string, benefitDe: string, integrationPath?: string): ComplementPair => ({ headline: t(headline, headlineDe), benefit: t(benefit, benefitDe), ...(integrationPath ? { integrationPath } : {}) });

/** Claves en orden alfabético: la pareja es la misma desde cualquiera de los dos productos. */
const PAIRS: Readonly<Record<string, ComplementPair>> = {
  [`${RECEPTION_KEY}|${VOICE_KEY}`]: pair(
    "Tu equipo y tu recepcionista virtual, trabajando juntos.",
    "Dein Team und deine virtuelle Rezeptionistin arbeiten zusammen.",
    "Permite que tu equipo atienda las llamadas desde su centralita y configura la intervención de una recepcionista virtual cuando nadie esté disponible. La inteligencia artificial puede recoger la solicitud del cliente y facilitar su seguimiento posterior.",
    "Lass dein Team Anrufe über die Telefonanlage annehmen und richte die virtuelle Rezeptionistin für Momente ein, in denen niemand verfügbar ist. Die KI kann das Anliegen der Kundschaft aufnehmen und die spätere Nachverfolgung erleichtern.",
    "/admin/atencion-comercial/agente-ia/puesta-en-marcha",
  ),
  [`${VOICE_KEY}|${WHATSAPP_KEY}`]: pair(
    "Atiende a tus clientes por teléfono y por WhatsApp.",
    "Betreue deine Kunden per Telefon und per WhatsApp.",
    "Combina la atención telefónica de tu centralita con una bandeja empresarial de WhatsApp para que tu equipo pueda gestionar ambos canales desde Elephant Core. Cada canal se configura por separado.",
    "Kombiniere die Telefonie deiner Telefonanlage mit einem WhatsApp-Posteingang für dein Unternehmen, damit dein Team beide Kanäle in Elephant Core betreut. Jeder Kanal wird separat eingerichtet.",
  ),
  [`${RECEPTION_KEY}|${WHATSAPP_KEY}`]: pair(
    "Inteligencia artificial para llamadas y mensajes.",
    "Künstliche Intelligenz für Anrufe und Nachrichten.",
    "Incorpora atención inteligente tanto en las conversaciones telefónicas como en WhatsApp, adaptando la configuración y el conocimiento de cada asistente a las necesidades de tu empresa. Cada asistente se configura por separado.",
    "Bring intelligente Betreuung in Telefongespräche und in WhatsApp und passe Einrichtung und Wissen jeder Assistentin an die Bedürfnisse deines Unternehmens an. Jede Assistentin wird separat eingerichtet.",
  ),
};
export const THREE_MODULES = {
  headline: t("Una experiencia de atención más completa.", "Ein umfassenderes Betreuungserlebnis."),
  text: t(
    "Reúne la telefonía empresarial, la recepción virtual y la atención por WhatsApp en el ecosistema Elephant Core, combinando el trabajo de tu equipo con las posibilidades de la inteligencia artificial.",
    "Vereine Unternehmenstelefonie, virtuelle Rezeption und WhatsApp-Betreuung im Elephant-Core-Ökosystem und kombiniere die Arbeit deines Teams mit den Möglichkeiten der künstlichen Intelligenz.",
  ),
};

/** Combinación de dos productos de la familia (el mismo texto desde cualquiera de los dos). */
export function complementPair(a: string, b: string): ComplementPair | null {
  return PAIRS[[a, b].sort().join("|")] ?? null;
}

/** Recomendaciones de cada ficha: la primera es la principal. */
export const COMMS_RECOMMENDATIONS: Readonly<Record<CommsKey, readonly [CommsKey, CommsKey]>> = {
  [VOICE_KEY]: [RECEPTION_KEY, WHATSAPP_KEY],
  [RECEPTION_KEY]: [VOICE_KEY, WHATSAPP_KEY],
  [WHATSAPP_KEY]: [VOICE_KEY, RECEPTION_KEY],
};

/** Titulares de la sección destacada de cada ficha. */
export const COMMS_CROSS_SELL: Readonly<Record<CommsKey, { headline: string }>> = {
  [VOICE_KEY]: { headline: t("¿Qué ocurre cuando tu equipo no puede contestar?", "Was passiert, wenn dein Team nicht abheben kann?") },
  [RECEPTION_KEY]: { headline: t("Combina la atención humana con la inteligencia artificial.", "Verbinde menschliche Betreuung mit künstlicher Intelligenz.") },
  [WHATSAPP_KEY]: { headline: t("Atiende también por teléfono.", "Betreue auch am Telefon.") },
};

// ── Situación del tenant en una tarjeta complementaria ───────────────────────

export type ComplementStatus = "not_contracted" | "contracted" | "pending_setup" | "unavailable";
export interface ComplementAction {
  status: ComplementStatus;
  label: string;
  /** Ruta a la que lleva el botón (siempre relativa al propio panel). */
  href: string | null;
}

/**
 * Qué muestra la tarjeta de un producto complementario según el estado real de la empresa. Pura: no concede, no crea
 * solicitudes ni cobros; el botón solo NAVEGA (a la ficha, al módulo o a su configuración).
 */
export function complementAction(c: { key: string; state: string; openPath: string | null }): ComplementAction {
  const id = isCommsKey(c.key) ? COMMS_IDENTITY[c.key] : null;
  if (c.state === "active") return { status: "contracted", label: t("Abrir módulo", "Modul öffnen"), href: c.openPath ?? id?.openPath ?? commsRoute(c.key) };
  if (c.state === "pending_setup") return { status: "pending_setup", label: t("Completar configuración", "Konfiguration abschließen"), href: c.openPath ?? id?.setupPath ?? commsRoute(c.key) };
  // En proceso de activación o con incidencia: se consulta su ficha, no se ofrece contratarlo otra vez
  if (c.state === "activating" || c.state === "incident") return { status: "unavailable", label: t("Ver ficha", "Produktseite ansehen"), href: commsRoute(c.key) };
  return { status: "not_contracted", label: t("Descubrir módulo", "Modul entdecken"), href: commsRoute(c.key) };
}

export const COMPLEMENT_LABELS = {
  contracted: t("Ya contratado", "Bereits gebucht"),
  pending_setup: t("Pendiente de configuración", "Konfiguration ausstehend"),
  activating: t("En proceso de activación", "Wird aktiviert"),
  incident: t("Con incidencia: consulta su ficha", "Mit Störung: siehe Produktseite"),
  configureIntegration: t("Configurar integración", "Integration einrichten"),
  independent: t("Cada canal se configura por separado.", "Jeder Kanal wird separat eingerichtet."),
  benefit: t("Si los combinas", "Wenn du sie kombinierst"),
  perMonth: t("al mes + IVA", "pro Monat zzgl. MwSt."),
  priceOnRequest: t("Precio: consulta la ficha", "Preis: siehe Produktseite"),
  requestOnly: t("Bajo solicitud", "Auf Anfrage"),
};

// ── Textos que sustituyen a los antiguos de las fichas de WhatsApp, Voice y Phone ──

export const NUMBER_COPY = {
  voiceTitle: t("Los números de tu centralita", "Die Rufnummern deiner Telefonanlage"),
  voiceOwn: t(
    "Un número que ya tienes con tu proveedor de telefonía, si es compatible: no todos los números existentes pueden conectarse directamente.",
    "Eine Nummer, die du bereits bei deinem Telefonieanbieter hast, sofern sie kompatibel ist: Nicht jede bestehende Nummer lässt sich direkt anbinden.",
  ),
  voiceNew: t(
    "Lo contratas tú directamente con tu proveedor de telefonía y queda a tu nombre; Elephant lo detecta y lo configura. La numeración española (+34) tiene requisitos y restricciones del proveedor: confírmalos con él antes de contratar.",
    "Du buchst sie direkt bei deinem Telefonieanbieter, und sie läuft auf deinen Namen; Elephant erkennt und konfiguriert sie. Spanische Nummern (+34) unterliegen Anforderungen und Einschränkungen des Anbieters: Kläre sie vor der Buchung mit ihm.",
  ),
  receptionTitle: t("El teléfono de tu recepcionista", "Das Telefon deiner Rezeptionistin"),
  receptionOwn: t(
    "Para recibir llamadas reales, tu centralita o tu proveedor deben poder desviarlas a la asistente (o puedes usar un número de Vapi). Probar por voz desde el navegador no requiere ningún número.",
    "Um echte Anrufe zu empfangen, muss deine Telefonanlage oder dein Anbieter sie an die Assistentin weiterleiten können (oder du nutzt eine Vapi-Nummer). Der Sprachtest im Browser braucht keine Nummer.",
  ),
  whatsappMeta: t(
    "La conexión con Meta se hace hoy con tu propia app de Meta, en Configuración › Integraciones › WhatsApp Business, con tu cuenta y un número compatible y verificado. El botón «Conectar con Meta» (autorizar sin crear una app) todavía no está disponible, y no todos los números pueden activarse. Las conversaciones de WhatsApp las factura Meta directamente a tu empresa.",
    "Die Verbindung mit Meta erfolgt derzeit mit deiner eigenen Meta-App unter Einstellungen › Integrationen › WhatsApp Business, mit deinem Konto und einer kompatiblen, verifizierten Nummer. Die Schaltfläche „Mit Meta verbinden“ (ohne eigene App autorisieren) ist noch nicht verfügbar, und nicht jede Nummer lässt sich aktivieren. Die WhatsApp-Gespräche berechnet Meta direkt deinem Unternehmen.",
  ),
  whatsappMetaTitle: t("Conexión con Meta:", "Verbindung mit Meta:"),
};

// ── Aplicación del contenido al producto del catálogo ────────────────────────

/** Campos de un producto del escaparate que esta fuente de verdad gobierna (los demás —precio, estado, imagen— no se tocan). */
export interface CommsProductFields {
  tagline: string | null;
  description: string | null;
  includes: string[];
  requirements: string[];
  forWho: string | null;
  thirdPartyCosts: string | null;
  sheet: {
    headline: string | null;
    valueProposition: string | null;
    longDescription: string | null;
    problem: string | null;
    benefits: string[];
    excludes: string[];
    integrations: string[];
    coreIntegration: string[];
    terms: { commitment: string | null; cancellation: string | null; activation: string | null };
    faq: CommsFaq[];
    related: string[];
    howItWorks: CommsStep[];
    layout: { blocks: Array<{ id: "problem" | "benefits" | "howItWorks" | "features" | "includes" | "excludes" | "integration" | "requirements" | "terms" | "faq" | "related" | "gallery"; visible: boolean }>; accentColor: unknown; heroStyle: unknown };
  };
}

/** Orden de los bloques de las fichas de comunicaciones: lo comercial primero, la venta cruzada después (en su propio componente). */
const COMMS_BLOCKS = ["problem", "benefits", "howItWorks", "features", "excludes", "integration", "requirements", "terms", "faq"] as const;

/**
 * Sustituye los textos de la ficha por los de la fuente de verdad. NO toca precios, estado, licencias, capacidades, imágenes
 * ni la modalidad de contratación (`offer`). Pura y determinista: el mismo producto da siempre el mismo resultado.
 */
export function applyCommsContent<T extends CommsProductFields>(key: string, p: T): T {
  const c = contentOf(key);
  if (!c) return p;
  return {
    ...p,
    tagline: c.tagline,
    description: c.description,
    includes: c.includes,
    requirements: c.requirements,
    forWho: c.forWho,
    thirdPartyCosts: c.thirdPartyCosts,
    sheet: {
      ...p.sheet,
      headline: c.headline,
      valueProposition: c.valueProposition,
      longDescription: c.longDescription,
      problem: c.problem,
      benefits: c.benefits,
      excludes: c.excludes,
      integrations: c.integrations,
      coreIntegration: c.coreIntegration,
      terms: { commitment: p.sheet.terms.commitment, cancellation: p.sheet.terms.cancellation, activation: c.terms.activation },
      faq: c.faq,
      // La venta cruzada tiene su propio componente: el bloque genérico «Productos relacionados» no se repite
      related: [],
      howItWorks: c.howItWorks,
      layout: { ...p.sheet.layout, blocks: COMMS_BLOCKS.filter((id) => key !== PACK_KEY || id !== "howItWorks").map((id) => ({ id, visible: true })) },
    },
  };
}

/** Traduce al idioma pedido todos los textos de un producto de la familia (los demás productos se devuelven tal cual). */
export function localizeCommsItem<T extends CommsProductFields & { key: string; reasons?: string[] }>(item: T, locale: Locale): T {
  if (locale !== "de" || !isCommsOrPackKey(item.key)) return item;
  const l = (s: string | null) => (s === null ? s : commsText(s, locale));
  const ls = (a: string[]) => a.map((s) => commsText(s, locale));
  return {
    ...item,
    tagline: l(item.tagline),
    description: l(item.description),
    includes: ls(item.includes),
    requirements: ls(item.requirements),
    forWho: l(item.forWho),
    thirdPartyCosts: l(item.thirdPartyCosts),
    sheet: {
      ...item.sheet,
      headline: l(item.sheet.headline),
      valueProposition: l(item.sheet.valueProposition),
      longDescription: l(item.sheet.longDescription),
      problem: l(item.sheet.problem),
      benefits: ls(item.sheet.benefits),
      excludes: ls(item.sheet.excludes),
      integrations: ls(item.sheet.integrations),
      coreIntegration: ls(item.sheet.coreIntegration),
      terms: { ...item.sheet.terms, activation: l(item.sheet.terms.activation) },
      faq: item.sheet.faq.map((f) => ({ q: commsText(f.q, locale), a: commsText(f.a, locale) })),
      howItWorks: item.sheet.howItWorks.map((s) => ({ title: commsText(s.title, locale), text: commsText(s.text, locale) })),
    },
  };
}
