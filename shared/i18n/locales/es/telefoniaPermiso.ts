/** Telefonía: acceso a la gestión en la empresa interna (permiso corporativo, licencia y sesión de Mi Big Elephant). */
export default {
  title: "Gestión de telefonía",
  description: "La gestión de la telefonía de Big Elephant necesita tres cosas independientes: sesión corporativa verificada, permiso de gestión y licencia Phone o Voice.",
  pathLabel: "Camino autorizado:",
  footnote: "Esta pantalla solo te informa. Quien decide en cada acción es el servidor, que registra y rechaza lo que no esté autorizado.",
  session_unverifiable: {
    title: "No se puede verificar tu sesión corporativa",
    text: "Para gestionar la telefonía hay que entrar desde Mi Big Elephant. Si ya lo hiciste, tu sesión ha caducado o no se ha podido contrastar con el plano de control.",
    path: "vuelve al CRM central, abre Mi Big Elephant y entra de nuevo en Telefonía. No sirve entrar directamente al panel con usuario y contraseña.",
  },
  no_capability: {
    title: "Necesitas el permiso de gestión de telefonía",
    text: "Tu sesión es válida, pero tu persona no tiene el permiso «Gestionar telefonía». Tener licencia o ser administrador no lo concede por defecto.",
    path: "pide a un superadministrador que te lo conceda en Mi Big Elephant → Permisos y vuelve a entrar para que tu sesión lo incluya.",
  },
  no_panel_role: {
    title: "Tu rol de panel no permite administrar la telefonía",
    text: "Tienes el permiso de gestión de telefonía, pero ese permiso no sustituye al rol de panel: hace falta además administrar el panel de la empresa.",
    path: "pide a un superadministrador que revise tu rol y tus permisos en Mi Big Elephant → Permisos y vuelve a entrar.",
  },
  no_license: {
    title: "La telefonía no está activa en la empresa",
    text: "Tienes el permiso de gestión, pero la empresa no tiene activo Elephant Phone ni Elephant Voice. El permiso y la licencia son independientes.",
    path: "activa Phone o Voice en Mi Big Elephant → Módulos (con la autorización de costes que corresponda) y vuelve a esta pantalla.",
  },
} as const;
