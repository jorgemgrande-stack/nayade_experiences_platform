/** WhatsApp IA: acceso a la gestión en la empresa interna (permiso corporativo, rol de panel y sesión de Mi Big Elephant). */
export default {
  pathLabel: "Camino autorizado:",
  footnote: "Puedes seguir usando la bandeja y respondiendo con tu equipo. Quien decide en cada acción de gestión es el servidor, que rechaza lo que no esté autorizado.",
  session_unverifiable: {
    title: "No se puede verificar tu sesión corporativa",
    text: "La configuración, la IA, el conocimiento y la conexión con Meta solo se gestionan entrando desde Mi Big Elephant. Tu sesión ha caducado o no se ha podido contrastar con el plano de control.",
    path: "vuelve al CRM central, abre Mi Big Elephant y entra de nuevo en WhatsApp IA. No sirve entrar directamente al panel con usuario y contraseña.",
  },
  no_capability: {
    title: "Necesitas el permiso de administración de WhatsApp IA",
    text: "Tu sesión es válida, pero tu persona no tiene el permiso «Administrar WhatsApp IA». Ser administrador del panel o que la empresa tenga la licencia no lo concede por defecto.",
    path: "pide a un superadministrador que te lo conceda en Mi Big Elephant → Permisos y vuelve a entrar para que tu sesión lo incluya.",
  },
  no_panel_role: {
    title: "Tu rol de panel no permite administrar WhatsApp IA",
    text: "Tienes el permiso de administración de WhatsApp IA, pero no sustituye al rol de panel: hace falta además administrar el panel de la empresa.",
    path: "pide a un superadministrador que revise tu rol y tus permisos en Mi Big Elephant → Permisos y vuelve a entrar.",
  },
} as const;
