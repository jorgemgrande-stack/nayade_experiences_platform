/**
 * Escenarios del laboratorio de Elephant Studio. Todo es SINTÉTICO: empresas, personas, precios y textos inventados.
 * Cada escenario define una o varias empresas (tenants) con su host `*.localhost`, páginas, catálogo propio, colecciones y bloques globales.
 * `contenido(L)` recibe `L(es, de)` y devuelve los bloques de cada página en ese idioma (el editor guarda el español; la web pública sirve ES y DE).
 */
import { imagen } from "./imagenes.mjs";

export const NOMBRES_ESCENARIO = ["software", "servicios", "corporativa", "vacia", "aislamiento"];

export const DESCRIPCION = {
  software: "Empresa de software (Nimbus Labs): módulos, planes mensual/anual en catálogo propio, configurador y precios enlazados",
  servicios: "Empresa de servicios (Atelier Norte): catálogo de servicios, colección con fichas dinámicas y solicitud de presupuesto",
  corporativa: "Web corporativa básica (Taller Aurora): cuatro páginas, menú y formulario de contacto",
  vacia: "Empresa sin contenido ni catálogo (Lienzo Vacío): estados vacíos",
  aislamiento: "Dos empresas independientes (A: Cobalto Digital y B: Brisa Estudio) en hosts distintos para comprobar el aislamiento",
};

const PLANES_SOFTWARE = [
  { name: "Starter", description: "Para equipos pequeños que empiezan.", includes: ["Hasta 5 usuarios", "1 proyecto", "Soporte por correo"], limits: ["5 usuarios", "1 proyecto"], m: 2900, y: 29000 },
  { name: "Team", description: "El plan más elegido por equipos en crecimiento.", includes: ["Hasta 25 usuarios", "Proyectos ilimitados", "Automatizaciones", "Soporte prioritario"], limits: ["25 usuarios", "Proyectos ilimitados"], m: 7900, y: 79000 },
  { name: "Business", description: "Para organizaciones con varias áreas.", includes: ["Usuarios ilimitados", "Roles y permisos avanzados", "Auditoría", "Gestor de cuenta"], limits: ["Usuarios ilimitados"], m: 19900, y: 199000 },
  { name: "Enterprise", description: "A medida: hablamos de tus necesidades.", includes: ["Todo lo de Business", "Despliegue dedicado"], limits: [], status: "on_request" },
];
const PLANES_SERVICIOS = [
  { name: "Consulta inicial", description: "Una hora para entender tu proyecto.", includes: ["Sesión de 60 minutos", "Resumen por escrito"], limits: [], m: 9000, y: null },
  { name: "Proyecto a medida", description: "Diseño e interiorismo de un espacio.", includes: ["Propuesta de diseño", "Seguimiento de obra"], limits: [], status: "on_request" },
];

/** Texto bilingüe de los bloques; el título del lienzo es siempre el español. */
const hero = (B, L, titulo, sub, boton, url, id) => B("hero", { title: L(...titulo), subtitle: L(...sub), imageUrl: imagen(id, L(...titulo)), imageAlt: L("Imagen ilustrativa ficticia", "Fiktives Beispielbild"), buttonLabel: L(...boton), buttonUrl: url });
const feats = (B, L, titulo, items) => B("features", { title: L(...titulo), columns: "3", items: items.map(([icon, t, x]) => ({ icon, title: L(...t), text: L(...x), linkLabel: "", linkUrl: "" })) });
const cta = (B, L, t, x, b, url) => B("cta", { title: L(...t), text: L(...x), buttonLabel: L(...b), buttonUrl: url, secondaryLabel: "", secondaryUrl: "" });
const texto = (B, L, titulo, html) => B("text", { title: L(...titulo), html: L(...html.map((h) => h)), align: "left" });
const legalTxt = (B, L, titulo) => B("legal_doc", { title: L(...titulo), versionLabel: L("Versión", "Version"), versionCode: "2026-12", updatedLabel: L("Última actualización", "Zuletzt aktualisiert"), updatedAt: "2026-12-01", html: L("<h2>Alcance</h2><p>Texto de ejemplo del laboratorio. No es un texto legal.</p>", "<h2>Geltungsbereich</h2><p>Beispieltext des Labors. Kein Rechtstext.</p>"), tocTitle: L("Contenido", "Inhalt"), tocLevels: "h2", relatedTitle: L("Otros documentos", "Weitere Dokumente"), related: [] });
const contacto = (B, L) => B("contact_form", { title: L("Escríbenos", "Schreib uns"), intro: L("Déjanos tus datos y te respondemos pronto.", "Hinterlasse deine Daten, wir antworten bald."), buttonLabel: L("Enviar mensaje", "Nachricht senden") });

