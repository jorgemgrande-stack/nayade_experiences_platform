import type es from "../es/connectSetup";

const de: typeof es = {
  badge: { optional: "Optional", unverified: "Nicht geprüft", verified: "Geprüft", saved: "Gespeichert", notSaved: "Nicht gespeichert", failed: "Abgelehnt" },
  conn: {
    credentials: "Zugangsdaten",
    connection: "Verbindung zum Anbieter",
    open: "Integrationen öffnen",
    change: "In Integrationen ändern",
    test: "Verbindung testen",
    choose: "Was möchtest du verbinden?",
    check: "Speichere die Zugangsdaten unter Integrationen und tippe auf «Verbindung testen»: Geprüft ist sie nur, wenn der Anbieter antwortet.",
    noCheck: "Dieser Anbieter bietet noch keine Prüfung: Die Zugangsdaten sind gespeichert, aber nicht geprüft.",
  },
  activation: {
    label: "Aktivierung",
    ready: "Alles Nötige ist bereit. Das Elephant-Team aktiviert das Modul beim Start der Einrichtung.",
    notReady: "Das Elephant-Team aktiviert das Modul beim Start der Einrichtung. Schließe vorher die früheren Schritte ab.",
    done: "Das Modul ist aktiviert.",
    ask: "Aktivierung anfragen",
    blocked: "Bis dahin kann das Modul nicht genutzt werden.",
  },
  head: {
    review: "Verbindung prüfen",
    connect: "Konto verbinden",
    back: "Zurück zum Modul",
    prepare: "In der Zwischenzeit kannst du vorbereiten:",
    adminOnly: "Die Einrichtung übernimmt eine Person mit Administrationsrecht. Bitte sie darum.",
    notReadyTitle: "Du kannst dieses Modul noch nicht nutzen",
    notReadyBody: "Es ist gebucht und noch nicht aktiviert. Sobald es aktiv ist, siehst du es hier.",
    unverified: "Es gibt gespeicherte, noch nicht geprüfte Zugangsdaten.",
  },
  reception: {
    title: "Richte deine Rezeption ein",
    description: "Lege fest, was sie weiß und worüber sie antwortet. Vor der Aktivierung bedient sie niemanden.",
    assistant: { label: "Der Assistent", intro: "Gib ihm einen Namen und beschreibe dein Unternehmen. Aktiviere ihn im Formular und speichere.", check: "Der Assistent ist aktiviert und die Beschreibung deines Unternehmens ist gespeichert." },
    knowledge: { label: "Was er weiß", intro: "Häufige Fragen, Leistungen und Hinweise deines Unternehmens. Zusätzlich kann er deinen veröffentlichten Katalog nutzen.", check: "Mindestens ein Inhalt ist gespeichert." },
    channel: {
      label: "Kanäle",
      intro: "Wähle mindestens einen Kanal: den Chat deiner Website oder Anrufe mit deinem Vapi-Konto.",
      check: "Der Chat ist aktiviert, oder der Sprachassistent ist in Vapi angelegt und aktuell.",
      chat: "Website-Chat",
      voice: "Anrufe",
      chatOn: "Chat unter «Der Assistent» aktiviert",
      enableChat: "Website-Chat aktivieren",
      chatClosed: "Der Chat-Link antwortet erst, wenn das Modul aktiv ist.",
      apiKey: "Vapi-Zugangsschlüssel",
      secret: "Prüfschlüssel für Anrufe",
      synced: "Sprachassistent in Vapi",
      where: "Auf dashboard.vapi.ai unter «API Keys» den «Private Key» verwenden. Den Prüfschlüssel wählst du selbst (mindestens 24 Zeichen).",
      sync: "Assistenten in Vapi anlegen",
      resync: "Assistenten in Vapi aktualisieren",
    },
    test: { label: "Erster Test", later: "Getestet wird mit aktivem Modul: im Chat schreiben oder deine Nummer anrufen.", now: "Schreibe im Chat oder rufe deine Nummer an und prüfe das Gespräch im Verlauf." },
  },
};

export default de;
