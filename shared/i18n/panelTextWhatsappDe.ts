/**
 * Alemán de los textos que el servidor de WhatsApp Business envía en español: pasos del asistente de conexión
 * (`server/whatsappCloud/setup.ts`), errores de Meta (`graph.ts`) y marcadores de mensajes entrantes (`webhook.ts`).
 * Mismo mecanismo que el resto del panel: el servidor sigue enviando español (también lo que se guarda) y el cliente lo
 * traduce según el idioma de la interfaz (`panelText`); sin traducción se muestra el español. La prueba
 * server/whatsappTextosServidor.test.ts comprueba que cada texto del servidor sigue teniendo traducción.
 */
const SAVE_IN_ES = "Configuración › Integraciones › WhatsApp Business";
const SAVE_IN_DE = "Einstellungen › Integrationen › WhatsApp Business";

export const PANEL_TEXT_WHATSAPP_DE: Record<string, string> = {
  // Títulos de los pasos
  "Datos de tu cuenta de WhatsApp Business": "Daten deines WhatsApp-Business-Kontos",
  "Claves para recibir mensajes": "Schlüssel zum Empfangen von Nachrichten",
  "Número comprobado en Meta": "Bei Meta geprüfte Nummer",
  "Meta envía los mensajes a tu empresa": "Meta sendet die Nachrichten an dein Unternehmen",
  "Primer mensaje recibido": "Erste Nachricht empfangen",
  "Primera respuesta entregada": "Erste Antwort zugestellt",
  // Cuenta
  "Identificadores y clave de acceso guardados cifrados.": "Kennungen und Zugriffsschlüssel verschlüsselt gespeichert.",
  "Algún identificador no tiene el formato de Meta (solo cifras).": "Eine Kennung hat nicht das Meta-Format (nur Ziffern).",
  [`Cópialos de tu app de Meta (WhatsApp › Configuración de la API) y guárdalos en ${SAVE_IN_ES}.`]: `Kopiere sie aus deiner Meta-App (WhatsApp › API-Einrichtung) und speichere sie unter ${SAVE_IN_DE}.`,
  // Claves del webhook
  "Clave secreta de la app y clave de verificación guardadas.": "Geheimer App-Schlüssel und Bestätigungsschlüssel gespeichert.",
  "Falta la clave secreta de tu app.": "Der geheime Schlüssel deiner App fehlt.",
  "Falta la clave de verificación de mensajes (al menos 24 caracteres).": "Der Bestätigungsschlüssel für Nachrichten fehlt (mindestens 24 Zeichen).",
  [`La clave secreta está en tu app de Meta (Configuración › Básica). La de verificación la eliges tú. Guárdalas en ${SAVE_IN_ES}.`]: `Den geheimen Schlüssel findest du in deiner Meta-App (Einstellungen › Allgemein). Den Bestätigungsschlüssel wählst du selbst. Speichere beide unter ${SAVE_IN_DE}.`,
  // Número
  "Se comprueba cuando estén los datos de la cuenta.": "Wird geprüft, sobald die Kontodaten vorliegen.",
  "Meta reconoce el número.": "Meta erkennt die Nummer.",
  "El número existe, pero no pertenece a esa cuenta de WhatsApp Business.": "Die Nummer existiert, gehört aber nicht zu diesem WhatsApp-Business-Konto.",
  [`Revisa los dos identificadores en tu app de Meta y corrígelos en ${SAVE_IN_ES}.`]: `Prüfe die beiden Kennungen in deiner Meta-App und korrigiere sie unter ${SAVE_IN_DE}.`,
  "No se ha podido consultar a Meta.": "Meta konnte nicht abgefragt werden.",
  "Meta no responde ahora. Pulsa «Comprobar la conexión» en unos minutos: lo ya verificado se conserva.": "Meta antwortet gerade nicht. Klicke in ein paar Minuten auf «Verbindung prüfen»: Bereits Verifiziertes bleibt erhalten.",
  [`En Meta Business, genera una clave de un usuario del sistema con los permisos whatsapp_business_management y whatsapp_business_messaging y acceso a esta cuenta; guárdala en ${SAVE_IN_ES} y pulsa «Comprobar la conexión». No hace falta repetir los demás pasos.`]: `Erstelle in Meta Business einen Schlüssel eines Systembenutzers mit den Berechtigungen whatsapp_business_management und whatsapp_business_messaging und Zugriff auf dieses Konto; speichere ihn unter ${SAVE_IN_DE} und klicke auf «Verbindung prüfen». Die übrigen Schritte müssen nicht wiederholt werden.`,
  // Suscripción
  "Se hace cuando estén verificados el número y las claves para recibir.": "Erfolgt, sobald die Nummer und die Empfangsschlüssel verifiziert sind.",
  "App suscrita ahora a tu cuenta, con la dirección de tu empresa.": "App jetzt mit deinem Konto verknüpft, mit der Adresse deines Unternehmens.",
  "Tu app está suscrita a la cuenta con la dirección de tu empresa.": "Deine App ist mit dem Konto verknüpft, mit der Adresse deines Unternehmens.",
  "Ya están llegando mensajes de Meta.": "Es kommen bereits Nachrichten von Meta an.",
  "Hay una app suscrita a tu cuenta, pero no consta que envíe los mensajes a la dirección de tu empresa.": "Eine App ist mit deinem Konto verknüpft, aber es steht nicht fest, dass sie die Nachrichten an die Adresse deines Unternehmens sendet.",
  "Ninguna app está suscrita a tu cuenta: los mensajes no llegarán.": "Keine App ist mit deinem Konto verknüpft: Die Nachrichten kommen nicht an.",
  "Pulsa «Suscribir la app».": "Klicke auf «App abonnieren».",
  "Comprueba que en tu app de Meta está activado el webhook de WhatsApp con el campo «messages» y pulsa «Suscribir la app» otra vez.": "Prüfe, dass in deiner Meta-App der WhatsApp-Webhook mit dem Feld «messages» aktiviert ist, und klicke erneut auf «App abonnieren».",
  // Actividad
  "Tu empresa ya ha recibido mensajes en este número.": "Dein Unternehmen hat bereits Nachrichten an dieser Nummer empfangen.",
  "Aún no ha llegado ningún mensaje.": "Es ist noch keine Nachricht angekommen.",
  "Escribe «hola» a tu número desde un móvil y pulsa «Comprobar la conexión». Con un número de prueba de Meta, ese móvil debe estar en su lista de destinatarios.": "Schreibe von einem Handy «hallo» an deine Nummer und klicke auf «Verbindung prüfen». Bei einer Meta-Testnummer muss dieses Handy in deren Empfängerliste stehen.",
  "Meta ha confirmado la entrega y la lectura.": "Meta hat Zustellung und Lesen bestätigt.",
  "Meta ha confirmado la entrega.": "Meta hat die Zustellung bestätigt.",
  "Aún no consta ninguna respuesta entregada.": "Es liegt noch keine zugestellte Antwort vor.",
  "Abre la conversación en la Bandeja, responde y comprueba que el mensaje pasa a «Entregado».": "Öffne die Unterhaltung im Posteingang, antworte und prüfe, dass die Nachricht auf «Zugestellt» wechselt.",
  // Errores de Meta (graph.ts)
  "No se ha podido conectar con Meta. Inténtalo de nuevo en unos minutos.": "Verbindung zu Meta nicht möglich. Versuche es in ein paar Minuten erneut.",
  "No se ha podido conectar con Meta.": "Verbindung zu Meta nicht möglich.",
  "Meta no ha confirmado la suscripción.": "Meta hat das Abonnement nicht bestätigt.",
  "Meta no ha confirmado el cambio.": "Meta hat die Änderung nicht bestätigt.",
  "Meta no ha confirmado la desuscripción.": "Meta hat die Abmeldung nicht bestätigt.",
  "Meta no ha confirmado el registro del número.": "Meta hat die Registrierung der Nummer nicht bestätigt.",
  "Meta no ha devuelto el identificador del mensaje.": "Meta hat die Nachrichtenkennung nicht zurückgegeben.",
  "Meta no ha aceptado la autorización.": "Meta hat die Autorisierung nicht akzeptiert.",
  "El número ya tiene un PIN de verificación en dos pasos distinto. Desactívalo en el Administrador de WhatsApp.": "Die Nummer hat bereits eine andere PIN für die Zwei-Schritt-Verifizierung. Deaktiviere sie im WhatsApp-Manager.",
  "Número pendiente de verificación: Meta exige confirmarlo con un código por SMS o llamada antes de activarlo.": "Nummer noch nicht verifiziert: Meta verlangt vor der Aktivierung eine Bestätigung per Code über SMS oder Anruf.",
  // Marcadores de mensajes entrantes (webhook.ts)
  "[Mensaje de un tipo que no se muestra aquí]": "[Nachricht eines Typs, der hier nicht angezeigt wird]",
};

