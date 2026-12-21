/** Fuentes FICTICIAS solo para pruebas (QA). No son contrato de ningún catálogo real y no se importan desde código de producción. */
import type { SourceDescriptor } from "./descriptors";

export const FICTITIOUS_SOURCES: readonly SourceDescriptor[] = [
  {
    key: "fuente-ficticia-qa",
    label: "Fuente ficticia (QA)",
    access: "granted",
    status: "authorized",
    ownerTenantId: null,
    collections: [
      {
        key: "elementos",
        label: "Elementos de prueba",
        fields: [
          { key: "titulo", label: "Título", type: "text", public: true },
          { key: "detalle", label: "Detalle", type: "text", public: true },
          { key: "nota_reservada", label: "Nota reservada", type: "text", public: false },
          { key: "coste_interno", label: "Coste interno", type: "money", public: false, internal: true },
        ],
      },
    ],
  },
  { key: "fuente-provisional-qa", label: "Fuente provisional (QA)", access: "granted", status: "provisional", ownerTenantId: null, collections: [{ key: "elementos", label: "Elementos", fields: [{ key: "titulo", label: "Título", type: "text", public: true }] }] },
  { key: "fuente-propia-qa", label: "Datos propios (QA)", access: "own", status: "authorized", ownerTenantId: null, collections: [{ key: "elementos", label: "Elementos", fields: [{ key: "titulo", label: "Título", type: "text", public: true }] }] },
];
