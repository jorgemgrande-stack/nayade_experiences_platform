/**
 * authGuard.ts — Middleware Express de protección de rutas tRPC.
 *
 * Intercepta peticiones a /api/trpc que correspondan a procedimientos protegidos
 * (cualquier cosa que no sea una lista blanca de rutas públicas) y devuelve 401
 * si no hay sesión válida.
 *
 * Esto añade una capa de seguridad a nivel de red, complementando el
 * `protectedProcedure` de tRPC que ya valida la sesión en el contexto.
 *
 * Funciona en ambos modos:
 *  - LOCAL_AUTH=true → verifica cookie JWT propia (nayade_session)
 *  - Manus OAuth     → verifica cookie de sesión del SDK de Manus
 *
 * IMPORTANTE: Esta lista debe incluir TODOS los procedimientos que se llaman
 * desde páginas públicas (sin login). Si falta alguno, los usuarios sin sesión
 * (incluyendo móviles/Safari sin cookies de admin) recibirán 401.
 */

import type { Request, Response, NextFunction } from "express";
import { verifySessionToken } from "./localAuth";
import { authUnavailableBody, isAuthRejection, logAuthUnavailable, toAuthUnavailable } from "./_core/authAvailability";
import { readSessionToken } from "./_core/sessionCookie";
import { getSupportIdentity } from "./_core/support/session";
import { sdk } from "./_core/sdk";

// ─── Rutas tRPC completamente públicas (no requieren sesión) ─────────────────
// Formato: "router.procedure" tal como aparece en la URL de tRPC
// Ejemplo: /api/trpc/auth.me → "auth.me"
export const PUBLIC_TRPC_ROUTES = new Set([
  // ── Auth ──────────────────────────────────────────────────────────────────
  "auth.me",
  "auth.logout",

  // ── Router "public" — contenido público general ───────────────────────────
  "public.contributionAvailable",
  "public.contributionStart",
  "public.getFeaturedExperiences",
  "public.getExperiences",
  "public.getExperienceBySlug",
  "public.getVariantsByExperience",
  "public.getSupplementsByExperience",
  "public.setPassword",
  "public.getCategories",
  "public.getLocations",
  "public.getSlideshowItems",
  "public.getMenuItems",
  "public.submitLead",
  "public.studioTrialConfig",
  "public.submitBudget",
  "public.getPublicPage",
  "public.getPublicPageBlocks",
  "public.getTheme",
  "public.getTenantPage",
  // Multidioma: idiomas públicos y versiones de la página actual (selector de idioma de la cabecera)
  "public.getSiteLocales",
  "public.getPageAlternates",
  // Puntos de ruptura propios y migas de la página: sin ellas el visitante sin sesión recibía 401 y no se aplicaban
  "public.getSiteBreakpoints",
  "public.getPageCrumbs",
  // Fichas y listados de colecciones de Studio: solo contenido publicado de la empresa del host
  "studioCollections.publicEntry",
  "studioCollections.publicListing",
  // Pie de la web: texto del pie en el idioma de la página
  "public.getFooterText",
  // Clave publica (siteKey) de Turnstile de la empresa: sin ella el visitante recibia 401 y, con antirrobots activado, el formulario fallaba siempre
  "public.studioFormCaptcha",
  // Solicitud de presupuesto del cotizador/configurador (CAP-09): el servidor recalcula el precio y registra la oportunidad en el CRM de la empresa del host
  "studioQuote.request",

  // ── Blog público (solo entradas publicadas) ───────────────────────────────
  "blog.publicList",
  "blog.publicGet",

  // ── CMS público ───────────────────────────────────────────────────────────
  "cms.getSiteSettings",
  "cms.getSlideshow",
  "cms.getMenuItems",
  "cms.getStaticPage",
  "cms.getHomeModules",

  // ── Módulos de la home ────────────────────────────────────────────────────
  "homeModules.getModule",

  // ── Experiencias y productos (router legacy) ──────────────────────────────
  "experiences.getAll",
  "experiences.getBySlug",
  "experiences.getFeatured",
  "categories.getAll",
  "locations.getAll",
  "locations.getBySlug",

  // ── Hotel ─────────────────────────────────────────────────────────────────
  "hotel.getRoomTypes",
  "hotel.getRoomBySlug",
  "hotel.getRoomTypeBySlug",
  "hotel.getAvailability",
  "hotel.searchAvailability",
  "hotel.getRoomCalendar",
  "hotel.createBooking",
  "hotel.createHotelBooking",

  // ── SPA ───────────────────────────────────────────────────────────────────
  "spa.getCategories",
  "spa.getTreatments",
  "spa.getTreatmentBySlug",
  "spa.getAvailableSlots",
  "spa.getSlotsByMonth",
  "spa.createBooking",
  "spa.createSpaBooking",

  // ── Reseñas ───────────────────────────────────────────────────────────────
  "reviews.getPublicReviews",
  "reviews.submitReview",
  "reviews.getSiteReviews",
  "reviews.submitSiteReview",

  // ── Restaurantes — router nuevo (sin 'e') ─────────────────────────────────
  "restaurants.getAll",
  "restaurants.getBySlug",
  "restaurants.getAvailability",
  "restaurants.getShifts",
  "restaurants.createBooking",
  "restaurants.getBookingByLocator",

  // ── Restaurantes — router legacy (con 'e') ────────────────────────────────
  "restaurantes.getAll",
  "restaurantes.getBySlug",

  // ── Config pública (teléfono, branding — usada en todas las páginas públicas) ──
  "config.getPublicSettings",

  // ── Presupuestos por token (página pública /presupuesto/:token) ───────────
  "crm.quotes.getByToken",
  "crm.quotes.rejectByToken",
  "crm.quotes.payWithToken",

  // ── Galería pública ──────────────────────────────────────────────────────
  "gallery.getItems",
  "gallery.getCategories",

  // ── Lego Packs (páginas públicas /lego-packs/*) ─────────────────────────────
  "legoPacks.listPublic",
  "legoPacks.listPublicByCategory",
  "legoPacks.getBySlug",
  "legoPacks.calculatePrice",

  // ── Packs (páginas públicas /packs/*) ──────────────────────────────────────
  "packs.getTitlesByCategory",
  "packs.getBySlug",
  "packs.getAll",

  // ── Time Slots (selector de horarios en fichas públicas) ─────────────────
  "timeSlots.getByProduct",

  // ── Descuentos y cupones (validación pública en carrito/checkout) ──────────
  "discounts.validate",

  // ── Ticketing (formularios públicos de incidencias/solicitudes) ─────────
  "ticketing.listActiveProducts",
  "ticketing.createSubmission",
  "ticketing.uploadCouponAttachment",

  // ── Leads públicos adicionales ────────────────────────────────────────────
  "public.submitColegiosLead",

  // ── Cancelaciones (solicitud pública de cancelación) ─────────────────────
  "cancellations.createRequest",

  // ── Reservas Redsys (pago online público) ────────────────────────────────
  "reservations.createAndPay",
  "reservations.cartCheckout",
  "reservations.getStatus",
  "reservations.getByLocator",

  // ── Bonos de sesiones recurrentes (ficha, carrito y checkout sin sesión): fechas que recibiría quien compre ahora
  //    y ofertas públicas (sin enlace de Zoom). Solo lectura; ninguna devuelve datos personales.
  "recurringSessions.preview",
  "recurringSessions.offersPublic",

  // ── Activación de cuentas por token (páginas públicas, el usuario aún
  //    no tiene sesión: /empleado/activar y /partner/activar) ───────────────
  "hr.portal.activate",
  "partners.activateInvite",
  "suppliers.activateSupplierInvite",
  "gestoria.portal.activate",
]);

