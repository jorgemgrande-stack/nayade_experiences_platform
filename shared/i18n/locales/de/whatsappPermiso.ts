import type { Mirror } from "../../core";
import type es from "../es/whatsappPermiso";

/** WhatsApp IA: Zugang zur Verwaltung im internen Unternehmen (Unternehmensberechtigung, Panel-Rolle und Mi-Big-Elephant-Sitzung). */
export default {
  pathLabel: "Autorisierter Weg:",
  footnote: "Sie können den Posteingang weiter nutzen und mit Ihrem Team antworten. Über jede Verwaltungsaktion entscheidet der Server, der Nicht-Autorisiertes ablehnt.",
  session_unverifiable: {
    title: "Ihre Unternehmenssitzung kann nicht verifiziert werden",
    text: "Konfiguration, KI, Wissen und die Meta-Verbindung werden nur über Mi Big Elephant verwaltet. Ihre Sitzung ist abgelaufen oder konnte nicht mit der Steuerungsebene abgeglichen werden.",
    path: "zurück zum zentralen CRM, Mi Big Elephant öffnen und WhatsApp IA erneut aufrufen. Direktes Anmelden im Panel mit Benutzername und Passwort genügt nicht.",
  },
  no_capability: {
    title: "Sie benötigen die Berechtigung zur Verwaltung von WhatsApp IA",
    text: "Ihre Sitzung ist gültig, aber Ihre Person hat die Berechtigung «WhatsApp IA verwalten» nicht. Panel-Administrator zu sein oder eine Lizenz des Unternehmens verleiht sie nicht standardmäßig.",
    path: "bitten Sie einen Superadministrator, sie Ihnen in Mi Big Elephant → Berechtigungen zu erteilen, und melden Sie sich erneut an, damit Ihre Sitzung sie enthält.",
  },
  no_panel_role: {
    title: "Ihre Panel-Rolle erlaubt keine Verwaltung von WhatsApp IA",
    text: "Sie haben die Berechtigung zur Verwaltung von WhatsApp IA, sie ersetzt aber nicht die Panel-Rolle: zusätzlich wird die Verwaltung des Unternehmenspanels benötigt.",
    path: "bitten Sie einen Superadministrator, Ihre Rolle und Berechtigungen in Mi Big Elephant → Berechtigungen zu prüfen, und melden Sie sich erneut an.",
  },
} as const satisfies Mirror<typeof es>;