function tenantSoftware({ id, host, brand }) {
  const planRef = (key, tariff = "monthly") => ({ priceRefPlan: key, priceRefTariff: tariff, priceRefV: "1", priceRefSource: "own" });
  return {
    id, host, brand, tagline: ["Software ficticio para equipos", "Fiktive Software für Teams"],
    plans: PLANES_SOFTWARE, publishPlans: true,
    paginas: [
      { slug: "inicio", title: "Inicio", home: true, publicada: true, menu: true, contenido: (B, L) => [
        hero(B, L, ["Gestiona tu equipo sin fricción", "Verwalte dein Team ohne Reibung"], ["Nimbus Labs reúne proyectos, tareas e informes en un solo sitio (empresa ficticia).", "Nimbus Labs vereint Projekte, Aufgaben und Berichte an einem Ort (fiktives Unternehmen)."], ["Ver precios", "Preise ansehen"], "/precios", "sw-hero"),
        feats(B, L, ["Módulos que se adaptan a ti", "Module, die sich anpassen"], [["layers", ["Proyectos", "Projekte"], ["Planifica y reparte el trabajo.", "Plane und verteile die Arbeit."]], ["bar-chart", ["Informes", "Berichte"], ["Datos claros para decidir.", "Klare Daten für Entscheidungen."]], ["shield", ["Seguridad", "Sicherheit"], ["Roles y permisos por equipo.", "Rollen und Rechte pro Team."]]]),
        B("pricebox", { title: L("Plan Team", "Team-Tarif"), state: "available", price: "79 €", periodicity: "monthly", buttonLabel: L("Empezar", "Starten"), buttonUrl: "/configurador", tone: "highlight", ...planRef("team") }),
        cta(B, L, ["¿Listo para probar?", "Bereit zum Testen?"], ["Configura tu plan y recibe un presupuesto.", "Konfiguriere deinen Tarif und erhalte ein Angebot."], ["Abrir configurador", "Konfigurator öffnen"], "/configurador"),
      ] },
      { slug: "precios", title: "Precios", publicada: true, menu: true, contenido: (B, L) => [
        B("pricing", { title: L("Elige tu plan", "Wähle deinen Tarif"), intro: L("Precios del catálogo propio; cambian solo cuando cambia el catálogo.", "Preise aus dem eigenen Katalog."), billing: "on", plans: PLANES_SOFTWARE.slice(0, 3).map((p, i) => ({ name: p.name, price: "", period: "", description: p.description, features: p.includes.join("\n"), buttonLabel: L("Lo quiero", "Auswählen"), buttonUrl: "/configurador", highlighted: i === 1 ? "on" : "off", ...planRef(p.name.toLowerCase()), priceAnnual: "", periodAnnual: "" })) }),
      ] },
      { slug: "configurador", title: "Configurador", publicada: true, menu: true, contenido: (B, L) => [
        B("configurator", { title: L("Configura tu plan", "Konfiguriere deinen Tarif"), intro: L("Elige plan y periodicidad: el precio lo calcula el servidor.", "Wähle Tarif und Laufzeit."), defaultPlan: "team", source: "own", requestMode: "form", requestLabel: L("Solicitar presupuesto", "Angebot anfordern"), contractLabel: L("Contratar", "Abschließen"), trialLabel: L("Probar gratis", "Kostenlos testen"), notice: L("Nada se contrata automáticamente.", "Nichts wird automatisch abgeschlossen.") }),
      ] },
      { slug: "contacto", title: "Contacto", publicada: true, menu: true, contenido: (B, L) => [contacto(B, L)] },
      { slug: "privacidad", title: "Privacidad", publicada: true, footer: true, contenido: (B, L) => [legalTxt(B, L, ["Política de privacidad (ejemplo)", "Datenschutz (Beispiel)"])] },
    ],
    globales: [{ name: "Banner de novedades", category: "announcement", blocks: (B, L) => [B("cta", { title: L("Novedad: informes automáticos", "Neu: automatische Berichte"), text: L("Disponible en todos los planes.", "In allen Tarifen verfügbar."), buttonLabel: L("Ver más", "Mehr"), buttonUrl: "/precios", secondaryLabel: "", secondaryUrl: "" })] }],
    colecciones: [],
  };
}

