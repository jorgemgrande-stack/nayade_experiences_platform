import { trpc } from "@/lib/trpc";

export type CatalogLevel = "edit" | "publish" | "admin";

/**
 * Lo que la persona puede hacer en el catálogo (productos, categorías, lugares, variantes y descuentos). Solo informa a la
 * interfaz: la autorización real es la del servidor, que responde FORBIDDEN con `data.appCode = CATALOG_CAPABILITY_REQUIRED`.
 * Quien no entró desde Mi Big Elephant no tiene restricción corporativa. Mientras carga se asume permitido.
 */
export function useCatalogPermissions() {
  const q = trpc.products.catalogPermissions.useQuery(undefined, { staleTime: 60_000, refetchOnWindowFocus: false, retry: false });
  const d = q.data;
  return { restricted: d?.restricted ?? false, canEdit: d?.edit ?? true, canPublish: d?.publish ?? true, canAdmin: d?.admin ?? true };
}

/** Aviso fijo cuando falta publicar o administrar: edición y publicación no se confunden. No pinta nada con todos los permisos. */
export function CatalogPermissionNotice({ className }: { className?: string }) {
  const p = useCatalogPermissions();
  if (!p.restricted || (p.canPublish && p.canAdmin)) return null;
  return (
    <p role="note" data-testid="catalog-permission-notice" className={className ?? "mb-4 rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-sm text-foreground"}>
      <strong>{!p.canPublish ? "Puedes preparar y guardar, no activar." : "Puedes activar y desactivar, no eliminar."}</strong>{" "}
      {!p.canPublish
        ? "Crear categorías, lugares y códigos, y activar o desactivar productos, exige permiso de publicación del catálogo. Pídeselo a un administrador de Big Elephant."
        : "Eliminar exige permiso de administración del catálogo."}
    </p>
  );
}
