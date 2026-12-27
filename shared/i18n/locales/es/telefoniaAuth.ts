/** Telefonía · registro de la autorización del titular de la cuenta de Zadarma para configurar su centralita. */
export default {
  loadFailed: "No se pudo cargar la autorización del titular de la cuenta de Zadarma. Vuelve a cargar la página.",
  title: "Autorización del titular de Zadarma",
  help: "Elephant Connect configura tu centralita en Zadarma con las claves de tu propia cuenta. Deja constancia de que el titular de esa cuenta lo autoriza. Este registro no da acceso a nadie nuevo: solo quien ya administra la centralita puede verlo, crearlo o revocarlo.",
  state: { none: "Sin autorización registrada", granted: "Autorizado por {holder} el {date}" },
  realNeeded: "Con la cuenta real, aplicar la centralita en Zadarma exige este registro. En simulación solo se anota.",
  holder: "Nombre del titular de la cuenta de Zadarma",
  statement: "Confirmo que el titular de la cuenta de Zadarma autoriza a Elephant Connect a configurar su centralita mediante la API y que puedo revocarlo en cualquier momento desde aquí.",
  grant: "Registrar autorización",
  revoke: "Revocar autorización",
  revokeConfirm: "¿Revocar la autorización? Dejarán de poder aplicarse cambios de la centralita en Zadarma hasta registrar una nueva.",
  granted: "Autorización registrada",
  revoked: "Autorización revocada",
  history: "Historial",
  ev: { granted: "Registrada", revoked: "Revocada" },
};
