/** Telefonía · credenciales SIP de la extensión para el agente de voz (separadas de las claves de la API). */
export default {
  title: "Extensión SIP para el agente de voz",
  help: "El agente de voz se conecta como una extensión de tu centralita de Zadarma. Usa el usuario y la contraseña SIP de esa extensión (no las claves de la API). Se guardan cifradas en tu empresa y no se vuelven a mostrar.",
  configured: "Conectada como {login}",
  notConfigured: "Sin credenciales SIP",
  pbxId: "Número de centralita",
  extension: "Extensión",
  password: "Contraseña SIP de la extensión",
  passwordHelp: "La generas en tu panel de Zadarma: Mi Centralita → Extensiones. Elephant no la crea ni la lee del proveedor.",
  save: "Guardar credenciales SIP",
  replace: "Sustituir credenciales",
  remove: "Quitar credenciales SIP",
  removeConfirm: "Se borrarán de Elephant. Para invalidar la contraseña también en Zadarma, cámbiala en tu panel.",
  saved: "Credenciales SIP guardadas",
  removed: "Credenciales SIP quitadas",
  outsideTitle: "Pasos que se hacen fuera de Elephant",
  needAccount: "Primero conecta tu cuenta de telefonía.",
} as const;
