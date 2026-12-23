/**
 * Módulo de pago del bloque «Aportación voluntaria»: importes sugeridos (ninguno elegido de entrada), otro importe libre,
 * nombre, correo y mensaje opcional. El importe se valida DE NUEVO en el servidor; el pago lo abre Stripe (alojado) y solo se
 * da por recibido con su confirmación firmada. No es una reserva. En el editor y en la vista previa no se envía nada.
 */
import { useId, useMemo, useState } from "react";
import { trpc } from "@/lib/trpc";
import { useSiteLocale } from "@/hooks/useSiteLocale";
import { cn } from "@/lib/utils";
import type { BlockDataMap } from "@shared/pageBlocks";
import { CONTRIBUTION_MAX_CENTS, CONTRIBUTION_MIN_CENTS, formatAmount, parseAmountToCents, parseSuggestedAmounts } from "@shared/contributionAmounts";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const MIN_CENTS = CONTRIBUTION_MIN_CENTS;
const MAX_CENTS = CONTRIBUTION_MAX_CENTS;

export function ContributionForm({ data, preview }: { data: BlockDataMap["contribution"]; preview?: boolean }) {
  const id = useId();
  const { locale } = useSiteLocale();
  const lang: "de" | "es" = locale === "de" ? "de" : "es";
  const avail = trpc.public.contributionAvailable.useQuery(undefined, { staleTime: 60_000, retry: false, refetchOnWindowFocus: false });
  const start = trpc.public.contributionStart.useMutation();
  const suggested = useMemo(() => parseSuggestedAmounts(data.amounts), [data.amounts]);
  const [picked, setPicked] = useState<number | null>(null);
  const [other, setOther] = useState("");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState<string | null>(null);
  const cancelled = typeof window !== "undefined" && new URLSearchParams(window.location.search).get("cancelado") === "1";

  const otherCents = other.trim() ? parseAmountToCents(other) : null;
  const cents = other.trim() ? otherCents : picked;
  const validAmount = cents != null && cents >= MIN_CENTS && cents <= MAX_CENTS;
  const unavailable = !preview && avail.data?.available === false;
  const busy = start.isPending;
  const payText = validAmount ? data.payLabel.replace("{amount}", formatAmount(cents!, lang)) : data.payLabelEmpty;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (preview || busy) return;
    setError(null);
    if (!validAmount) return setError(data.invalidAmountMessage);
    if (!name.trim() || !EMAIL_RE.test(email.trim())) return setError(data.invalidDataMessage);
    try {
      const r = await start.mutateAsync({ amountCents: cents!, name: name.trim(), email: email.trim(), message: message.trim() || null, locale: lang });
      window.location.href = r.url;
    } catch {
      setError(data.errorMessage);
    }
  }

  const field = "w-full rounded-xl border border-border bg-background px-4 py-3 text-base text-foreground placeholder:font-normal placeholder:text-muted-foreground/80 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary";
  return (
    <form onSubmit={submit} noValidate className="space-y-5" aria-busy={busy}>
      {cancelled && <p role="status" className="rounded-xl bg-background px-4 py-3 text-sm text-foreground/85">{data.cancelledMessage}</p>}
      <div role="group" aria-label={data.formTitle} className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {suggested.map((c) => (
          <button
            key={c}
            type="button"
            aria-pressed={!other.trim() && picked === c}
            onClick={() => { setPicked(c); setOther(""); setError(null); }}
            className={cn("min-h-12 rounded-xl border px-3 py-3 text-lg font-semibold transition focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary", !other.trim() && picked === c ? "border-primary bg-primary text-primary-foreground" : "border-border bg-background text-foreground hover:border-primary")}
          >
            {formatAmount(c, lang)}
          </button>
        ))}
      </div>
      <div>
        <label htmlFor={`${id}-other`} className="mb-1.5 block text-sm font-medium text-foreground">{data.otherLabel}</label>
        <div className="relative">
          <input id={`${id}-other`} inputMode="decimal" autoComplete="off" value={other} placeholder={data.otherPlaceholder} onChange={(e) => { setOther(e.target.value); if (e.target.value.trim()) setPicked(null); setError(null); }} className={cn(field, "pr-10 text-lg font-semibold")} aria-invalid={!!other.trim() && !validAmount} />
          <span aria-hidden="true" className="pointer-events-none absolute right-4 top-1/2 -translate-y-1/2 text-muted-foreground">€</span>
        </div>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor={`${id}-name`} className="mb-1.5 block text-sm font-medium text-foreground">{data.nameLabel}</label>
          <input id={`${id}-name`} autoComplete="name" value={name} maxLength={160} onChange={(e) => setName(e.target.value)} className={field} />
        </div>
        <div>
          <label htmlFor={`${id}-email`} className="mb-1.5 block text-sm font-medium text-foreground">{data.emailLabel}</label>
          <input id={`${id}-email`} type="email" autoComplete="email" value={email} maxLength={255} onChange={(e) => setEmail(e.target.value)} className={field} />
        </div>
      </div>
      <div>
        <label htmlFor={`${id}-msg`} className="mb-1.5 block text-sm font-medium text-foreground">{data.messageLabel}</label>
        <textarea id={`${id}-msg`} rows={3} maxLength={1000} value={message} placeholder={data.messagePlaceholder} onChange={(e) => setMessage(e.target.value)} className={cn(field, "resize-y")} />
      </div>
      {error && <p role="alert" className="text-sm font-medium text-destructive">{error}</p>}
      {unavailable && <p role="status" className="text-sm text-foreground/85">{data.unavailableMessage}</p>}
      <button type="submit" disabled={busy || unavailable} className="inline-flex min-h-12 w-full items-center justify-center rounded-full bg-primary px-6 py-3 text-base font-semibold text-primary-foreground shadow-sm transition hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
        {busy ? "…" : payText}
      </button>
      <p className="text-center text-sm text-muted-foreground">{data.note}</p>
    </form>
  );
}
