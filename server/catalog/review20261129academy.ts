/**
 * Revisión del catálogo del 29/11/2026 — Elephant Academy transversal, Fase 2C: ficha `connect-academy` «Próximamente».
 *
 * Una SOLA definición técnica para Elephant Connect y Elephant Net: capacidad `learning` (mismo id que el módulo
 * `learning`; `academy` es solo el nombre comercial). Sin precio, sin Price de Stripe, sin compra: el estado es
 * «Próximamente» hasta que Dirección apruebe precio y condiciones (Fase 3). La semilla solo CREA lo que falta; publicar la
 * ficha en la BD de production es un paso protegido (no forma parte de este cambio).
 *
 * Los textos describen SOLO funciones que existen hoy (Core: server/routers/learning.ts, learningRoutes.ts, /mi-formacion,
 * /admin/formacion): cursos con módulos y lecciones, bloques de texto, vídeo, audio, PDF y enlaces, matrícula por alumno con
 * ventanas por módulo, aula privada, progreso, editor con borrador y versiones, importación. No se prometen certificados,
 * SCORM, límites de alumnos ni cuotas, que no existen.
 */
export const REVIEW_ID_2026_11_29_ACADEMY = "revision-catalogo-2026-11-29-academy";

export const ACADEMY_KEY = "connect-academy";

export const EVIDENCE_ACADEMY_2026_11_29 =
  "Fase 1 de Elephant Academy transversal (29/11/2026): motor Learning único por empresa (tablas learning_*, router learning, /api/learning, aula /mi-formacion, administración /admin/formacion), operativo en Quantum; licencia hoy solo de módulo (tenant_entitlements). Capacidad `learning` registrada en la Fase 2; sin precio ni compra hasta aprobación de Dirección.";

export const ACADEMY_COPY = {
  name: "Elephant Academy",
  tagline: "Crea tu propia academia online dentro de tu empresa.",
  description:
    "Crea tu propia academia online: organiza cursos en módulos y lecciones, gestiona a tus alumnos y ofrece formación desde tu web y tu panel de Big Elephant. Vídeo, audio, PDF y texto en un aula privada, con acceso por alumno y progreso.",
  includes: [
    "Cursos con módulos y lecciones",
    "Contenido en texto, vídeo, audio, PDF y enlaces",
    "Aula privada para cada alumno con su progreso",
    "Matrículas por alumno, con acceso por módulos y ventanas de fechas",
    "Editor con borrador, publicación y versiones",
  ],
  requirements: ["Se suma a tu plan Elephant Core (necesita la tienda y los pedidos de Elephant Core). Todavía no se puede contratar."],
  forWho: "Empresas que quieren ofrecer formación o cursos a sus clientes.",
} as const;
