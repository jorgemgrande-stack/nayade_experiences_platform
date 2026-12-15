import { trpc } from "@/lib/trpc";
import { useStudioText } from "@/components/admin/studio/useStudioText";

export type StudioLevel = "edit" | "publish" | "admin";

/**
 * Lo que la persona puede hacer en Elephant Studio. Solo informa a la interfaz (ocultar o deshabilitar con explicación):
 * la autorización real es la del servidor, que responde FORBIDDEN con `data.appCode = STUDIO_CAPABILITY_REQUIRED`.
 * Quien no entró desde Mi Big Elephant no tiene restricción corporativa y todo queda como siempre (`restricted: false`).
 * Mientras carga se asume permitido: no cambia nada en empresas comerciales y el servidor rechaza lo que no proceda.
 */
export function useStudioPermissions() {
  const q = trpc.cms.studioPermissions.useQuery(undefined, { staleTime: 60_000, refetchOnWindowFocus: false, retry: false });
  const d = q.data;
  return {
    restricted: d?.restricted ?? false,
    canEdit: d?.edit ?? true,
    canPublish: d?.publish ?? true,
    canAdmin: d?.admin ?? true,
  };
}

/** Texto que explica el permiso que falta para cada nivel (es/de vía los textos de Studio). */
export function useStudioDeniedText() {
  const tx = useStudioText();
  return (level: StudioLevel) =>
    level === "publish" ? tx("Necesitas permiso de publicación") : level === "admin" ? tx("Necesitas permiso de administración de Studio") : tx("Necesitas permiso de edición de contenidos");
}

/** Aviso fijo para pantallas o secciones que exigen un nivel que la persona no tiene; no pinta nada si lo tiene. */
export function StudioPermissionNotice({ level, className }: { level: StudioLevel; className?: string }) {
  const p = useStudioPermissions();
  const tx = useStudioText();
  const denied = useStudioDeniedText();
  const ok = level === "publish" ? p.canPublish : level === "admin" ? p.canAdmin : p.canEdit;
  if (ok) return null;
  return (
    <p role="note" data-testid="studio-permission-notice" className={className ?? "rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-sm text-foreground"}>
      <strong>{denied(level)}.</strong>{" "}
      {tx("Puedes editar y guardar borradores. Para publicar, despublicar o eliminar pide permiso a un administrador de Big Elephant.")}
    </p>
  );
}
