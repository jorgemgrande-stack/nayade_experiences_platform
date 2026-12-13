import type { Mirror } from "../../core";
import type es from "../es/panelStates";

export default {
  loading: "Wird geladen…",
  notIncluded: {
    title: "Nicht in deinem Tarif enthalten",
    canUpgrade: "Dieser Bereich gehört nicht zu dem, was dein Unternehmen gebucht hat. Du kannst ihn jederzeit hinzufügen.",
    cannotUpgrade: "Dieser Bereich gehört nicht zu dem, was dein Unternehmen gebucht hat. Du kannst nachsehen, was er enthält, und die Person, die das Konto verwaltet, bitten, ihn hinzuzufügen.",
    upgrade: "Dein Unternehmen erweitern",
    home: "Zurück zur Startseite",
  },
  pendingSetup: {
    title: "Einrichtung ausstehend",
    body: "Du hast dieses Modul bereits gebucht. Schließe die Einrichtung ab (zum Beispiel dein Konto verbinden), um es zu nutzen; bis dahin kannst du damit nichts senden oder bearbeiten.",
  },
  module: {
    phase: { setup: "Einrichtung ausstehend", awaiting_activation: "Verbunden · Aktivierung ausstehend", operational: "Betriebsbereit", read_only: "Nur Lesen" },
    step: { done: "erledigt", todo: "offen", error: "fehlgeschlagen", later: "erfolgt mit aktivem Modul" },
    progress: "{done} von {total} Schritten erledigt",
    menuPending: "Einrichtung ausstehend",
    backWhatsapp: "Zurück zum WhatsApp-KI-Assistenten",
    backCampanas: "Zurück zur Einrichtung der Kampagnen",
    backBrevo: "Zurück zum E-Mail-Marketing mit Brevo",
    activationTitle: "Aktivierung ausstehend",
    activationBody: "Du hast dieses Modul bereits gebucht. Das Elephant-Team aktiviert es zu Beginn der Einrichtung; schreib uns über den Support.",
    support: "Zum Support",
  },
  errorTitle: "Etwas ist schiefgelaufen",
  retry: "Erneut versuchen",
  kpiVsPrevious: "{change} ggü. Vormonat",
} satisfies Mirror<typeof es>;