function tenantServicios({ id, host, brand }) {
  return {
    id, host, brand, tagline: ["Estudio de interiorismo ficticio", "Fiktives Innenarchitekturbüro"],
    plans: PLANES_SERVICIOS, publishPlans: true,
    paginas: [
      { slug: "inicio", title: "Inicio", home: true, publicada: true, menu: true, contenido: (B, L) => [
        hero(B, L, ["Espacios pensados para vivir", "Räume zum Leben"], ["Atelier Norte diseña interiores (estudio ficticio).", "Atelier Norte gestaltet Interieurs (fiktives Büro)."], ["Ver servicios", "Leistungen ansehen"], "/servicios", "sv-hero"),
        B("collection_list", { title: L("Nuestros servicios", "Unsere Leistungen"), intro: "", collection: "servicios", layout: "grid", buttonLabel: L("Ver ficha", "Details"), maxItems: "6", pageSize: "6" }),
        cta(B, L, ["Pide tu presupuesto", "Fordere dein Angebot an"], ["Cuéntanos tu proyecto.", "Erzähl uns von deinem Projekt."], ["Solicitar presupuesto", "Angebot anfordern"], "/presupuesto"),
      ] },
      { slug: "servicios", title: "Servicios", publicada: true, menu: true, contenido: (B, L) => [
        B("collection_list", { title: L("Catálogo de servicios", "Leistungskatalog"), intro: L("Cada servicio tiene su ficha con precio desde el catálogo.", "Jede Leistung hat ein Datenblatt."), collection: "servicios", layout: "grid", groupByCategory: "on", buttonLabel: L("Ver ficha", "Details"), maxItems: "60", pageSize: "12" }),
      ] },
      { slug: "presupuesto", title: "Presupuesto", publicada: true, menu: true, contenido: (B, L) => [
        B("quote", { title: L("Calcula tu presupuesto", "Berechne dein Angebot"), intro: "", defaultPlan: "consulta-inicial", source: "own", requestMode: "form", requestLabel: L("Solicitar presupuesto", "Angebot anfordern"), contractLabel: L("Contratar", "Abschließen"), notice: L("El equipo revisa y confirma por escrito.", "Das Team prüft und bestätigt schriftlich.") }),
      ] },
      { slug: "contacto", title: "Contacto", publicada: true, menu: true, contenido: (B, L) => [contacto(B, L)] },
    ],
    globales: [],
    colecciones: [{
      name: "Servicios", slug: "servicios", prefix: "servicio", categories: ["Residencial", "Comercial"], schemaType: "Service",
      fields: [{ key: "resumen", label: "Resumen", type: "text", required: true, role: "summary" }, { key: "foto", label: "Foto", type: "image", required: false, role: "image" }, { key: "tarifa", label: "Tarifa", type: "price", required: false, role: "price" }, { key: "detalle", label: "Detalle", type: "rich", required: false }],
      entradas: [
        { title: "Consulta inicial", category: "Residencial", data: { resumen: "Una hora para entender tu proyecto.", foto: { url: imagen("sv-consulta", "Consulta inicial"), alt: "Imagen ficticia" }, tarifa: "plan:consulta-inicial", detalle: "<p>Sesión de 60 minutos con resumen por escrito.</p>" } },
        { title: "Diseño de salón", category: "Residencial", data: { resumen: "Propuesta completa para tu salón.", foto: { url: imagen("sv-salon", "Diseño de salón"), alt: "Imagen ficticia" }, detalle: "<p>Moodboard, planos y lista de compra.</p>" } },
        { title: "Local comercial", category: "Comercial", data: { resumen: "Interiorismo para tiendas y oficinas.", foto: { url: imagen("sv-local", "Local comercial"), alt: "Imagen ficticia" }, detalle: "<p>Del concepto a la apertura.</p>" } },
      ],
    }],
  };
}

