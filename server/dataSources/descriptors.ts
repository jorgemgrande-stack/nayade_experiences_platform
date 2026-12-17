/**
 * Descriptores de las fuentes de datos que el CRM puede conceder (D1).
 *
 * El plano de control no ejecuta fuentes: solo necesita saber qué fuentes existen, qué colecciones y campos tienen y cuáles de
 * esos campos son públicos. Es el MISMO contrato que declara cada `DataSource` del Core (`model.ts`); un test comprueba que
 * ambos coinciden cuando la fuente real se registre (D2). No hay aquí ninguna lectura de datos ni ningún permiso.
 */
import type { DataSource, SourceCollection } from "./model";

export interface SourceDescriptor {
  key: string;
  label: string;
  access: DataSource["access"];
  /** Empresa propietaria; null = la plataforma. */
  ownerTenantId: string | null;
  collections: SourceCollection[];
}

/** Resumen de un descriptor a partir de una fuente real del Core (para el test de coincidencia). */
export const describeSource = (s: DataSource, ownerTenantId: string | null = null): SourceDescriptor => ({ key: s.key, label: s.label, access: s.access, ownerTenantId, collections: s.collections });

export const SOURCE_DESCRIPTORS: readonly SourceDescriptor[] = [
  {
    key: "elephant-catalog",
    label: "Catálogo central de Elephant",
    access: "granted",
    ownerTenantId: null,
    collections: [
      {
        key: "products",
        label: "Productos y planes",
        fields: [
          { key: "name", label: "Nombre", type: "text", public: true },
          { key: "description", label: "Descripción", type: "text", public: true },
          { key: "price", label: "Precio de venta", type: "money", public: true },
          { key: "image", label: "Imagen", type: "text", public: true },
          { key: "sku", label: "Referencia", type: "text", public: true },
          { key: "internalCost", label: "Coste interno", type: "money", public: false },
          { key: "supplier", label: "Proveedor", type: "text", public: false },
        ],
      },
    ],
  },
];
