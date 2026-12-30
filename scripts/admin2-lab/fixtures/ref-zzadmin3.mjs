/** Admin 3.0: licencias de módulo, rol, telefonía y datos ficticios de Elephant Academy para los escenarios por producto. */
import { DAY, NOW } from "./util.mjs";

const PERFILES_ADMIN3 = new Set(["academia", "solostudio", "solovoz", "solorecepcion", "solowhatsapp", "connect", "ecosistema", "restringido", "estados"]);
const MODULOS = { academia: ["learning"], ecosistema: ["learning"], restringido: ["learning"], estados: ["learning"] };
const TELEFONIA = new Set(["solovoz", "solowhatsapp", "connect", "ecosistema", "restringido"]);
const ok = (data) => ({ status: "ok", data });

const nombres = ["Alumna Uno", "Alumno Dos", "Alumna Tres", "Alumno Cuatro", "Alumna Cinco", "Alumno Seis"];
const matriculas = nombres.map((userName, i) => ({
  id: 60 - i, userId: 100 + i, userName, userEmail: `alumno${i + 1}@ejemplo.invalid`, clientId: null, courseId: i % 3 === 0 ? 2 : 1, status: "active", source: i % 2 ? "payment" : "grant",
  startsAt: NOW - (i + 2) * DAY, endsAt: i === 1 ? NOW + 4 * DAY : NOW + 90 * DAY, experienceId: null, variantId: null, paymentRef: i % 2 ? "PED-EJ-1" : null, grantReason: i % 2 ? null : "Beca de ejemplo",
  moduleIds: [1], createdAt: NOW - (i + 2) * DAY, pendingActivationDays: null, modules: [],
}));
const curso = (id, title, status, verified, pending) => ({
  id, slug: `curso-${id}`, title, language: "es", status, sourceNote: null, modules: [1, 2, 3].map((p) => ({ id: id * 10 + p, position: p, title: `Módulo ${p}` })),
  coverage: { byKind: {}, files: { verified, pending } }, pending: [],
});

const idioma = () => ({ locale: globalThis.__labLocale ?? "es" });

// Favoritos del menú: se guardan en memoria mientras dura el laboratorio
const favoritos = {
  "navFavorites.get": () => ({ hrefs: globalThis.__labFav ?? [] }),
  "navFavorites.set": (entrada) => { globalThis.__labFav = entrada?.json?.hrefs ?? entrada?.hrefs ?? []; return { persisted: true }; },
};

export default (esc) => {
  if (!PERFILES_ADMIN3.has(esc.id)) return { "uiLocale.get": idioma, ...favoritos };
  const modulos = MODULOS[esc.id] ?? [];
  const out = { ...favoritos, "uiLocale.get": idioma, "modules.active": { modules: modulos, navigation: [] } };
  // La pantalla «No incluido en tu plan» lee el catálogo de Connect
  out["connect.catalog"] = { items: [] };
  // Los fixtures anteriores sustituyen las licencias: los estados de contratación se fijan aquí, que se carga el último
  if (esc.id === "estados") {
    const ov = esc.fixtures["subscription.overview"];
    const web = ["cms-editor", "cms-domain", "cms-pages-forms", "cms-blog", "cms-seo", "seo-control", "geo-control", "ads-manager"];
    out["subscription.overview"] = { ...ov, visible: ["admin-panel", "admin-users", ...web], readOnly: web, setupPending: ["whatsapp-ai", "voice-ai", "reception-ai"] };
  }
  if (TELEFONIA.has(esc.id)) out["zadarma.status"] = { enabled: true, configured: false };
  // Contadores de «Pendientes» del Inicio (telefonía); sin ellos la portada no puede pintarse
  out["zadarma.deskOverview"] = { since: 0, timeZone: "Europe/Madrid", counts: { received: 0, made: 0, missed: 0, answeredByAi: 0, answered: 0, pendingCallbacks: 0 }, recent: [], sync: { state: "ok" } };
  if (esc.id === "restringido") out["auth.me"] = { id: 2, openId: "lab-agente", name: "Empleada Ejemplo", email: "empleada@ejemplo.invalid", role: "agente", isActive: true, tenantId: "casa-ejemplo" };
  if (modulos.includes("learning")) {
    Object.assign(out, {
      "coreHome.academy": {
        activeStudents: ok({ count: 34 }), newEnrollments: ok({ count: 6, demo: 0 }), expiring: ok({ count: 1, days: 7 }), publishedCourses: ok({ count: 1 }),
        storage: ok({ bytes: 9.4 * 1024 ** 3, files: 64, limitBytes: 25 * 1024 ** 3 }), href: "/admin/formacion",
      },
      "learning.admin.courses": [curso(1, "Curso de ejemplo: respiración consciente", "published", 48, 0), curso(2, "Curso de ejemplo: iniciación", "draft", 12, 3)],
      "learning.admin.enrollments": matriculas,
      "learning.admin.pendingOrders": [], "learning.admin.pendingQuotes": [],
    });
  }
  return out;
};
