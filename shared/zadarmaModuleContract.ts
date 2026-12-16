/**
 * Metadatos de Telefonía para el contrato de integración de módulos de Mi Big Elephant (propuesto en
 * docs/architecture/MI_BIG_ELEPHANT.md): id, nombre, categoría, ruta base, permiso mínimo, dependencias, disponibilidad,
 * costes externos y asistente de configuración. Mi Big Elephant lo consume por referencia; este fichero no activa nada ni
 * concede ninguna licencia (la licencia y la integración encendida se siguen comprobando en el servidor).
 *
 * Telefonía NO es un producto nuevo del catálogo: usa las capacidades `voice-ai` y `whatsapp-ai` ya existentes.
 */
import { PBX_PATH, SMS_PATH, TELEPHONY_PATH, TELEPHONY_SETUP_PATH } from "./zadarma";

export const AVAILABILITY_LEVELS = ["development", "internal", "private_beta", "public_beta", "available"] as const;
export type Availability = (typeof AVAILABILITY_LEVELS)[number];

export interface ConnectModuleContract {
  id: string;
  name: string;
  /** Clave del conjunto de iconos del administrador. */
  icon: string;
  category: string;
  /** Dónde se abre el módulo y su asistente de configuración. */
  basePath: string;
  setupPath: string;
  /** Rol mínimo en el panel de la empresa. */
  minimumRole: "admin";
  /** Capacidades de licencia (catálogo existente) de las que depende; con cualquiera de ellas se abre. */
  requiresAnyCapability: readonly string[];
  dependsOn: readonly string[];
  /** Disponibilidad técnica, independiente de la comercial. */
  availability: Availability;
  /** Costes que la empresa paga directamente a terceros (no a Big Elephant). */
  externalCosts: readonly string[];
  subRoutes: readonly string[];
}

export const TELEPHONY_MODULE: ConnectModuleContract = {
  id: "connect-telephony",
  name: "Telefonía",
  icon: "phone-call",
  category: "Elephant Connect",
  basePath: TELEPHONY_PATH,
  setupPath: TELEPHONY_SETUP_PATH,
  minimumRole: "admin",
  requiresAnyCapability: ["voice-ai", "whatsapp-ai", "phone"],
  dependsOn: [],
  availability: "internal",
  externalCosts: ["Cuenta, numeración, saldo y llamadas del proveedor de telefonía: los contrata y paga la propia empresa directamente."],
  subRoutes: [PBX_PATH, SMS_PATH],
};
