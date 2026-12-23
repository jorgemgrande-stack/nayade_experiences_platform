/**
 * Textos de las comunicaciones al cliente del recorrido de Elephant Connect (registro tramitado, instrucciones de activación
 * y siguientes pasos), en español y en alemán. Puro: no envía nada. El envío lo hace el plano de control con la infraestructura de
 * correo existente y su política (modo, destinatarios autorizados, límites); ver server/notifications/connectNotices.ts.
 *
 * Sin importes, sin condiciones comerciales y sin promesas de plazos: solo qué ha pasado y qué toca ahora. En España el cliente
 * es quien pide y paga su número; el texto lo dice sin ambigüedad.
 */
import type { ConnectLocale } from "./connectRequests";

export const CONNECT_NOTICE_KINDS = ["registered", "activation_instructions", "next_steps"] as const;
export type ConnectNoticeKind = (typeof CONNECT_NOTICE_KINDS)[number];

export interface ConnectNoticeText {
  subject: string;
  eyebrow: string;
  title: string;
  greeting: (name: string | null) => string;
  intro: string[];
  steps: Array<{ title: string; text: string }>;
  notice: string | null;
  cta: string;
}

const ES: Record<ConnectNoticeKind, ConnectNoticeText> = {
  registered: {
    subject: "Hemos tramitado tu registro para Elephant Connect",
    eyebrow: "Elephant Connect",
    title: "Tu registro está tramitado",
    greeting: (n) => (n ? `Hola, ${n}:` : "Hola:"),
    intro: ["Big Elephant ha tramitado tu registro como cliente asociado de Zadarma para usar la telefonía con Elephant Connect.", "En breve recibirás un correo de Zadarma para confirmar tu cuenta."],
    steps: [],
    notice: "El registro no supone ninguna contratación. La numeración y las recargas las gestionas tú directamente con Zadarma.",
    cta: "Ver el estado en tu panel",
  },
  activation_instructions: {
    subject: "Cómo activar tu telefonía con Elephant Connect",
    eyebrow: "Elephant Connect",
    title: "Estos son los pasos para activar tu telefonía",
    greeting: (n) => (n ? `Hola, ${n}:` : "Hola:"),
    intro: ["Para empezar a usar tu número, quedan estos pasos. Los de Zadarma los haces tú en tu cuenta de Zadarma."],
    steps: [
      { title: "1. Confirma tu cuenta", text: "Abre el correo de Zadarma y pulsa el enlace de confirmación." },
      { title: "2. Recarga saldo", text: "Añade saldo en tu cuenta de Zadarma. La recarga es tuya y se hace en Zadarma." },
      { title: "3. Pide y paga tu número", text: "Solicítalo directamente en Zadarma. En España solo el usuario final puede pedir y pagar su numeración, y queda a tu nombre." },
      { title: "4. Elephant lo detecta", text: "Cuando tu número esté activo, Elephant lo detecta y lo prepara para configurarlo con tu equipo." },
    ],
    notice: "Si algo no encaja, responde a este correo o escríbenos desde Soporte en tu panel y te ayudamos.",
    cta: "Abrir Telefonía en tu panel",
  },
  next_steps: {
    subject: "Tu número ya está activo: siguientes pasos",
    eyebrow: "Elephant Connect",
    title: "Tu número ya está activo",
    greeting: (n) => (n ? `Hola, ${n}:` : "Hola:"),
    intro: ["Elephant ha detectado que tu número está activo en Zadarma. Ya puedes configurar los servicios disponibles."],
    steps: [
      { title: "Revisa tu número", text: "Comprueba en Telefonía que aparece tu número y su estado." },
      { title: "Elige para qué lo usas", text: "Asigna el número a los servicios que tengas disponibles en tu plan." },
    ],
    notice: null,
    cta: "Configurar mis servicios",
  },
};

const DE: Record<ConnectNoticeKind, ConnectNoticeText> = {
  registered: {
    subject: "Ihre Registrierung für Elephant Connect wurde bearbeitet",
    eyebrow: "Elephant Connect",
    title: "Ihre Registrierung ist bearbeitet",
    greeting: (n) => (n ? `Guten Tag ${n},` : "Guten Tag,"),
    intro: ["Big Elephant hat Ihre Registrierung als zugeordneter Kunde von Zadarma für die Telefonie mit Elephant Connect bearbeitet.", "In Kürze erhalten Sie eine E-Mail von Zadarma zur Bestätigung Ihres Kontos."],
    steps: [],
    notice: "Die Registrierung ist noch kein Vertragsabschluss. Rufnummern und Aufladungen verwalten Sie selbst direkt bei Zadarma.",
    cta: "Status im Bereich ansehen",
  },
  activation_instructions: {
    subject: "So aktivieren Sie Ihre Telefonie mit Elephant Connect",
    eyebrow: "Elephant Connect",
    title: "Diese Schritte aktivieren Ihre Telefonie",
    greeting: (n) => (n ? `Guten Tag ${n},` : "Guten Tag,"),
    intro: ["Bis zur Nutzung Ihrer Rufnummer sind noch diese Schritte offen. Die Schritte bei Zadarma erledigen Sie selbst in Ihrem Zadarma-Konto."],
    steps: [
      { title: "1. Konto bestätigen", text: "Öffnen Sie die E-Mail von Zadarma und klicken Sie auf den Bestätigungslink." },
      { title: "2. Guthaben aufladen", text: "Laden Sie Guthaben in Ihrem Zadarma-Konto auf. Die Aufladung erfolgt durch Sie bei Zadarma." },
      { title: "3. Rufnummer bestellen und bezahlen", text: "Bestellen Sie sie direkt bei Zadarma. In Spanien kann nur der Endkunde seine Rufnummer bestellen und bezahlen; sie läuft auf Ihren Namen." },
      { title: "4. Elephant erkennt die Aktivierung", text: "Sobald Ihre Rufnummer aktiv ist, erkennt Elephant dies und bereitet sie für die Einrichtung mit Ihrem Team vor." },
    ],
    notice: "Wenn etwas nicht passt, antworten Sie auf diese E-Mail oder schreiben Sie uns über den Support in Ihrem Bereich. Wir helfen Ihnen gern.",
    cta: "Telefonie im Bereich öffnen",
  },
  next_steps: {
    subject: "Ihre Rufnummer ist aktiv: die nächsten Schritte",
    eyebrow: "Elephant Connect",
    title: "Ihre Rufnummer ist aktiv",
    greeting: (n) => (n ? `Guten Tag ${n},` : "Guten Tag,"),
    intro: ["Elephant hat erkannt, dass Ihre Rufnummer bei Zadarma aktiv ist. Sie können jetzt die verfügbaren Dienste einrichten."],
    steps: [
      { title: "Rufnummer prüfen", text: "Prüfen Sie unter Telefonie, ob Ihre Rufnummer und ihr Status angezeigt werden." },
      { title: "Verwendung festlegen", text: "Weisen Sie die Rufnummer den Diensten zu, die in Ihrem Tarif verfügbar sind." },
    ],
    notice: null,
    cta: "Meine Dienste einrichten",
  },
};

export const connectNoticeText = (kind: ConnectNoticeKind, locale: ConnectLocale): ConnectNoticeText => (locale === "de" ? DE : ES)[kind];
