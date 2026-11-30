/**
 * Manifiestos de los módulos que hoy viven dentro del Core.
 *
 * Los módulos sectoriales se extraerán a repositorios propios; hasta entonces se declaran
 * aquí con el mismo contrato, de modo que licencia, permisos y navegación ya funcionan por
 * manifiesto y la extracción no cambia el comportamiento.
 */
import type { ModuleManifest } from "./contract";
import { CORE_EXTENSION_PANELS } from "../../../shared/panelExtensions";
import { getModuleRegistry } from "./runtime";

export const BUILTIN_MODULES: ModuleManifest[] = [
  {
    id: "cms",
    name: "CMS y sitio web",
    version: "1.0.0",
    kind: "core",
    coreRange: "^1.0.0",
    includedInBase: true,
    description: "Web pública, páginas, menús y multimedia",
    resources: ["http.request", "storage.write.bytes"],
    source: { location: "core" },
  },
  {
    id: "commerce",
    name: "Comercio y reservas",
    version: "1.0.0",
    kind: "core",
    coreRange: "^1.0.0",
    includedInBase: true,
    description: "Catálogo, reservas y pagos online",
    resources: ["http.request", "email.sent"],
    source: { location: "core" },
  },
  {
    id: "tpv",
    name: "TPV",
    version: "1.0.0",
    kind: "core",
    coreRange: "^1.0.0",
    includedInBase: true,
    description: "Punto de venta presencial",
    resources: ["http.request"],
    source: { location: "core" },
  },
  {
    id: "hotel",
    name: "Hotel",
    version: "1.0.0",
    kind: "sector",
    coreRange: "^1.0.0",
    dependsOn: [{ id: "commerce", range: "^1.0.0" }],
    permissions: [{ key: "hotel.manage", description: "Gestionar habitaciones, tarifas y reservas de hotel" }],
    description: "Habitaciones, tarifas, temporadas y reservas de alojamiento",
    resources: ["http.request", "email.sent", "storage.write.bytes"],
    source: { location: "core" },
    ...CORE_EXTENSION_PANELS.hotel,
  },
  {
    id: "spa",
    name: "SPA y bienestar",
    version: "1.0.0",
    kind: "sector",
    coreRange: "^1.0.0",
    dependsOn: [{ id: "commerce", range: "^1.0.0" }],
    permissions: [{ key: "spa.manage", description: "Gestionar tratamientos y reservas de spa" }],
    description: "Tratamientos, recursos, agenda y reservas de spa",
    resources: ["http.request", "email.sent"],
    source: { location: "core" },
    ...CORE_EXTENSION_PANELS.spa,
  },
  {
    id: "restaurants",
    name: "Restaurantes",
    version: "1.0.0",
    kind: "sector",
    coreRange: "^1.0.0",
    dependsOn: [{ id: "commerce", range: "^1.0.0" }],
    permissions: [{ key: "restaurants.manage", description: "Gestionar turnos, mesas y reservas de restaurante" }],
    description: "Turnos, mesas y reservas de restaurante",
    resources: ["http.request", "email.sent"],
    source: { location: "core" },
    ...CORE_EXTENSION_PANELS.restaurants,
  },
  {
    // Elephant Learning (19/11/2026): formación digital con acceso privado por alumno. Se licencia como MÓDULO del
    // plano de control (tenant_entitlements, que concede el operador sin cargo: Quantum) y, desde la Fase 2 de Elephant
    // Academy (29/11/2026), también por la capacidad `learning` (puente módulo-capacidad, como Hotel/Spa/Restaurantes).
    // La fila de módulo se evalúa ANTES que la capacidad: lo concedido a mano no cambia. Mismo id técnico: `academy`
    // es solo el nombre comercial. No se mapea en TRPC_ROUTER_CAPABILITIES (no hay guarda por capacidad).
    id: "learning",
    name: "Elephant Academy",
    capability: "learning",
    version: "1.0.0",
    kind: "addon",
    coreRange: "^1.0.0",
    dependsOn: [{ id: "commerce", range: "^1.0.0" }],
    permissions: [{ key: "learning.manage", description: "Gestionar cursos, matrículas y recursos de formación" }],
    description: "Cursos, matrículas por alumno, aula privada y recursos de formación",
    resources: ["http.request", "email.sent", "storage.write.bytes"],
    source: { location: "core" },
  },
];

/**
 * Extras de Elephant Connect que viven en el Core y se licencian SOLO por capacidad (sin licencia de módulo):
 * no entran en el registro de módulos ni en su catálogo; aportan su menú, rutas y APIs por manifiesto.
 */
export const CONNECT_EXTENSIONS: ModuleManifest[] = [
  {
    id: "people",
    name: "Elephant People",
    version: "1.0.0",
    kind: "addon",
    coreRange: "^1.0.0",
    description: "Empleados, fichajes, horarios y nóminas",
    resources: ["http.request"],
    source: { location: "core" },
    ...CORE_EXTENSION_PANELS.people,
  },
  {
    // Sin capacidad única (Comunidades, Tokens internos o Complete): cada entrada declara la suya
    id: "social_token_net",
    name: "Social Token Net",
    version: "1.0.0",
    kind: "addon",
    coreRange: "^1.0.0",
    description: "Comunidades de clientes y socios, y fidelización con puntos internos",
    resources: ["http.request"],
    source: { location: "core" },
    panel: CORE_EXTENSION_PANELS.socialTokenNet.panel,
  },
  // Elephant Net sin herramientas operativas todavía en el Core: solo su panel general (lo incluido y su estado)
  ...(
    [
      ["ski_net", "Ski Net", "Escuelas de esquí, snowboard y alquiler de material", CORE_EXTENSION_PANELS.skiNet.panel],
      ["travel_net", "Travel Net", "Agencias de viajes y operadores turísticos", CORE_EXTENSION_PANELS.travelNet.panel],
      ["life_net", "Life Net", "Organización personal y familiar", CORE_EXTENSION_PANELS.lifeNet.panel],
    ] as const
  ).map(([id, name, description, panel]): ModuleManifest => ({ id, name, version: "1.0.0", kind: "addon", coreRange: "^1.0.0", description, resources: ["http.request"], source: { location: "core" }, panel })),
];

let registered = false;

/** Idempotente: registra los módulos incorporados y valida el conjunto. */
export function registerBuiltinModules(): void {
  if (registered) return;
  const reg = getModuleRegistry();
  for (const m of BUILTIN_MODULES) if (!reg.get(m.id)) reg.register(m);
  reg.validate();
  registered = true;
}

/** Solo pruebas. */
export function _resetBuiltinForTests(): void {
  registered = false;
}
