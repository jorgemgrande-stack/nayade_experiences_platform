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
    lead: "Envía SMS desde un número móvil de tu empresa y consulta su estado.",
    can: ["Enviar un SMS y ver si Zadarma lo aceptó, lo entregó o lo rechazó", "Recibir las respuestas en una bandeja", "Requiere un móvil +34 6 y puede pedir documentación"],
    path: SMS_PATH,
  },
];

export const MY_NUMBERS_PATH = NUMBERS_PATH;

/** `hasVoice`: la empresa tiene telefonía convencional: Elephant Phone o Elephant Voice, que la incluye. */
export function pilotAction(m: Pick<PilotModule, "path">, o: { hasVoice: boolean; telephonyOn: boolean }, fichaOf: (key: string) => string): { label: string; href: string; note: string } {
  if (o.hasVoice && o.telephonyOn) return { label: "Abrir vista simulada", href: m.path, note: "Funciona con Zadarma simulado: no se contrata nada ni se hace ninguna llamada o envío real." };
  if (o.hasVoice) return { label: "Ver Elephant Phone", href: fichaOf(PHONE_PRODUCT_KEY), note: "Aún no está activado en tu empresa: se activa en el piloto." };
  return { label: "Ver Elephant Phone", href: fichaOf(PHONE_PRODUCT_KEY), note: "Forma parte de Elephant Phone (y de Elephant Voice, que la incluye): primero hay que activarlo." };
}
