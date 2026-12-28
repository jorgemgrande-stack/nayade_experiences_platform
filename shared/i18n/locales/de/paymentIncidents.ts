import type { Mirror } from "../../core";
import type es from "../es/paymentIncidents";

export default {
  title: "Zahlungen mit Problemen",
  intro: "Zahlungen, bei denen jemand eingreifen muss. Nichts wird automatisch abgebucht oder erstattet. Die Texte zum letzten Fehler sind auf Spanisch.",
  loading: "Wird geladen...",
  error: "Die Vorfälle konnten nicht geladen werden",
  empty: "Es gibt keine Zahlungen mit Problemen.",
  col: { company: "Firma", date: "Datum", order: "Bestellung", amount: "Betrag", gateway: "Zahlungsanbieter", type: "Art", state: "Status", attempts: "Versuche", lastError: "Letzter Fehler", action: "Offene Aufgabe" },
  type: {
    charged_without_service: "Bezahlt ohne Leistung",
    double_charge: "Doppelte Abbuchung",
    charge_on_cancelled: "Zahlung auf Storniertes",
    step_failed: "Schritt nicht abgeschlossen",
    unknown_result: "Ergebnis unbekannt",
    mail_blocked: "E-Mail nicht gesendet",
    retrying: "Neuer Versuch läuft",
  },
  state: { failed: "Fehlgeschlagen", unknown: "Unbekannt", blocked: "Zurückgehalten", pending: "Ausstehend", review: "Zu prüfen", open: "Offen" },
  action: {
    charged_without_service: "Prüfe die Abbuchung beim Zahlungsanbieter und bearbeite die Bestellung von Hand oder erstatte sie.",
    double_charge: "Prüfe beide Abbuchungen beim Zahlungsanbieter und erstatte die überzählige.",
    charge_on_cancelled: "Entscheide, ob der Betrag erstattet oder die Reservierung bedient wird.",
    step_failed: "Schließe den Schritt von Hand in der Detailansicht ab.",
    unknown_result: "Prüfe, ob es angekommen ist, bevor du es wiederholst.",
    mail_blocked: "Kontaktiere den Kunden, falls es noch sinnvoll ist.",
    retrying: "Wird automatisch wiederholt; prüfe, ob es so bleibt.",
  },
} satisfies Mirror<typeof es>;
