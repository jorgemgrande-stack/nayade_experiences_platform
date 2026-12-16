/**
 * Elephant Academy por cupo de alumnos: elegir tramo al contratar o ampliar, y ver lo contratado y lo usado.
 * El importe no se calcula aquí: la tarjeta enseña el precio del catálogo y la vista previa, lo que se cobrará.
 */
import { Link } from "wouter";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { panelTextNow as px, panelTagNow } from "@/i18n/usePanelText";
import type { ConnectCatalogItem } from "@/components/connect/useConnect";

export const ACADEMY_SETUP_HREF = "/admin/formacion";

export type Tier = NonNullable<ConnectCatalogItem["tiers"]>[number];
const euros = (cents: number, currency: string) => new Intl.NumberFormat(panelTagNow(), { style: "currency", currency }).format(cents / 100);

/** Tamaño del cupo de un tramo: alumnos (Academy) o créditos al mes (Elephant IA). */
export const tierSize = (t: Tier) => t.students ?? t.credits ?? 0;
export const isCreditTiers = (tiers: Tier[]) => tiers.some((t) => t.credits !== undefined);

/** Tramos que se pueden elegir: a la venta y por encima del cupo que ya se tiene. */
export const selectableTiers = (tiers: Tier[], currentLimit: number | null) => tiers.filter((t) => t.purchasable && !!t.monthly && (currentLimit === null || tierSize(t) > currentLimit));

export function AcademyTierPicker({ tiers, value, onChange, currentLimit }: { tiers: Tier[]; value: string | null; onChange: (key: string) => void; currentLimit: number | null }) {
  const open = new Set(selectableTiers(tiers, currentLimit).map((t) => t.key));
  const credits = isCreditTiers(tiers);
  return (
    <fieldset className="space-y-2" data-testid="academy-tiers">
      <legend className="text-sm font-semibold text-foreground">{credits ? px("Elige cuántos créditos al mes") : px("Elige el cupo de alumnos")}</legend>
      {tiers.map((t) => (
        <label key={t.key} className={`flex items-center gap-3 rounded-xl border p-3 text-sm ${value === t.key ? "border-primary bg-primary/5" : "border-border"} ${open.has(t.key) ? "cursor-pointer" : "opacity-60"}`}>
          <input type="radio" name="academy-tier" value={t.key} checked={value === t.key} disabled={!open.has(t.key)} onChange={() => onChange(t.key)} />
          <span className="min-w-0 flex-1">
            <span className="block font-semibold text-foreground">{t.name}</span>
            <span className="block text-muted-foreground">
              {credits ? px("Créditos al mes") : px("Alumnos activos como máximo")}: {tierSize(t).toLocaleString(panelTagNow())}
              {currentLimit === tierSize(t) ? ` · ${px("Tu cupo actual")}` : ""}
            </span>
          </span>
          {t.monthly && (
            <span className="text-right font-semibold text-foreground">
              {euros(t.monthly.amountCents, t.monthly.currency)}
              <span className="block text-xs font-normal text-muted-foreground">{px("al mes, IVA aparte")}</span>
            </span>
          )}
        </label>
      ))}
      <p className="text-xs text-muted-foreground">
        {credits
          ? px("Cada respuesta de la IA consume créditos según su longitud y la información que maneja. El cupo de créditos se reinicia el día 1 de cada mes y los no usados no se acumulan. La suscripción se cobra en su fecha mensual de facturación.")
          : px("Cuenta como alumno cada persona con una matrícula activa que no ha vencido, también si aún no ha empezado, esté en uno o en varios cursos. No cuentan las demostraciones ni las matrículas vencidas, suspendidas o revocadas.")}
      </p>
    </fieldset>
  );
}

/** Cupo contratado y uso, en la ficha de quien ya tiene Academy. */
export function AcademySeats({ tiers, onUpgrade }: { tiers: Tier[] | undefined; onUpgrade: (() => void) | null }) {
  const seats = trpc.learning.admin.seats.useQuery(undefined, { retry: false });
  if (!seats.data) return null;
  const { limit, used } = seats.data;
  const full = limit !== null && used >= limit;
  const canGrow = !!onUpgrade && limit !== null && !!tiers && selectableTiers(tiers, limit).length > 0;
  return (
    <div className="space-y-2 rounded-xl bg-muted/50 p-3 text-sm" data-testid="academy-seats">
      <p className="flex justify-between gap-3">
        <span>{px("Alumnos activos")}</span>
        <strong className="text-foreground">{limit === null ? `${used} · ${px("sin límite")}` : `${used} / ${limit}`}</strong>
      </p>
      {full && <p className="text-xs text-foreground">{px("Has llegado al cupo. Quienes ya tienen acceso lo conservan; para admitir más alumnos, amplía el cupo.")}</p>}
      {canGrow && (
        <Button type="button" variant="outline" size="sm" className="w-full" onClick={onUpgrade!}>
          {px("Ampliar cupo")}
        </Button>
      )}
      <Link href={ACADEMY_SETUP_HREF} className="block text-xs font-medium underline underline-offset-4">{px("Configurar Academy")}</Link>
    </div>
  );
}