// ─── Parsear el nombre del procedimiento desde la URL de tRPC ─────────────────
// /api/trpc/auth.me          → "auth.me"
// /api/trpc/auth.me,hotel.x  → ["auth.me", "hotel.x"]  (batch)
function extractProcedureNames(url: string): string[] {
  // Eliminar query string
  const path = url.split("?")[0];
  // Eliminar el prefijo /api/trpc/
  const procedurePart = path.replace(/^\/api\/trpc\//, "").replace(/^\//, "");
  if (!procedurePart) return [];
  // Puede ser un batch: "auth.me,hotel.getRoomTypes"
  return procedurePart.split(",").map(p => p.trim()).filter(Boolean);
}

function isPublicRoute(procedures: string[]): boolean {
  return procedures.every(p => PUBLIC_TRPC_ROUTES.has(p));
}

// ─── Middleware factory ───────────────────────────────────────────────────────
export function createAuthGuardMiddleware(useLocalAuth: boolean) {
  return async function authGuard(req: Request, res: Response, next: NextFunction) {
    const procedures = extractProcedureNames(req.url ?? "");

    // Si todos los procedimientos son públicos, pasar sin verificar
    if (procedures.length === 0 || isPublicRoute(procedures)) {
      return next();
    }

    // Verificar sesión
    let authenticated = false;
    const t0 = Date.now();

    try {
      if (useLocalAuth) {
        // Modo local: verificar JWT en la cookie de sesión (__Host-nayade_session por HTTPS)
        const token = readSessionToken(req);
        if (token) {
          const userId = await verifySessionToken(token);
          authenticated = userId !== null;
        }
        if (!authenticated) authenticated = (await getSupportIdentity(req)) !== null;
      } else {
        // Modo Manus OAuth: usar el SDK de Manus para verificar la sesión
        try {
          const user = await sdk.authenticateRequest(req);
          authenticated = user !== null;
        } catch (err) {
          if (!isAuthRejection(err)) throw err;
          authenticated = false;
        }
      }
    } catch (err) {
      // No se pudo comprobar (no es una sesión inválida): 503 reintentable, sin acceso y sin expulsar
      const e = toAuthUnavailable(err, "session_lookup", t0);
      logAuthUnavailable("core", e);
      res.status(503).set({ "Retry-After": "5", "Cache-Control": "no-store" }).json(authUnavailableBody());
      return;
    }

    if (!authenticated) {
      res.status(401).json({
        error: {
          json: {
            message: "No autenticado. Inicia sesión para continuar.",
            code: -32001,
            data: { code: "UNAUTHORIZED", httpStatus: 401 },
          },
        },
      });
      return;
    }

    next();
  };
}
