/**
 * Plantillas del catálogo de Big Elephant que todavía NO tienen disparador en el sistema (no se envían solas): están
 * diseñadas y probadas para conectarlas cuando exista su evento. Las comerciales exigen consentimiento y la baja en
 * el pie. Puras: no envían nada.
 */
import { CORPORATE, fmt, renderEmail, type EmailSpec } from "./design";
import { platformBrand } from "./templates";
import { madridDateTime } from "../../shared/domainOrders";

const SUPPORT_URL = `${CORPORATE.web}/soporte`;
const e = (s: EmailSpec) => renderEmail(platformBrand(null), s);
const panel = (host: string, path = "/admin") => `https://${host}${path}`;

export const extraTemplates = {
  emailChanged: (i: { name: string | null; oldEmail: string; newEmail: string; at: number }) =>
    e({ family: "security", eyebrow: "Seguridad de tu cuenta", hero: "seguridad", title: "Has cambiado tu correo", subject: "Has cambiado el correo de tu cuenta de Big Elephant", ...(i.name ? { greeting: `Hola, ${i.name}:` } : {}), intro: ["El correo de acceso de tu cuenta se ha actualizado."], blocks: [{ card: { rows: [{ label: "Correo anterior", value: i.oldEmail }, { label: "Correo nuevo", value: i.newEmail }, { label: "Fecha", value: fmt.date(i.at) }] } }, { h2: "¿No has sido tú?" }, { p: "Contacta con soporte inmediatamente para proteger tu cuenta." }, { tip: { icon: "escudo", title: "Mantén tu cuenta segura", text: "Activa la verificación en dos pasos en la configuración de tu cuenta.", link: { label: "Ver consejos de seguridad", url: SUPPORT_URL } } }] }),
  onboardingSteps: (i: { name: string | null; host: string }) =>
    e({ family: "experiential", hero: "bienvenida", title: "Configura tu espacio", titleAccent: "en tres pasos", subject: "Tus primeros pasos en Big Elephant", ...(i.name ? { greeting: `Hola, ${i.name}:` } : {}), intro: ["Te acompañamos para que tu equipo empiece a trabajar hoy mismo."], blocks: [{ steps: [{ icon: "empresa", title: "Datos de tu empresa", text: "Nombre comercial, datos fiscales, moneda y zona horaria." }, { icon: "equipo", title: "Tu equipo", text: "Invita a tus compañeros con los permisos adecuados." }, { icon: "grafico", title: "Tu primera operación", text: "Crea un cliente, un producto y tu primer presupuesto." }] }, { help: { title: "¿Necesitas ayuda?", text: "Nuestro equipo está aquí para acompañarte en cada paso.", link: { label: "Contactar con soporte", url: SUPPORT_URL } } }], cta: { label: "Continuar la configuración", url: panel(i.host, "/admin/primeros-pasos") } }),
  onboardingProgress: (i: { name: string | null; host: string; done: number; total: number }) =>
    e({ family: "experiential", eyebrow: "Tu configuración", hero: "exito", title: `Llevas ${i.done} de ${i.total} pasos`, subject: `Tu configuración va por buen camino: ${i.done} de ${i.total} pasos`, ...(i.name ? { greeting: `Hola, ${i.name}:` } : {}), intro: ["¡Buen trabajo! Te queda poco para tener tu espacio listo."], blocks: [{ timeline: Array.from({ length: Math.min(i.total, 5) }, (_, k) => ({ label: `Paso ${k + 1}`, state: k < i.done ? ("done" as const) : k === i.done ? ("current" as const) : ("todo" as const) })) }], cta: { label: "Continuar", url: panel(i.host, "/admin/primeros-pasos") } }),
  onboardingReminder: (i: { name: string | null; host: string; pending: string[] }) =>
    e({ family: "experiential", eyebrow: "Tu configuración", hero: "bienvenida", title: "Te falta poco para empezar", subject: "Termina de configurar tu espacio de Big Elephant", ...(i.name ? { greeting: `Hola, ${i.name}:` } : {}), intro: ["Tu espacio está casi listo. Estos pasos siguen pendientes:"], blocks: [{ steps: i.pending.map((t) => ({ title: t, text: "Pendiente" })) }], cta: { label: "Terminar la configuración", url: panel(i.host, "/admin/primeros-pasos") } }),
  upcomingCharge: (i: { reference: string; amountCents: number; currency: string; at: number; host: string }) =>
    e({ family: "transactional", eyebrow: "Próximo cargo", hero: "calendario", title: "Tu próximo cargo", subject: `Próximo cargo el ${fmt.date(i.at)}`, intro: ["Te avisamos con antelación del próximo cobro de tu suscripción."], blocks: [{ card: { status: { label: "Programado", tone: "info" }, rows: [{ label: "Suscripción", value: i.reference }], total: { label: "Importe", value: fmt.money(i.amountCents, i.currency) }, foot: { label: "Fecha del cargo", value: fmt.date(i.at) } } }, { notice: { tone: "info", text: "Se cobrará automáticamente con tu método de pago guardado. No tienes que hacer nada." } }], cta: { label: "Ver mi suscripción", url: panel(i.host, "/admin/suscripcion") } }),
  paymentReminder: (i: { reference: string; amountCents: number; currency: string; graceEndsAt: number; host: string }) =>
    e({ family: "transactional", eyebrow: "Recordatorio de pago", hero: "aviso", title: "Tu pago sigue pendiente", subject: `Recordatorio: pago pendiente · ${i.reference}`, intro: ["Todavía no hemos podido cobrar el último recibo de tu suscripción."], blocks: [{ card: { status: { label: "Pendiente", tone: "warning" }, rows: [{ label: "Suscripción", value: i.reference }], total: { label: "Importe pendiente", value: fmt.money(i.amountCents, i.currency) }, foot: { label: "Plazo para regularizar", value: fmt.date(i.graceEndsAt) } } }, { notice: { tone: "warning", text: "Actualiza tu método de pago para evitar la suspensión del servicio. No se borra ningún dato." } }], cta: { label: "Actualizar el método de pago", url: panel(i.host, "/admin/suscripcion") } }),
  domainRenewal: (i: { domain: string; days: number; expiresAt: number; deadline: number; totalCents: number; panelUrl: string | null; simulated: boolean }) =>
    e({ family: "transactional", eyebrow: i.simulated ? "Prueba · Dominio propio" : "Dominio propio", hero: "dominio", title: `Tu dominio caduca en ${i.days} días`, subject: `${i.simulated ? "[Prueba] " : ""}Renueva ${i.domain}: caduca en ${i.days} días`, intro: [`Para mantener ${i.domain} hay que renovarlo. La renovación se tramita después de tu pago; si no pagas a tiempo, el dominio caducará.`], blocks: [{ card: { status: { label: "Pendiente de pago", tone: "warning" }, rows: [{ label: "Dominio", value: i.domain }, { label: "Caduca", value: fmt.date(i.expiresAt) }, { label: "Fecha límite de pago", value: `${madridDateTime(i.deadline)} (hora peninsular)` }, { label: "Importe con IVA", value: `${(i.totalCents / 100).toFixed(2).replace(".", ",")} €` }] } }, { p: `Paga en «Configuración › Dominio propio» hasta el ${madridDateTime(i.deadline)}, hora peninsular. Después tendrás que contactar con soporte y no podemos garantizar la renovación. Si no quieres renovarlo, no tienes que hacer nada.` }], ...(i.panelUrl ? { cta: { label: "Pagar la renovación", url: i.panelUrl } } : {}) }),
  mailRenewal: (i: { domain: string; days: number; expiresAt: number; deadline: number; totalCents: number; panelUrl: string | null; simulated: boolean }) =>
    e({ family: "transactional", eyebrow: i.simulated ? "Prueba · Correo profesional" : "Correo profesional", hero: "dominio", title: `Tu correo caduca en ${i.days} días`, subject: `${i.simulated ? "[Prueba] " : ""}Renueva el correo de ${i.domain}: caduca en ${i.days} días`, intro: [`Para seguir usando los buzones de ${i.domain} hay que renovar el correo. Si no pagas a tiempo, caducará.`], blocks: [{ card: { status: { label: "Pendiente de pago", tone: "warning" }, rows: [{ label: "Dominio", value: i.domain }, { label: "Caduca", value: fmt.date(i.expiresAt) }, { label: "Fecha límite de pago", value: `${madridDateTime(i.deadline)} (hora peninsular)` }, { label: "Importe con IVA", value: `${(i.totalCents / 100).toFixed(2).replace(".", ",")} €` }] } }, { p: `Paga en «Configuración › Dominio propio» hasta el ${madridDateTime(i.deadline)}, hora peninsular. La renovación se tramita al confirmarse el pago. Después de esa fecha tendrás que contactar con soporte y no podemos garantizarla.` }], ...(i.panelUrl ? { cta: { label: "Pagar la renovación", url: i.panelUrl } } : {}) }),
  domainConnected: (i: { domain: string }) =>
    e({ family: "transactional", eyebrow: "Dominio propio", hero: "dominio", title: "Tu dominio ya está conectado", subject: `Tu dominio ${i.domain} ya está conectado`, intro: ["Tu plataforma ya responde en tu dominio propio, con certificado de seguridad."], blocks: [{ card: { status: { label: "Activo", tone: "success" }, rows: [{ label: "Dominio", value: i.domain }, { label: "Certificado", value: "HTTPS activo" }] } }], cta: { label: "Abrir mi plataforma", url: `https://${i.domain}/` } }),
  domainPending: (i: { domain: string; record: string; value: string; txt?: { name: string; value: string } | null }) =>
    e({ family: "transactional", eyebrow: "Dominio propio", hero: "dominio", title: "Falta validar tu dominio", subject: `Valida tu dominio ${i.domain}`, intro: [i.txt ? "Para conectar tu dominio, añade estos dos registros en tu proveedor de DNS." : "Para conectar tu dominio, añade este registro en tu proveedor de DNS."], blocks: [{ card: { status: { label: "Pendiente de validación", tone: "warning" }, rows: [{ label: "Dominio", value: i.domain }, { label: "Tipo de registro", value: i.record }, { label: "Valor", value: i.value }, ...(i.txt ? [{ label: "Registro TXT", value: i.txt.name }, { label: "Valor del TXT", value: i.txt.value }] : [])] } }, { notice: { tone: "info", text: "Los cambios de DNS pueden tardar hasta 48 horas. Te avisaremos cuando esté conectado." } }] }),
  externalChanged: (i: { companyName: string; serviceName: string; amountCents: number; taxRateBp: number; currency: string; effectiveAt: number; signerName?: string | null; change?: "first_charge" | "contract_version"; contractVersion?: number | null }) => {
    const tax = Math.round((i.amountCents * i.taxRateBp) / 10_000);
    const intro =
      i.change === "first_charge"
        ? `Hemos registrado un cambio en el calendario de cobro de ${i.serviceName} para ${i.companyName}: el primer cargo será el ${fmt.date(i.effectiveAt)}. La cuota no cambia.`
        : i.change === "contract_version"
          ? `Has aceptado la versión ${i.contractVersion ?? "nueva"} del contrato de ${i.serviceName} para ${i.companyName}. Desde ahora rige esa versión.`
          : `Las condiciones de ${i.serviceName} para ${i.companyName} se han actualizado conforme al contrato vigente.`;
    return e({ family: "transactional", eyebrow: "Servicio externo", hero: "contrato", title: "Hemos actualizado tu servicio", subject: `Cambios en tu servicio ${i.serviceName}`, ...(i.signerName ? { greeting: `Hola, ${i.signerName}:` } : {}), intro: [intro], blocks: [{ card: { status: { label: "Actualizado", tone: "info" }, rows: [{ label: "Servicio", value: i.serviceName }, ...(i.contractVersion ? [{ label: "Versión del contrato", value: String(i.contractVersion) }] : []), { label: "Cuota mensual", value: fmt.money(i.amountCents, i.currency) }, { label: `IVA (${i.taxRateBp / 100} %)`, value: fmt.money(tax, i.currency) }], total: { label: "Total mensual", value: fmt.money(i.amountCents + tax, i.currency) }, foot: { label: "Primer cargo", value: fmt.date(i.effectiveAt) } } }] });
  },
  /** Nota de cobro de un servicio externo (cobro único o periodo de infraestructura) con el enlace de pago de Stripe. */
  externalPaymentRequest: (i: { companyName: string; recipientName?: string | null; title: string; periodLabel?: string | null; lines: Array<{ label: string; cents: number }>; adjustment?: { label: string; cents: number } | null; baseCents: number; taxRateBp: number; taxCents: number; totalCents: number; currency: string; dueAt: number; invoiceNumber?: string | null; url: string }) =>
    e({
      family: "transactional",
      eyebrow: "Nota de cobro",
      hero: "pago",
      title: "Tienes un pago pendiente",
      subject: `Nota de cobro: ${i.title}${i.periodLabel ? ` · ${i.periodLabel}` : ""}`,
      ...(i.recipientName ? { greeting: `Hola, ${i.recipientName}:` } : {}),
      intro: [`Te enviamos la nota de cobro de ${i.title} para ${i.companyName}${i.periodLabel ? ` (${i.periodLabel})` : ""}. Puedes pagarla en línea con el enlace seguro.`],
      blocks: [
        {
          card: {
            status: { label: "Pendiente de pago", tone: "info" },
            rows: [
              ...(i.invoiceNumber ? [{ label: "Factura", value: i.invoiceNumber }] : []),
              ...i.lines.map((l) => ({ label: l.label, value: fmt.money(l.cents, i.currency) })),
              ...(i.adjustment ? [{ label: i.adjustment.label, value: fmt.money(i.adjustment.cents, i.currency) }] : []),
              { label: "Base imponible", value: fmt.money(i.baseCents, i.currency) },
              { label: `IVA (${i.taxRateBp / 100} %)`, value: fmt.money(i.taxCents, i.currency) },
            ],
            total: { label: "Total a pagar", value: fmt.money(i.totalCents, i.currency) },
            foot: { label: "Vencimiento", value: fmt.date(i.dueAt) },
          },
        },
        { notice: { tone: "info", text: "El pago se hace en Stripe, la plataforma de pagos segura. Es un pago único: no autoriza ningún cobro futuro." } },
      ],
      cta: { label: "Pagar de forma segura", url: i.url },
    }),
  /**
   * Contrato de unas condiciones comerciales personalizadas listo para aceptar (envío desde el CRM). Las cifras son las
   * del documento contractual: con cuota global, ningún importe por partida recurrente (`lines` = null).
   */
  termsInvitation: (i: {
    companyName: string;
    signerName: string;
    reference: string;
    version: number;
    packageName: string | null;
    services: string[];
    /** Solo con presentación desglosada: importe de cada partida recurrente. */
    lines: Array<{ label: string; cents: number }> | null;
    netCents: number;
    taxes: Array<{ label: string; cents: number }>;
    totalCents: number;
    period: "mensual" | "anual";
    oneTime: Array<{ label: string; totalCents: number }>;
    currency: string;
    url: string;
    expiresAt: number;
    /** El cobro en Stripe está habilitado: el botón es «Aceptar y pagar» y, al aceptar, el cliente pasa directamente al pago. */
    payable?: boolean;
  }) =>
    e({
      family: "transactional",
      eyebrow: "Contrato disponible",
      hero: "contrato",
      title: "Tu contrato está listo para revisar",
      subject: `Contrato ${i.reference} de ${i.companyName}: revísalo y acéptalo`,
      greeting: `Hola, ${i.signerName}:`,
      intro: [`Te enviamos el contrato ${i.reference} (versión ${i.version}) con las condiciones comerciales pactadas para ${i.companyName}, para que lo revises y, si estás de acuerdo, lo aceptes en línea.`],
      blocks: [
        {
          card: {
            status: { label: "Pendiente de aceptación", tone: "info" },
            rows: [
              { label: "Cliente", value: i.companyName },
              ...(i.packageName ? [{ label: "Paquete", value: i.packageName }] : []),
              { label: "Servicios contratados", value: i.services.join(" · ") },
              ...(i.lines ? i.lines.map((l) => ({ label: l.label, value: `${fmt.money(l.cents, i.currency)} (${i.period})` })) : []),
              { label: i.lines ? `Total negociado (${i.period})` : `Cuota global pactada (${i.period})`, value: `${fmt.money(i.netCents, i.currency)} más impuestos` },
              ...i.taxes.map((t) => ({ label: t.label, value: fmt.money(t.cents, i.currency) })),
              ...i.oneTime.map((c) => ({ label: `${c.label} (pago único)`, value: `${fmt.money(c.totalCents, i.currency)} con impuestos` })),
            ],
            total: { label: `Total ${i.period} con impuestos`, value: fmt.money(i.totalCents, i.currency) },
            foot: { label: "Enlace válido hasta", value: fmt.date(i.expiresAt) },
          },
        },
        { notice: { tone: "info", text: i.payable ? "Puedes leer el contrato completo antes de aceptar. Al aceptar pasarás a la página segura de Stripe para pagar; no se cobra nada antes. El enlace es personal y, si no terminas el pago, puedes retomarlo desde él." : "Aceptar el contrato no realiza ningún cobro. El enlace es personal: puedes abrirlo tantas veces como necesites hasta aceptarlo." } },
      ],
      cta: { label: i.payable ? "Aceptar y pagar" : "Revisar y aceptar contrato", url: i.url },
    }),
  /**
   * Enlace de pago de unas condiciones YA ACEPTADAS (el contrato no se repite): el cliente registra su método de pago en
   * Stripe y autoriza los cobros mensuales. No cobra nada al registrarlo; el primer cargo es el que se indica.
   */
  termsPaymentLink: (i: {
    companyName: string;
    signerName: string;
    reference: string;
    services: string[];
    netCents: number;
    taxCents: number;
    totalCents: number;
    period: "mensual" | "anual";
    currency: string;
    /** Fin de la prueba gratuita en hora de Madrid, ya formateado; null si no hay prueba en curso. */
    trialEndText: string | null;
    /** Fecha del primer cargo en hora de Madrid, ya formateada; null si no se conoce. */
    firstChargeText: string | null;
    url: string;
  }) =>
    e({
      family: "transactional",
      eyebrow: "Método de pago",
      hero: "contrato",
      title: "Registra tu método de pago",
      subject: `Registra tu método de pago para ${i.companyName}`,
      greeting: `Hola, ${i.signerName}:`,
      intro: [
        `Tu contrato ${i.reference} de ${i.companyName} ya está aceptado. Para completar la contratación solo falta que registres tu método de pago en la página segura de Stripe y autorices los cobros ${i.period === "anual" ? "anuales" : "mensuales"} de las condiciones que aceptaste.`,
        ...(i.trialEndText ? [`Tu prueba gratuita continúa hasta el ${i.trialEndText} (hora de Madrid): hasta entonces no se te cobra nada.`] : []),
      ],
      blocks: [
        {
          card: {
            status: { label: "Contrato aceptado · falta el método de pago", tone: "info" },
            rows: [
              { label: "Cliente", value: i.companyName },
              { label: "Servicios contratados", value: i.services.join(" · ") },
              { label: `Cuota ${i.period} (sin impuestos)`, value: fmt.money(i.netCents, i.currency) },
              { label: "Impuestos", value: fmt.money(i.taxCents, i.currency) },
            ],
            total: { label: `Total ${i.period} con impuestos (referencia)`, value: fmt.money(i.totalCents, i.currency) },
            ...(i.firstChargeText ? { foot: { label: "Primer cobro previsto", value: i.firstChargeText } } : {}),
          },
        },
        { notice: { tone: "info", text: "Registrar el método de pago no realiza ningún cobro ahora. Big Elephant no guarda tus datos bancarios: los introduces directamente en Stripe. El importe de los impuestos definitivo lo calcula Stripe al facturar." } },
      ],
      cta: { label: "Registrar método de pago", url: i.url },
    }),
  productUpdate: (i: { title: string; points: string[]; url: string }) =>
    e({ family: "experiential", eyebrow: "Actualización importante", hero: "novedades", title: i.title, subject: `Big Elephant: ${i.title}`, intro: ["Hemos mejorado Big Elephant. Esto es lo que cambia para ti:"], blocks: [{ steps: i.points.map((p) => ({ title: p, text: "Ya disponible en tu plataforma" })) }], cta: { label: "Ver las novedades", url: i.url } }),
  maintenance: (i: { start: number; minutes: number }) =>
    e({ family: "security", eyebrow: "Mantenimiento programado", hero: "calendario", title: "Mantenimiento programado", subject: `Mantenimiento programado el ${fmt.date(i.start)}`, intro: ["Vamos a mejorar la infraestructura de Big Elephant."], blocks: [{ card: { status: { label: "Programado", tone: "info" }, rows: [{ label: "Inicio", value: new Date(i.start).toLocaleString("es-ES", { timeZone: "Europe/Madrid", dateStyle: "long", timeStyle: "short" }) }, { label: "Duración estimada", value: `${i.minutes} minutos` }] } }, { notice: { tone: "info", text: "Durante ese tiempo la plataforma podría no estar disponible. Tus datos no se ven afectados." } }] }),
  incident: (i: { title: string; resolved: boolean; detail: string }) =>
    e({ family: "security", eyebrow: i.resolved ? "Incidencia resuelta" : "Incidencia técnica", hero: i.resolved ? "exito" : "aviso", title: i.title, subject: `${i.resolved ? "Resuelto" : "Incidencia"}: ${i.title}`, intro: [i.detail], blocks: [{ card: { status: { label: i.resolved ? "Resuelta" : "En curso", tone: i.resolved ? "success" : "warning" }, rows: [{ label: "Servicio", value: "Big Elephant" }] } }, { help: { title: "¿Sigues teniendo problemas?", text: "Escríbenos y lo revisamos contigo.", link: { label: "Contactar con soporte", url: SUPPORT_URL } } }] }),
  survey: (i: { ticketRef: string; url: string }) =>
    e({ family: "security", eyebrow: "Tu opinión", hero: "soporte", title: "¿Cómo te hemos ayudado?", subject: `¿Qué tal fue la atención en ${i.ticketRef}?`, intro: ["Tu opinión nos ayuda a mejorar. Solo te llevará un minuto."], blocks: [{ card: { rows: [{ label: "Solicitud", value: i.ticketRef }] } }], cta: { label: "Valorar la atención", url: i.url } }),
  news: (i: { url: string; intro?: string | null; items?: Array<{ title: string; text: string }> | null; unsubscribeUrl?: string | null; recipient?: string | null }) =>
    e({ commercial: true, unsubscribeUrl: i.unsubscribeUrl, recipient: i.recipient, family: "experiential", eyebrow: "Novedades", hero: "novedades", title: "Lo nuevo en", titleAccent: "Big Elephant", subject: "Novedades de Big Elephant", intro: [i.intro || "Nuevas funcionalidades para que tu negocio llegue más lejos."], blocks: [{ steps: i.items?.length ? i.items.map((x, k) => ({ icon: (["grafico", "equipo", "empresa", "check"] as const)[k % 4], title: x.title, text: x.text })) : [{ icon: "grafico", title: "Informes más claros", text: "Indicadores de ventas y actividad en tiempo real." }, { icon: "equipo", title: "Trabajo en equipo", text: "Permisos más finos para cada persona." }, { icon: "empresa", title: "Tu marca, en todas partes", text: "Personaliza tu web y tus comunicaciones." }] }], cta: { label: "Descubrir las novedades", url: i.url } }),
  recommendation: (i: { module: string; reason: string; url: string; unsubscribeUrl?: string | null; recipient?: string | null }) =>
    e({ commercial: true, unsubscribeUrl: i.unsubscribeUrl, recipient: i.recipient, family: "experiential", eyebrow: "Recomendado para ti", hero: "modulos", title: `Te recomendamos ${i.module}`, subject: `Un módulo pensado para tu negocio: ${i.module}`, intro: [i.reason], blocks: [{ card: { rows: [{ label: "Módulo", value: i.module }, { label: "Activación", value: "Inmediata, desde tu panel" }] } }], cta: { label: "Conocer el módulo", url: i.url } }),
  campaign: (i: { title: string; text: string; url: string; unsubscribeUrl?: string | null; recipient?: string | null }) =>
    e({ commercial: true, unsubscribeUrl: i.unsubscribeUrl, recipient: i.recipient, family: "experiential", eyebrow: "Lanzamiento", hero: "novedades", title: i.title, subject: i.title, intro: [i.text], cta: { label: "Ver la propuesta", url: i.url } }),
};
