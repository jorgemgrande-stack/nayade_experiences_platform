import { useState } from "react";
import { trpc } from "@/lib/trpc";
import AdminLayout from "@/components/AdminLayout";
import { LayoutGrid, CheckCircle, Loader2, ArrowUp, ArrowDown, X, Plus } from "lucide-react";
import { useVocabulary } from "@/lib/vocabulary";
import { useStudioText } from "@/components/admin/studio/useStudioText";
import { useI18n } from "@/i18n/I18nProvider";
import { formatEur } from "@/lib/money";
import { PanelError } from "@/components/admin/PanelStates";
import { PanelPageHeader } from "@/components/admin/PanelUi";
import CmsSectionNav from "./CmsSectionNav";

// ─── Constantes de módulos disponibles ───────────────────────────────────────
const HOME_MODULES = [
  {
    key: "experiences_featured",
    label: "Nuestras Experiencias",
    description: "Productos que aparecen en la sección principal de experiencias de la home",
    icon: "🏄",
  },
  {
    key: "packs_day",
    label: "Packs de Día Completo",
    description: "Productos que aparecen en la sección de packs de la home",
    icon: "📦",
  },
];

/** Mismas secciones con nombres genéricos para una pyme (sin el vocabulario de actividades de la instalación propia). */
const GENERIC_LABELS: Record<string, { label: string; description: string; icon: string }> = {
  experiences_featured: { label: "Productos destacados", description: "Productos o servicios que aparecen en la sección principal de la portada", icon: "⭐" },
  packs_day: { label: "Paquetes", description: "Productos que aparecen en la sección de paquetes de la portada", icon: "📦" },
};

