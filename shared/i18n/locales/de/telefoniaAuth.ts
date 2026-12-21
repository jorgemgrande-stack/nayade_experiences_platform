/** Telefonie · Nachweis der Autorisierung des Zadarma-Kontoinhabers zur Konfiguration seiner Telefonanlage. */
export default {
  loadFailed: "Die Autorisierung des Zadarma-Kontoinhabers konnte nicht geladen werden. Laden Sie die Seite neu.",
  title: "Autorisierung des Zadarma-Kontoinhabers",
  help: "Elephant Connect konfiguriert Ihre Telefonanlage bei Zadarma mit den Schlüsseln Ihres eigenen Kontos. Halten Sie fest, dass der Inhaber dieses Kontos dies autorisiert. Dieser Nachweis gibt niemandem neue Zugriffe: Nur wer die Telefonanlage ohnehin verwaltet, kann ihn sehen, anlegen oder widerrufen.",
  state: { none: "Keine Autorisierung erfasst", granted: "Autorisiert von {holder} am {date}" },
  realNeeded: "Beim echten Konto setzt das Anwenden der Telefonanlage bei Zadarma diesen Nachweis voraus. In der Simulation wird er nur vermerkt.",
  holder: "Name des Zadarma-Kontoinhabers",
  statement: "Ich bestätige, dass der Inhaber des Zadarma-Kontos Elephant Connect autorisiert, seine Telefonanlage über die API zu konfigurieren, und dass ich dies jederzeit hier widerrufen kann.",
  grant: "Autorisierung erfassen",
  revoke: "Autorisierung widerrufen",
  revokeConfirm: "Autorisierung widerrufen? Änderungen der Telefonanlage können dann erst nach einer neuen Autorisierung bei Zadarma angewendet werden.",
  granted: "Autorisierung erfasst",
  revoked: "Autorisierung widerrufen",
  history: "Verlauf",
  ev: { granted: "Erfasst", revoked: "Widerrufen" },
};
