import type { Mirror } from "../../core";
import type es from "../es/catalogLanguage";

export default {
  filter: { all: "Alle", pending: "Ausstehend", label: "Status der Übersetzung" },
  summary: "{validated} veröffentlicht · {changes} mit unveröffentlichten Änderungen · {draft} im Entwurf · {untranslated} nicht übersetzt",
  summaryChildren: "{n} mit unveröffentlichten Optionen oder Terminen",
  openIn: "In {language} öffnen",
  textsIn: "Texte auf {language}",
  originalName: "Originalname: {name}",
  childrenPending: "{n} Optionen oder Termine unveröffentlicht",
  notPublicLanguage: "{language} ist noch nicht öffentlich: Was du hier veröffentlichst, erscheint, sobald du die Sprache aktivierst.",
  noneForFilter: "Keine ausstehenden Einträge auf {language}.",
  sharedNote: "Preise, Plätze, Termine, Bestand und Kaufregeln gelten für alle Sprachen gemeinsam.",
  loadError: "Der Übersetzungsstatus konnte nicht gelesen werden: {error}",
  fichaState: "Version auf {language}",
  panel: {
    title: "Sprachen · {title}",
    description: "Übersetze die öffentlichen Texte dieses Eintrags in jede Sprache der Website. Speichern erzeugt einen Entwurf; „Prüfen und veröffentlichen“ zeigt ihn in dieser Sprache auf der Website.",
    loading: "Wird geladen …",
    loadError: "Konnte nicht geladen werden: {error}",
    gone: "Dieser Eintrag existiert nicht mehr.",
    singleBefore: "Deine Website hat nur eine Sprache. Füge unter ",
    singleAfter: " eine weitere hinzu, um diesen Eintrag zu übersetzen.",
    languageTab: "Sprache",
    notPublished: "{language} ist noch keine öffentliche Sprache der Website: Was du hier veröffentlichst, erscheint, sobald du sie aktivierst.",
  },
  location: { menu: "Sprachen" },
  pack: { menu: "Sprachen" },
} satisfies Mirror<typeof es>;