// ─── Componente de selección para un módulo ───────────────────────────────────
function ModuleEditor({ moduleKey, label, description, icon }: { moduleKey: string; label: string; description: string; icon: string }) {
  const tx = useStudioText();
  const { locale } = useI18n();
  const moneyLocale = locale === "de" ? "de" : "es";
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  const { data: allExperiences, isError: expError, error: expErr, refetch: refetchExp } = trpc.products.getAll.useQuery();
  const { data: moduleItems, refetch, isError: modError, error: modErr } = trpc.homeModules.getModule.useQuery({ moduleKey });

  const setModule = trpc.homeModules.setModule.useMutation({
    onSuccess: () => {
      refetch();
      setSaving(false);
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    },
    onError: () => setSaving(false),
  });

  const selectedIds: number[] = moduleItems?.map((i) => i.experienceId) ?? [];

  const toggleExperience = (id: number) => {
    const newIds = selectedIds.includes(id)
      ? selectedIds.filter((x) => x !== id)
      : [...selectedIds, id];
    setSaving(true);
    setSaved(false);
    setModule.mutate({ moduleKey, experienceIds: newIds });
  };

  const moveUp = (id: number) => {
    const idx = selectedIds.indexOf(id);
    if (idx <= 0) return;
    const newIds = [...selectedIds];
    [newIds[idx - 1], newIds[idx]] = [newIds[idx], newIds[idx - 1]];
    setSaving(true);
    setModule.mutate({ moduleKey, experienceIds: newIds });
  };

  const moveDown = (id: number) => {
    const idx = selectedIds.indexOf(id);
    if (idx < 0 || idx >= selectedIds.length - 1) return;
    const newIds = [...selectedIds];
    [newIds[idx], newIds[idx + 1]] = [newIds[idx + 1], newIds[idx]];
    setSaving(true);
    setModule.mutate({ moduleKey, experienceIds: newIds });
  };

  type Exp = NonNullable<typeof allExperiences>[number];
  const selectedExperiences = selectedIds
    .map((id) => allExperiences?.find((e: Exp) => e.id === id))
    .filter(Boolean) as Exp[];

  const availableExperiences = allExperiences?.filter((e: Exp) => !selectedIds.includes(e.id) && e.isActive) ?? [];

  if (expError || modError) {
    return <PanelError className="mb-5" error={expErr ?? modErr} onRetry={() => { void refetchExp(); void refetch(); }} />;
  }

  return (
    <div className="bg-muted/30 border border-border/50 rounded-xl p-5 mb-5">
      {/* Header del módulo */}
      <div className="flex items-center gap-3 mb-4 pb-4 border-b border-border/50">
        <span className="text-2xl">{icon}</span>
        <div className="flex-1 min-w-0">
          <h3 className="text-base font-semibold text-foreground m-0">{label}</h3>
          <p className="text-xs text-muted-foreground mt-0.5">{description}</p>
        </div>
        {saving && (
          <span className="flex items-center gap-1.5 text-xs text-warning font-medium">
            <Loader2 className="w-3 h-3 animate-spin" />{" "}{tx("Guardando...")}</span>
        )}
        {saved && (
          <span className="flex items-center gap-1.5 text-xs text-success font-medium">
            <CheckCircle className="w-3 h-3" />{" "}{tx("Guardado")}</span>
        )}
      </div>

      <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
        {/* Columna izquierda: seleccionados */}
        <div>
          <div className="flex items-center gap-2 mb-3">
            <span className="bg-primary text-primary-foreground text-xs font-bold rounded-full px-2 py-0.5">
              {selectedIds.length}
            </span>
            <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">{tx("Productos seleccionados")}</span>
          </div>
          {selectedExperiences.length === 0 ? (
            <div className="py-8 text-center text-muted-foreground text-xs border-2 border-dashed border-border rounded-lg">{tx("Sin productos seleccionados.")}<br />{tx("Añade desde la lista de la derecha.")}</div>
          ) : (
            <div className="flex flex-col gap-2">
              {selectedExperiences.map((exp, idx) => (
                <div key={exp.id} className="flex items-center gap-2 bg-primary/10 border border-primary/20 rounded-lg p-2">
                  {exp.image1 ? (
                    <img src={exp.image1} alt={exp.title} className="w-10 h-10 object-cover rounded-md shrink-0" />
                  ) : (
                    <div className="w-10 h-10 bg-muted rounded-md shrink-0 flex items-center justify-center text-base">🖼️</div>
                  )}
                  <div className="flex-1 min-w-0">
                    <div className="text-xs font-semibold text-foreground truncate">{exp.title}</div>
                    <div className="text-xs text-muted-foreground">{formatEur(exp.basePrice, { locale: moneyLocale })}</div>
                  </div>
                  <div className="flex flex-col gap-1">
                    <button
                      onClick={() => moveUp(exp.id)}
                      aria-label={tx("Mover arriba")}
                      title={tx("Mover arriba")}
                      disabled={idx === 0}
                      className="w-6 h-6 rounded border border-border flex items-center justify-center text-muted-foreground hover:text-foreground hover:border-border/80 disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
                    >
                      <ArrowUp className="w-3 h-3" />
                    </button>
                    <button
                      onClick={() => moveDown(exp.id)}
                      aria-label={tx("Mover abajo")}
                      title={tx("Mover abajo")}
                      disabled={idx === selectedExperiences.length - 1}
                      className="w-6 h-6 rounded border border-border flex items-center justify-center text-muted-foreground hover:text-foreground hover:border-border/80 disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
                    >
                      <ArrowDown className="w-3 h-3" />
                    </button>
                  </div>
                  <button
                    onClick={() => toggleExperience(exp.id)}
                    aria-label={tx("Quitar")}
                    title={tx("Quitar")}
                    className="w-7 h-7 bg-danger/10 border border-danger/30 rounded-md flex items-center justify-center text-danger hover:bg-danger/20 transition-colors shrink-0"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Columna derecha: disponibles */}
        <div>
          <div className="flex items-center gap-2 mb-3">
            <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">{tx("Productos disponibles")}</span>
          </div>
          {availableExperiences.length === 0 ? (
            <div className="py-8 text-center text-muted-foreground text-xs">{tx("Todos los productos están seleccionados")}</div>
          ) : (
            <div className="flex flex-col gap-2 max-h-96 overflow-y-auto pr-1">
              {availableExperiences.map((exp) => (
                <div key={exp.id} className="flex items-center gap-2 bg-muted/30 border border-border/50 rounded-lg p-2 hover:bg-muted/50 transition-colors">
                  {exp.image1 ? (
                    <img src={exp.image1} alt={exp.title} className="w-10 h-10 object-cover rounded-md shrink-0" />
                  ) : (
                    <div className="w-10 h-10 bg-muted rounded-md shrink-0 flex items-center justify-center text-base">🖼️</div>
                  )}
                  <div className="flex-1 min-w-0">
                    <div className="text-xs font-medium text-foreground truncate">{exp.title}</div>
                    <div className="text-xs text-muted-foreground">{formatEur(exp.basePrice, { locale: moneyLocale })}</div>
                  </div>
                  <button
                    onClick={() => toggleExperience(exp.id)}
                    className="flex items-center gap-1 bg-primary hover:bg-primary/90 text-primary-foreground text-xs font-semibold rounded-md px-2.5 py-1.5 max-sm:min-h-8 transition-colors shrink-0"
                  >
                    <Plus className="w-3 h-3" />{" "}{tx("Añadir")}</button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// ─── Página principal ─────────────────────────────────────────────────────────
export default function HomeModulesManager() {
  const tx = useStudioText();
  const { licensed } = useVocabulary();
  const title = licensed ? tx("Módulos de portada") : tx("Módulos de la Home");
  return (
    <AdminLayout title={title}>
      <div className="py-6">
        <CmsSectionNav />
        <PanelPageHeader
          icon={<LayoutGrid />}
          title={title}
          description={tx("Selecciona qué productos aparecen en cada sección de la página principal. El orden de la lista determina el orden en la web.")}
        />

        {/* Módulos */}
        {HOME_MODULES.map((m) => (licensed ? { ...m, ...GENERIC_LABELS[m.key] } : m)).map((mod) => (
          <ModuleEditor
            key={mod.key}
            moduleKey={mod.key}
            label={tx(mod.label)}
            description={tx(mod.description)}
            icon={mod.icon}
          />
        ))}
      </div>
    </AdminLayout>
  );
}
