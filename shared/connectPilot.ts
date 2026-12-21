/**
 * Elephant Centralita y Elephant SMS en «Amplía tu empresa» (12/12/2026). Son módulos «En piloto»: no son productos del
 * catálogo (sin precio ni compra) y se apoyan en Elephant Voice. Esta función decide, con la situación real de la empresa,
 * a dónde lleva el botón de cada tarjeta (hoy solo si el catálogo aún no trae la ficha de Elephant Phone, de la que son funciones). No concede nada: las pantallas siguen exigiendo licencia en el servidor.
 */
import { NUMBERS_PATH, PBX_PATH, SMS_PATH } from "./zadarma";

export const VOICE_PRODUCT_KEY = "connect-voice";
export const PHONE_PRODUCT_KEY = "connect-phone";
export const WHATSAPP_PRODUCT_KEY = "connect-whatsapp-ai";

export interface PilotModule {
  id: "centralita" | "sms";
  name: string;
  lead: string;
  can: string[];
  path: string;
}

export const PILOT_MODULES: readonly PilotModule[] = [
  {
    id: "centralita",
    name: "Elephant Centralita",
    lead: "Quién contesta cuando llaman a tu empresa, y el historial de llamadas.",
    can: ["Elegir el número por el que entran las llamadas", "Configurar extensiones y un grupo de atención", "Ver a dónde irá una llamada antes de aplicar"],
    path: PBX_PATH,
  },
  {
    id: "sms",
    name: "Elephant SMS",
    lead: "Envía SMS desde un número móvil de tu empresa. En piloto.",
    can: ["Enviar un SMS desde el número de tu empresa (en piloto: hoy solo se comprueba que el proveedor lo ha aceptado, no que se haya entregado)", "Requiere un móvil +34 6 y puede pedir documentación"],
    path: SMS_PATH,
  },
];

export const MY_NUMBERS_PATH = NUMBERS_PATH;

/** `hasVoice`: la empresa tiene telefonía convencional: Elephant Phone o Elephant Voice, que la incluye. */
export function pilotAction(m: Pick<PilotModule, "path">, o: { hasVoice: boolean; telephonyOn: boolean; fichaPublished?: boolean }, fichaOf: (key: string) => string): { label: string; href: string; note: string } {
  if (o.hasVoice && o.telephonyOn) return { label: "Abrir vista simulada", href: m.path, note: "Funciona en modo de prueba, con un proveedor simulado: no se contrata nada ni se hace ninguna llamada o envío real." };
  // Si la ficha de Elephant Phone aún no está en el catálogo de la empresa, no se manda a una página que no existe.
  if (o.fichaPublished === false) return { label: "Consultar con el equipo", href: "/admin/soporte", note: "Elephant Phone aún no está en el catálogo de tu empresa: escríbenos desde Soporte y te informamos de cómo activarlo." };
  if (o.hasVoice) return { label: "Ver Elephant Phone", href: fichaOf(PHONE_PRODUCT_KEY), note: "Aún no está activado en tu empresa: pídelo desde la ficha de Elephant Phone." };
  return { label: "Ver Elephant Phone", href: fichaOf(PHONE_PRODUCT_KEY), note: "Forma parte de Elephant Phone (y de Elephant Voice, que la incluye): primero hay que activarlo." };
}

/**
 * Elephant Phone: qué funciona hoy y qué no, honesto. «Simulado» = probado solo contra un proveedor simulado; «Previsto» =
 * sin desarrollar. Ninguna de las dos se presenta como operativa contra el proveedor real.
 */
export const PHONE_INCLUDES: ReadonlyArray<{ title: string; text: string; status: "simulated" | "planned" }> = [
  { title: "Gestión de numeración", text: "Consulta el catálogo, conecta tu cuenta, sincroniza tus números y asígnalos a cada servicio compatible.", status: "simulated" },
  { title: "Centralita virtual y extensiones", text: "Extensiones, grupo de atención, saludo y destino si nadie contesta.", status: "simulated" },
  { title: "SMS", text: "Envío de SMS cuando el proveedor y el número lo permiten; solo se comprueba que el proveedor lo acepta, sin confirmación de entrega.", status: "simulated" },
  { title: "Diagnóstico de conexión", text: "Qué responde, qué falta configurar y desde cuándo se comprobó.", status: "simulated" },
  { title: "Horarios, desvíos y grupos de llamadas", text: "Horarios de atención y reglas de desvío más allá del grupo básico.", status: "planned" },
  { title: "Locuciones y menús IVR", text: "Mensajes de bienvenida y menús de opciones.", status: "planned" },
  { title: "Buzón de voz", text: "Mensajes dejados fuera de horario.", status: "planned" },
  { title: "Historial y estadísticas de llamadas", text: "Registro de llamadas y estadísticas.", status: "planned" },
];

/**
 * Qué incluye Elephant Voice, a simple vista: la telefonía va dentro, no solo el agente de voz. Coherente con
 * Elephant Phone: la centralita cubre extensiones, grupo, saludo y destino; los horarios no están en el panel (se
 * gestionan en el del proveedor) y la telefonía se prueba hoy en simulación.
 */
export const VOICE_INCLUDES: ReadonlyArray<{ title: string; text: string }> = [
  { title: "Elephant Phone (telefonía)", text: "Incluye la telefonía convencional de Elephant Phone, con tu cuenta de telefonía; el consumo lo pagas directamente al proveedor. Hoy se prueba en simulación." },
  { title: "Centralita virtual", text: "Extensiones, grupo de atención, saludo y qué hacer si nadie contesta. Los horarios de atención se gestionan por ahora en el panel de tu proveedor." },
  { title: "Numeración", text: "Consulta el catálogo, usa tu número y asígnalo a cada servicio compatible." },
  { title: "Agente de voz con IA", text: "Centralita con asistente de voz con IA (cuenta propia de Vapi): atiende llamadas y resuelve dudas. Se configura aparte y se puede dejar para después. La telefonía convencional integrada está en piloto y todavía no opera con el proveedor real." },
];

/** Textos del bloque «número» de las fichas de WhatsApp AI, Elephant Voice y Elephant Phone (cada una habla de lo suyo). */
export function numberOptionsCopy(productKey: string): { title: string; own: string; manage: string; isWhatsapp: boolean } {
  if (productKey === WHATSAPP_PRODUCT_KEY) return { isWhatsapp: true, title: "El número de WhatsApp", own: "Usa un número de WhatsApp Business o un móvil que ya tengas. Meta lo verifica por SMS o llamada; la conexión con Meta es un paso aparte.", manage: "Elegir o cambiar el número" };
  if (productKey === PHONE_PRODUCT_KEY) return { isWhatsapp: false, title: "Los números de tu telefonía", own: "Un número que ya tienes con tu proveedor de telefonía y que quieres usar en tu centralita.", manage: "Ver mis números" };
  return { isWhatsapp: false, title: "El número de tu agente de voz", own: "Un número que ya tienes y que quieres que atienda tu agente de voz.", manage: "Ver mis números" };
}
