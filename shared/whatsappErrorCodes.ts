/**
 * Códigos de error que Meta devuelve en los estados «failed» de WhatsApp Cloud (y en el envío), explicados en español
 * y alemán para la bandeja. Sin llamadas: solo texto. Un código desconocido no se interpreta: se muestra el título de
 * Meta tal cual (la bandeja ya lo hacía) y se indica que no hay explicación propia.
 */
export type WaErrorLang = "es" | "de";

export interface WaErrorInfo {
  /** El cliente o el equipo pueden resolverlo reintentando más tarde sin cambiar nada. */
  transient: boolean;
  es: string;
  de: string;
}

const E = (transient: boolean, es: string, de: string): WaErrorInfo => ({ transient, es, de });

export const WA_ERROR_CODES: Readonly<Record<string, WaErrorInfo>> = {
  "100": E(false, "Meta ha rechazado un parámetro de la petición.", "Meta hat einen Parameter der Anfrage abgelehnt."),
  "130429": E(true, "Se ha superado el ritmo de envío permitido. Espera unos minutos.", "Die erlaubte Sendegeschwindigkeit wurde überschritten. Bitte einige Minuten warten."),
  "131000": E(true, "Error general de Meta. Inténtalo de nuevo más tarde.", "Allgemeiner Fehler bei Meta. Bitte später erneut versuchen."),
  "131008": E(false, "Falta un dato obligatorio en el mensaje.", "In der Nachricht fehlt eine Pflichtangabe."),
  "131009": E(false, "Un dato del mensaje no es válido.", "Eine Angabe in der Nachricht ist ungültig."),
  "131021": E(false, "El destinatario no puede ser el propio número de la empresa.", "Der Empfänger darf nicht die eigene Nummer des Unternehmens sein."),
  "131026": E(false, "El mensaje no se pudo entregar: el número no usa WhatsApp, no ha aceptado las condiciones o tiene una versión antigua de la aplicación.", "Die Nachricht konnte nicht zugestellt werden: Die Nummer nutzt kein WhatsApp, hat die Bedingungen nicht akzeptiert oder verwendet eine veraltete App-Version."),
  "131030": E(false, "El número del destinatario no está en la lista de destinatarios permitidos (cuenta de pruebas).", "Die Nummer des Empfängers steht nicht auf der Liste erlaubter Empfänger (Testkonto)."),
  "131031": E(false, "La cuenta de WhatsApp Business está bloqueada por Meta. Revisa el estado en el Administrador de WhatsApp.", "Das WhatsApp-Business-Konto ist von Meta gesperrt. Bitte den Status im WhatsApp-Manager prüfen."),
  "131037": E(false, "Falta aprobar el nombre visible del número en Meta.", "Der angezeigte Name der Nummer muss noch bei Meta freigegeben werden."),
  "131042": E(false, "Hay un problema con el método de pago de Meta: sin él no se pueden enviar mensajes iniciados por la empresa ni plantillas de pago.", "Es gibt ein Problem mit der Zahlungsmethode bei Meta: Ohne sie sind von Unternehmen initiierte Nachrichten und kostenpflichtige Vorlagen nicht möglich."),
  "131045": E(false, "El número no está registrado o certificado en WhatsApp Cloud. Completa el registro desde la configuración.", "Die Nummer ist bei WhatsApp Cloud nicht registriert oder zertifiziert. Bitte die Registrierung in den Einstellungen abschließen."),
  "131047": E(false, "Han pasado más de 24 horas desde el último mensaje del cliente: solo se puede enviar una plantilla aprobada.", "Seit der letzten Nachricht des Kunden sind mehr als 24 Stunden vergangen: Es kann nur eine freigegebene Vorlage gesendet werden."),
  "131048": E(true, "Meta limita los envíos por una tasa alta de denuncias o bloqueos. Reduce los envíos y espera.", "Meta begrenzt den Versand wegen vieler Meldungen oder Blockierungen. Versand reduzieren und abwarten."),
  "131049": E(false, "Meta no ha entregado el mensaje para proteger la experiencia del usuario (límite de mensajes de marketing). No se debe reintentar de inmediato.", "Meta hat die Nachricht zum Schutz der Nutzer nicht zugestellt (Limit für Marketingnachrichten). Nicht sofort erneut versuchen."),
  "131051": E(false, "Tipo de mensaje o archivo no admitido por WhatsApp.", "Nachrichten- oder Dateityp wird von WhatsApp nicht unterstützt."),
  "131052": E(false, "No se pudo descargar el archivo que envió el cliente.", "Die vom Kunden gesendete Datei konnte nicht heruntergeladen werden."),
  "131053": E(false, "No se pudo subir el archivo a Meta (formato o tamaño no válidos).", "Die Datei konnte nicht zu Meta hochgeladen werden (ungültiges Format oder Größe)."),
  "131056": E(true, "Demasiados mensajes seguidos al mismo cliente. Espera un momento.", "Zu viele Nachrichten hintereinander an denselben Kunden. Bitte kurz warten."),
  "132000": E(false, "El número de variables de la plantilla no coincide con el de la plantilla aprobada.", "Die Anzahl der Variablen stimmt nicht mit der freigegebenen Vorlage überein."),
  "132001": E(false, "La plantilla no existe en ese idioma o no está aprobada.", "Die Vorlage existiert in dieser Sprache nicht oder ist nicht freigegeben."),
  "132005": E(false, "El texto traducido de la plantilla es demasiado largo.", "Der übersetzte Text der Vorlage ist zu lang."),
  "132007": E(false, "El contenido de la plantilla incumple las políticas de Meta.", "Der Inhalt der Vorlage verstößt gegen die Richtlinien von Meta."),
  "132012": E(false, "Las variables no tienen el formato que exige la plantilla.", "Die Variablen haben nicht das von der Vorlage geforderte Format."),
  "132015": E(false, "La plantilla está en pausa por mala calidad. Revísala en Meta.", "Die Vorlage ist wegen schlechter Qualität pausiert. Bitte bei Meta prüfen."),
  "132016": E(false, "La plantilla está desactivada por baja calidad mantenida. Crea otra.", "Die Vorlage ist wegen dauerhaft schlechter Qualität deaktiviert. Bitte eine neue erstellen."),
  "133004": E(true, "El servidor de Meta no está disponible ahora. Inténtalo de nuevo más tarde.", "Der Meta-Server ist derzeit nicht erreichbar. Bitte später erneut versuchen."),
  "133010": E(false, "El número de teléfono no está registrado en WhatsApp Cloud.", "Die Telefonnummer ist bei WhatsApp Cloud nicht registriert."),
  "190": E(false, "La clave de acceso de Meta ha caducado o no es válida. Hay que volver a conectar la cuenta.", "Der Zugriffsschlüssel von Meta ist abgelaufen oder ungültig. Das Konto muss neu verbunden werden."),
  "368": E(false, "Meta ha bloqueado temporalmente el envío por incumplir sus políticas.", "Meta hat den Versand wegen eines Richtlinienverstoßes vorübergehend gesperrt."),
};

const UNKNOWN = {
  es: "Meta no ha dado una explicación conocida para este código.",
  de: "Für diesen Code liegt keine bekannte Erklärung von Meta vor.",
};

/** Explicación del código de error de Meta; null si no hay código. Un código desconocido da el aviso genérico. */
export function explainWhatsappError(code: string | null | undefined, lang: WaErrorLang): { text: string; known: boolean; transient: boolean } | null {
  const c = (code ?? "").trim();
  if (!c) return null;
  const info = WA_ERROR_CODES[c];
  return info ? { text: info[lang], known: true, transient: info.transient } : { text: UNKNOWN[lang], known: false, transient: false };
}