function tenantCorporativa({ id, host, brand }) {
  return {
    id, host, brand, tagline: ["Carpintería artesanal ficticia", "Fiktive Tischlerei"], plans: [], paginas: [
      { slug: "inicio", title: "Inicio", home: true, publicada: true, menu: true, contenido: (B, L) => [
        hero(B, L, ["Madera con oficio", "Holz mit Handwerk"], ["Taller Aurora fabrica muebles a medida (empresa ficticia).", "Taller Aurora fertigt Möbel nach Maß (fiktives Unternehmen)."], ["Conócenos", "Über uns"], "/nosotros", "co-hero"),
        feats(B, L, ["Lo que hacemos", "Was wir tun"], [["hammer", ["Muebles a medida", "Maßmöbel"], ["Diseñados contigo.", "Mit dir entworfen."]], ["leaf", ["Materiales locales", "Lokale Materialien"], ["Madera de proximidad.", "Holz aus der Region."]], ["clock", ["Plazos claros", "Klare Fristen"], ["Sabes cuándo termina.", "Du weißt, wann es fertig ist."]]]),
      ] },
      { slug: "nosotros", title: "Nosotros", publicada: true, menu: true, contenido: (B, L) => [texto(B, L, ["Nuestra historia", "Unsere Geschichte"], ["<p>Un taller pequeño con mucho cariño por el detalle. Texto ficticio del laboratorio.</p>", "<p>Eine kleine Werkstatt mit viel Liebe zum Detail. Fiktiver Text des Labors.</p>"])] },
      { slug: "contacto", title: "Contacto", publicada: true, menu: true, contenido: (B, L) => [contacto(B, L)] },
      { slug: "aviso-legal", title: "Aviso legal", publicada: true, footer: true, contenido: (B, L) => [legalTxt(B, L, ["Aviso legal (ejemplo)", "Impressum (Beispiel)"])] },
    ], globales: [], colecciones: [],
  };
}

const tenantVacia = ({ id, host, brand }) => ({ id, host, brand, tagline: ["", ""], plans: [], paginas: [], globales: [], colecciones: [], vacia: true });

export const ESCENARIOS = {
  software: { etiqueta: "Empresa de software", tenants: [tenantSoftware({ id: "nimbus", host: "nimbus.localhost", brand: "Nimbus Labs" })] },
  servicios: { etiqueta: "Empresa de servicios", tenants: [tenantServicios({ id: "atelier", host: "atelier.localhost", brand: "Atelier Norte" })] },
  corporativa: { etiqueta: "Web corporativa básica", tenants: [tenantCorporativa({ id: "aurora", host: "aurora.localhost", brand: "Taller Aurora" })] },
  vacia: { etiqueta: "Empresa sin contenido", tenants: [tenantVacia({ id: "lienzo", host: "lienzo.localhost", brand: "Lienzo Vacío" })] },
  aislamiento: { etiqueta: "Dos empresas independientes", tenants: [
    { ...tenantSoftware({ id: "empresa-a", host: "a.localhost", brand: "Cobalto Digital (A)" }) },
    { ...tenantServicios({ id: "empresa-b", host: "b.localhost", brand: "Brisa Estudio (B)" }) },
  ] },
};
