import { trpc } from "@/lib/trpc";
import { useStudioText } from "@/components/admin/studio/useStudioText";
import type { ContrastLevel } from "@shared/studio/styleImpact";

const LEVEL_CLASS: Record<ContrastLevel, string> = { aaa: "text-success", aa: "text-success", large: "text-warning", fail: "text-destructive" };

/** ES-027 — Qué cambiará (y qué no) al tocar el estilo global. Solo lectura: no guarda nada. */
export function StyleImpactPanel() {
  const tx = useStudioText();
  const q = trpc.cms.styleImpact.useQuery(undefined, { staleTime: 30_000, retry: false });
  if (q.isLoading) return <p className="text-xs text-muted-foreground">{tx("Calculando el impacto del estilo…")}</p>;
  if (!q.data) return null;
  const { palette = [], usage, hasPalette = false, truncated = false } = q.data as Partial<typeof q.data> & { usage?: NonNullable<typeof q.data>["usage"] };
  if (!usage) return null;
  const PAIR: Record<string, string> = {
    text: tx("Texto sobre el fondo"), muted: tx("Texto secundario sobre el fondo"), accent: tx("Color de acento sobre el fondo"), accentButton: tx("Texto de los botones de acento"), header: tx("Texto de la cabecera"), footer: tx("Texto del pie"),
  };
  const LEVEL: Record<ContrastLevel, string> = { aaa: tx("Excelente"), aa: tx("Correcto"), large: tx("Solo para texto grande"), fail: tx("Insuficiente") };
  return (
    <section aria-labelledby="style-impact-h" className="mx-4 mb-4 space-y-3 rounded-lg border border-border bg-muted/30 p-3">
      <h3 id="style-impact-h" className="text-sm font-semibold">{tx("Impacto del estilo global")}</h3>
      <p className="text-xs text-muted-foreground">
        {usage.blocks === 0
          ? tx("Todavía no hay páginas publicadas con bloques: el estilo se aplicará a lo que publiques.")
          : tx("De {n} bloques publicados en {p} páginas, {f} siguen el estilo global y {o} llevan colores o tipografía propios (esos no cambian).", { n: usage.blocks, p: usage.pages, f: usage.following, o: usage.blocks - usage.following })}
        {truncated ? ` ${tx("(se han revisado las primeras 500 páginas)")}` : ""}
      </p>
      {usage.pageAccents.length > 0 && <p className="text-xs">{tx("Páginas con su propio color de acento: {list}.", { list: usage.pageAccents.map((s) => `/${s}`).join(", ") })}</p>}
      {usage.mostOverridden.length > 0 && (
        <p className="text-xs text-muted-foreground">{tx("Revisa primero: {list}.", { list: usage.mostOverridden.map((m) => `/${m.slug} (${m.own}/${m.total})`).join(", ") })}</p>
      )}
      {hasPalette ? (
        <ul className="space-y-1 text-xs">
          {palette.map((r) => (
            <li key={r.id} className="flex items-center justify-between gap-3">
              <span>{PAIR[r.id]}</span>
              <span className={LEVEL_CLASS[r.level]}>{r.ratio.toFixed(1)}:1 · {LEVEL[r.level]}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-xs text-muted-foreground">{tx("Tu web usa los colores de serie: no hay paleta propia que revisar.")}</p>
      )}
    </section>
  );
}
