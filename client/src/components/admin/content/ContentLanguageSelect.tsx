/** Selector «Idioma del contenido» de Web y Elephant Studio. Con un solo idioma no se muestra. */
import { Languages } from "lucide-react";
import type { ContentLanguageOption } from "@/hooks/useContentLocale";
import { localeAutonym } from "@/hooks/useSiteLocale";
import { useStudioText } from "@/components/admin/studio/useStudioText";
import { cn } from "@/lib/utils";

export function ContentLanguageSelect({ languages, value, onChange, compact = false, className }: {
  languages: ContentLanguageOption[];
  value: string;
  onChange: (locale: string) => void;
  /** Barra del editor: la etiqueta solo se lee (no ocupa sitio). */
  compact?: boolean;
  className?: string;
}) {
  const tx = useStudioText();
  if (languages.length < 2) return null;
  return (
    <label className={cn("inline-flex min-w-0 max-w-full items-center gap-1.5 text-sm", compact && "shrink-0", className)} title={tx("Idioma del contenido")}>
      <Languages className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      <span className={compact ? "sr-only" : "font-medium"}>{tx("Idioma del contenido")}</span>
      <select
        className="h-9 min-w-0 max-w-[13rem] rounded-md border border-input bg-background px-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        value={value}
        onChange={(e) => onChange(e.target.value)}
      >
        {languages.map((l) => (
          <option key={l.locale} value={l.locale}>
            {localeAutonym(l.locale)}{l.isDefault ? ` · ${tx("principal")}` : l.isPublic ? "" : ` · ${tx("en preparación")}`}
          </option>
        ))}
      </select>
    </label>
  );
}
