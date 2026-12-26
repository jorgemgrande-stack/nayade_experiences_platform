import type { Mirror } from "../../core";
import type es from "../es/be";

/** Big Elephant Admin 2.0: eigene Texte der neuen Ebene des Administrators (Befehlspalette, Brotkrumen, Umschalter). */
export default {
  palette: {
    open: "Suchen oder gehen zu… (Strg+K)",
    openShort: "Suchen",
    title: "Zu einer Seite gehen oder eine Aktion ausführen",
    description: "Tippe, um die Seiten zu filtern, auf die du Zugriff hast.",
    placeholder: "Seite oder Aktion eingeben…",
    empty: "Keine Treffer unter den Seiten, auf die du Zugriff hast.",
    groupActions: "Aktionen",
    groupScreens: "Seiten",
    toggleTheme: "Zwischen hellem und dunklem Modus wechseln",
    switchOff: "Zur bisherigen Oberfläche zurückkehren (nur in diesem Browser)",
    help: "Hilfe öffnen",
    hint: "Strg+K",
    companyOn: "Neue Oberfläche für das ganze Unternehmen aktivieren",
    companyOff: "Neue Oberfläche für das ganze Unternehmen deaktivieren",
    inviteLabel: "Neue Oberfläche testen",
    inviteTitle: "Neue Oberfläche des Administrators für das ganze Unternehmen aktivieren (Pilot)",
    inviteDone: "Neue Oberfläche aktiviert. Über Strg+K kommst du zur bisherigen zurück.",
    companyOnDone: "Neue Oberfläche für das Unternehmen aktiviert. Jede Person kann in ihrem Browser zur bisherigen zurückkehren.",
    companyOffDone: "Neue Oberfläche für das Unternehmen deaktiviert.",
  },
  crumbs: {
    label: "Navigationspfad",
    home: "Start",
  },
  switch: {
    banner: "Du testest die neue Oberfläche von Big Elephant.",
    back: "Zur bisherigen zurück",
  },
} satisfies Mirror<typeof es>;
