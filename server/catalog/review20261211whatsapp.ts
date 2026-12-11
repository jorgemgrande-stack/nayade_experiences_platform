/**
 * Revisión del catálogo del 11/12/2026 — Elephant WhatsApp AI cuenta SOLO lo que hoy puede usar una empresa: bandeja
 * compartida con su número, estados de entrega, ventana de 24 h y plantillas aprobadas. Las respuestas con IA se
 * anuncian como pendientes (production no tiene proveedor de IA configurado). Sigue siendo implantación acompañada,
 * con el mismo precio: no cambia estado, venta ni Price.
 *
 * NO está registrada en la operación de catálogo (controlPlane/backupJob.ts): se registra cuando Dirección apruebe los
 * textos. Mecanismo y garantías: applyListingReview (cada campo solo cambia desde su valor publicado de partida).
 */
import { WHATSAPP_LISTING_2026_11_09 } from "./review20261109whatsapp";
import type { ListingChange } from "./review20261108fichas";

export const REVIEW_ID_2026_12_11_WHATSAPP = "revision-catalogo-2026-12-11-whatsapp";

const published = WHATSAPP_LISTING_2026_11_09[0];
/** Valor que dejó publicado la revisión del 09/11/2026. */
const was = (field: keyof ListingChange["fields"]) => published.fields[field]!.to;
const [howToStart, whatINeed] = was("faq") as Array<{ q: string; a: string }>;

export const WHATSAPP_LISTING_2026_12_11: readonly ListingChange[] = [
  {
    key: "connect-whatsapp-ai",
    thirdPartyCosts: { from: published.thirdPartyCosts!.to, to: "Las conversaciones de WhatsApp las factura Meta a tu empresa según su tarifa." },
    product: { tagline: { from: "WhatsApp Business automatizado con IA.", to: "La bandeja de WhatsApp Business de todo tu equipo." } },
    fields: {
      headline: { from: "Responde por WhatsApp también cuando no estás.", to: "El WhatsApp de tu empresa, atendido por todo tu equipo." },
      problem: { from: "Responder WhatsApp a mano fuera de horario hace perder clientes.", to: "Cuando el WhatsApp de la empresa vive en un solo móvil, se pierden mensajes y nadie sabe quién ha contestado." },
      valueProposition: { from: was("valueProposition"), to: "La bandeja de WhatsApp Business de tu empresa dentro de Elephant Core: con tu propio número, todo el equipo responde desde el panel y retoma conversaciones con plantillas aprobadas por Meta." },
      longDescription: { from: was("longDescription"), to: "Tu número de WhatsApp Business conectado con la API oficial de Meta. Los mensajes llegan a una bandeja compartida del panel con su estado de entrega. Tu equipo responde con texto libre durante el día siguiente al último mensaje del cliente (la ventana de atención de WhatsApp) y, pasado ese plazo, con tus plantillas aprobadas. Las plantillas se crean en el Administrador de WhatsApp de Meta, que es quien las aprueba." },
      benefits: { from: was("benefits"), to: ["Bandeja compartida del equipo con tu propio número", "Cada mensaje con su estado: enviado, entregado y leído", "Plantillas aprobadas para retomar la conversación cuando ha pasado más de un día"] },
      excludes: { from: was("excludes"), to: ["Conversaciones de WhatsApp (las factura Meta a tu empresa)", "Respuestas con IA: todavía no están disponibles", "Crear o editar plantillas desde Elephant (se hace en el Administrador de WhatsApp)", "Campañas masivas de WhatsApp", "Fotos y documentos: se indica que llegaron, pero se ven en WhatsApp"] },
      integrations: { from: was("integrations"), to: ["Meta WhatsApp Cloud API con tu app, tu número verificado y tu cuenta de WhatsApp Business"] },
      coreIntegration: { from: was("coreIntegration"), to: ["Entrada «WhatsApp» en «Módulos contratados», para el equipo comercial"] },
      faq: {
        from: was("faq"),
        to: [
          howToStart,
          whatINeed,
          { q: "¿Qué se paga aparte?", a: "Las conversaciones de WhatsApp: las factura Meta a tu empresa según su tarifa, con un método de pago en tu cuenta de WhatsApp Business." },
          { q: "¿Puedo crear plantillas desde Elephant?", a: "No. Se crean en el Administrador de WhatsApp de Meta, que las revisa y aprueba. Las aprobadas aparecen en la bandeja." },
          { q: "¿Responde la inteligencia artificial?", a: "Todavía no. Las sugerencias y las respuestas automáticas con IA están en preparación." },
        ],
      },
      seo: {
        from: { slug: "whatsapp-ai", title: "WhatsApp Business con IA | Big Elephant", description: "Bandeja de WhatsApp Business para tu equipo con plantillas y respuestas automáticas con IA." },
        to: { slug: "whatsapp-ai", title: "WhatsApp Business para tu equipo | Big Elephant", description: "Bandeja compartida de WhatsApp Business con tu propio número, estado de cada mensaje y plantillas aprobadas por Meta." },
      },
    },
  },
];