/** Falta(n) uno o varios de los tres datos de la cuenta: la lista se construye en el servidor, en este orden. */
const MISSING_ES = ["el identificador del número", "el identificador de la cuenta de WhatsApp Business", "la clave de acceso del usuario del sistema"];
const MISSING_DE = ["die Nummernkennung", "die Kennung des WhatsApp-Business-Kontos", "den Zugriffsschlüssel des Systembenutzers"];

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function missingPatterns(): Array<[RegExp, string]> {
  const out: Array<[RegExp, string]> = [];
  for (let mask = 1; mask < 8; mask++) {
    const idx = [0, 1, 2].filter((i) => mask & (1 << i));
    out.push([new RegExp(`^Falta ${idx.map((i) => esc(MISSING_ES[i])).join(", ")}\\.$`), `Es fehlt: ${idx.map((i) => MISSING_DE[i]).join(", ")}.`]);
  }
  return out;
}

/** Patrones con parámetros para `panelText`. */
export const PANEL_PATTERNS_WHATSAPP_DE: Array<[RegExp, string]> = [
  ...missingPatterns(),
  [/^Como alternativa, en tu app de Meta \(WhatsApp › Configuración\) escribe la dirección (\S+) y tu clave de verificación, y suscríbete al campo «messages»\.$/, "Alternativ trägst du in deiner Meta-App (WhatsApp › Einstellungen) die Adresse $1 und deinen Bestätigungsschlüssel ein und abonnierst das Feld «messages»."],
  [/^Meta ha rechazado la clave de acceso de tu empresa(: .+)?\.$/, "Meta hat den Zugriffsschlüssel deines Unternehmens abgelehnt$1."],
  [/^Meta no ha aceptado la petición \(HTTP (\d+)\)(: .+)?\.$/, "Meta hat die Anfrage nicht akzeptiert (HTTP $1)$2."],
];

const MARKERS_ES_DE: Record<string, string> = { Imagen: "Bild", Vídeo: "Video", Documento: "Dokument", Audio: "Audio", Sticker: "Sticker", Ubicación: "Standort", "Aviso de WhatsApp": "WhatsApp-Hinweis" };

/**
 * Marcador de un mensaje entrante guardado en español («[Imagen] pie de foto»): solo se traduce el marcador; el pie, el
 * nombre del lugar o el aviso son contenido del cliente o de WhatsApp y pasan tal cual.
 */
export function translateInboundMarker(body: string, locale: string): string {
  if (locale !== "de") return body;
  const m = /^\[([^\]]+)\]/.exec(body);
  if (m && MARKERS_ES_DE[m[1]]) return `[${MARKERS_ES_DE[m[1]]}]${body.slice(m[0].length)}`;
  return PANEL_TEXT_WHATSAPP_DE[body] ?? body;
}
