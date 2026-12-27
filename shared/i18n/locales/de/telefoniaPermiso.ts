import type { Mirror } from "../../core";
import type es from "../es/telefoniaPermiso";

/** Telefonie: Zugang zur Verwaltung im internen Unternehmen (Unternehmensberechtigung, Lizenz und Mi-Big-Elephant-Sitzung). */
export default {
  title: "Telefonie-Verwaltung",
  description: "Die Verwaltung der Telefonie von Big Elephant braucht drei voneinander unabhängige Dinge: verifizierte Unternehmenssitzung, Verwaltungsberechtigung und eine Phone- oder Voice-Lizenz.",
  pathLabel: "Autorisierter Weg:",
  footnote: "Diese Seite informiert nur. Über jede Aktion entscheidet der Server, der Nicht-Autorisiertes ablehnt.",
  session_unverifiable: {
    title: "Ihre Unternehmenssitzung kann nicht verifiziert werden",
    text: "Zur Verwaltung der Telefonie müssen Sie über Mi Big Elephant einsteigen. Falls Sie das schon getan haben, ist die Sitzung abgelaufen oder konnte nicht mit der Steuerungsebene abgeglichen werden.",
    path: "Kehren Sie zum zentralen CRM zurück, öffnen Sie Mi Big Elephant und gehen Sie erneut in die Telefonie. Direkter Einstieg ins Panel mit Benutzername und Passwort genügt nicht.",
  },
  no_capability: {
    title: "Sie benötigen die Berechtigung zur Telefonie-Verwaltung",
    text: "Ihre Sitzung ist gültig, aber Ihrer Person fehlt die Berechtigung «Telefonie verwalten». Lizenz oder Administratorrolle gewähren sie nicht automatisch.",
    path: "Bitten Sie einen Superadministrator, sie Ihnen unter Mi Big Elephant → Berechtigungen zu erteilen, und steigen Sie neu ein, damit Ihre Sitzung sie enthält.",
  },
  no_panel_role: {
    title: "Ihre Panelrolle erlaubt keine Telefonie-Verwaltung",
    text: "Sie haben die Berechtigung zur Telefonie-Verwaltung, doch sie ersetzt nicht die Panelrolle: Zusätzlich muss das Unternehmens-Panel verwaltet werden dürfen.",
    path: "Bitten Sie einen Superadministrator, Ihre Rolle und Berechtigungen unter Mi Big Elephant → Berechtigungen zu prüfen, und steigen Sie neu ein.",
  },
  no_license: {
    title: "Die Telefonie ist im Unternehmen nicht aktiv",
    text: "Sie haben die Verwaltungsberechtigung, aber weder Elephant Phone noch Elephant Voice ist aktiv. Berechtigung und Lizenz sind voneinander unabhängig.",
    path: "Aktivieren Sie Phone oder Voice unter Mi Big Elephant → Module (mit der erforderlichen Kostenfreigabe) und kehren Sie hierher zurück.",
  },
} satisfies Mirror<typeof es>;
