/** Créditos de Elephant IA del mes. No pinta nada si no hay cupo que enseñar (o no se puede leer). */
import { Sparkles } from "lucide-react";
import { Link } from "wouter";
import { trpc } from "@/lib/trpc";

export function AiCreditsCard() {
  const q = trpc.aiCredits.status.useQuery(undefined, { retry: false });
  const s = q.data;
  if (!s) return null;
  if (s.source === "own") {
    return <p className="rounded-md border border-border bg-muted/40 p-3 text-sm text-foreground">La IA usa la clave propia de tu empresa: no consume créditos de Elephant IA.</p>;
  }
  if (s.limit === null) return null;
  const pct = s.limit > 0 ? Math.min(100, Math.round((s.used / s.limit) * 100)) : 100;
  const out = s.used >= s.limit;
  const fmt = (n: number) => n.toLocaleString("es-ES");
  return (
    <section aria-label="Créditos de Elephant IA" className="space-y-2 rounded-lg border border-border bg-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-sm font-semibold text-foreground">
          <Sparkles className="h-4 w-4" /> Elephant IA
        </h3>
        <p className="text-sm tabular-nums text-muted-foreground">
          {fmt(Math.min(s.used, s.limit))} de {fmt(s.limit)} créditos este mes
        </p>
      </div>
      <div role="progressbar" aria-label="Créditos usados" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} className="h-2 overflow-hidden rounded-full bg-muted">
        <div className={`h-full ${out ? "bg-destructive" : pct >= 80 ? "bg-warning" : "bg-primary"}`} style={{ width: `${pct}%` }} />
      </div>
      <p className="text-sm text-muted-foreground">
        {out ? "Créditos agotados: la IA no responde hasta que se renueven o amplíes. Los mensajes siguen llegando. " : "Cada respuesta de la IA consume créditos según su longitud y la información que maneja. "}
        El cupo se reinicia el {new Date(s.resetsAt).toLocaleDateString("es-ES", { day: "numeric", month: "long", timeZone: "UTC" })} (día 1 de cada mes). La suscripción se cobra en su fecha mensual de facturación.{" "}
        {pct >= 80 && (
          <Link href="/admin/suscripcion/modulos" className="font-medium text-primary underline">
            Ampliar créditos
          </Link>
        )}
      </p>
    </section>
  );
}
