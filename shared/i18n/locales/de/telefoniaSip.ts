import type { Mirror } from "../../core";
import type es from "../es/telefoniaSip";

/** Telefonie · SIP-Zugangsdaten der Nebenstelle für den Sprachagenten (getrennt von den API-Schlüsseln). */
export default {
  title: "SIP-Nebenstelle für den Sprachagenten",
  help: "Der Sprachagent verbindet sich als Nebenstelle Ihrer Zadarma-Telefonanlage. Verwendet werden Benutzer und SIP-Passwort dieser Nebenstelle (nicht die API-Schlüssel). Sie werden verschlüsselt in Ihrem Unternehmen gespeichert und nicht mehr angezeigt.",
  configured: "Verbunden als {login}",
  notConfigured: "Keine SIP-Zugangsdaten",
  pbxId: "Nummer der Telefonanlage",
  extension: "Nebenstelle",
  password: "SIP-Passwort der Nebenstelle",
  passwordHelp: "Sie erzeugen es in Ihrem Zadarma-Konto: Meine Telefonanlage → Nebenstellen. Elephant erstellt oder liest es nicht beim Anbieter.",
  save: "SIP-Zugangsdaten speichern",
  replace: "Zugangsdaten ersetzen",
  remove: "SIP-Zugangsdaten entfernen",
  removeConfirm: "Sie werden aus Elephant gelöscht. Um das Passwort auch bei Zadarma ungültig zu machen, ändern Sie es in Ihrem Konto.",
  saved: "SIP-Zugangsdaten gespeichert",
  removed: "SIP-Zugangsdaten entfernt",
  outsideTitle: "Schritte außerhalb von Elephant",
  needAccount: "Verbinden Sie zuerst Ihr Telefoniekonto.",
} as const satisfies Mirror<typeof es>;
