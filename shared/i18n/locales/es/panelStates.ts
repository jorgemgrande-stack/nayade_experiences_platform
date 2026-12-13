/** Textos de los estados comunes del panel (carga, error, no incluido) y de las tarjetas KPI. */
export default {
  loading: "Cargando…",
  notIncluded: {
    title: "No incluido en tu plan",
    canUpgrade: "Esta sección no forma parte de lo que tu empresa tiene contratado. Puedes añadirla cuando quieras.",
    cannotUpgrade: "Esta sección no forma parte de lo que tu empresa tiene contratado. Puedes ver qué incluye y pedir a la persona que administra la cuenta que la añada.",
    upgrade: "Amplía tu empresa",
    home: "Volver al inicio",
  },
  pendingSetup: {
    title: "Pendiente de configuración",
    body: "Ya tienes este módulo contratado. Completa su configuración (por ejemplo, conectar tu cuenta) para empezar a usarlo; hasta entonces no se puede enviar ni operar con él.",
  },
  module: {
    phase: { setup: "Pendiente de configuración", awaiting_activation: "Conectado · pendiente de activación", operational: "Operativo", read_only: "Solo lectura" },
    step: { done: "hecho", todo: "pendiente", error: "ha fallado", later: "se hace con el módulo activo" },
    progress: "{done} de {total} pasos completados",
    menuPending: "Pendiente de configuración",
    backWhatsapp: "Volver al asistente de WhatsApp IA",
    backCampanas: "Volver a la configuración de Campañas",
    backBrevo: "Volver a Email marketing con Brevo",
    activationTitle: "Pendiente de activación",
    activationBody: "Ya tienes este módulo contratado. El equipo de Elephant lo activa al iniciar la puesta en marcha; escríbenos desde Soporte.",
    support: "Ir a Soporte",
  },
  errorTitle: "Algo no ha ido bien",
  retry: "Reintentar",
  kpiVsPrevious: "{change} vs mes anterior",
};
