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
import { CONTRIBUTION_MAX_CENTS, CONTRIBUTION_MIN_CENTS, formatAmount, monthlyText, parseAmountToCents, parseSuggestedAmounts } from "@shared/contributionAmounts";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const MIN_CENTS = CONTRIBUTION_MIN_CENTS;
const MAX_CENTS = CONTRIBUTION_MAX_CENTS;

// Modalidad e importe elegidos: fondo dorado de la marca (el acento oscurecido, para cumplir el contraste AA con texto blanco); sin elegir, fondo claro y borde dorado
const GOLD_ON = "border-[color-mix(in_srgb,var(--accent)_72%,#000)] bg-[color-mix(in_srgb,var(--accent)_72%,#000)] text-white";
const GOLD_OFF = "border-accent bg-background text-foreground hover:bg-accent/10";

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
  // Modalidad: «una vez» de entrada. La mensual solo existe si el bloque la activa Y la empresa la tiene encendida en el servidor
  const [mode, setMode] = useState<"once" | "monthly">("once");
  const [consent, setConsent] = useState(false);
  const cancelled = typeof window !== "undefined" && new URLSearchParams(window.location.search).get("cancelado") === "1";

  const otherCents = other.trim() ? parseAmountToCents(other) : null;
  const cents = other.trim() ? otherCents : picked;
  const validAmount = cents != null && cents >= MIN_CENTS && cents <= MAX_CENTS;
  const unavailable = !preview && avail.data?.available === false;
  const busy = start.isPending;
  const monthlyOffered = data.monthlyEnabled === "on" && (!!preview || avail.data?.monthlyAvailable === true);
  const monthly = monthlyOffered && mode === "monthly";
  const amountText = validAmount ? formatAmount(cents!, lang) : "";
  // Con la elección ofrecida, el botón dice también la modalidad («Aportar 50 €» / «Aportar 50 € al mes»; en alemán «Einmalig …» / «Monatlich …»)
  const onceText = monthlyOffered && lang === "de" ? monthlyText(data, lang, "payLabelOnce", amountText) : data.payLabel.replace("{amount}", amountText);
  const payText = validAmount ? (monthly ? monthlyText(data, lang, "payLabel", amountText) : onceText) : data.payLabelEmpty;
  const noteText = monthly ? monthlyText(data, lang, "note") : data.note;
  // Cinco importes (o menos) en una sola fila en pantallas anchas; en móvil, tres por fila para que queden equilibrados
  const cols = Math.min(Math.max(suggested.length, 1), 5);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (preview || busy) return;
    setError(null);
    if (!validAmount) return setError(data.invalidAmountMessage);
    if (!name.trim() || !EMAIL_RE.test(email.trim())) return setError(data.invalidDataMessage);
    if (monthly && !consent) return setError(monthlyText(data, lang, "consentMessage"));
    try {
      const r = await start.mutateAsync({ amountCents: cents!, name: name.trim(), email: email.trim(), message: message.trim() || null, locale: lang, ...(monthly ? { recurring: true, recurringConsent: true } : {}) });
      window.location.href = r.url;
    } catch {
      setError(data.errorMessage);
    }
  }

  const field = "w-full rounded-xl border border-border bg-background px-4 py-3 text-base text-foreground placeholder:font-normal placeholder:text-muted-foreground/80 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary";
  return (
    <form onSubmit={submit} noValidate className="space-y-5" aria-busy={busy}>
      {cancelled && <p role="status" className="rounded-xl bg-background px-4 py-3 text-sm text-foreground/85">{data.cancelledMessage}</p>}
      {monthlyOffered && (
        <fieldset>
          <legend className="sr-only">{monthlyText(data, lang, "choiceLabel")}</legend>
          <div className="grid grid-cols-2">
            {(["once", "monthly"] as const).map((m) => (
              <button key={m} type="button" aria-pressed={mode === m} onClick={() => { setMode(m); setError(null); }} className={cn("min-h-12 border px-3 py-3 text-base font-semibold transition focus-visible:z-10 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary", m === "once" ? "rounded-l-xl" : "-ml-px rounded-r-xl", mode === m ? GOLD_ON : GOLD_OFF)}>
                {monthlyText(data, lang, m === "once" ? "onceLabel" : "monthlyLabel")}
              </button>
            ))}
          </div>
        </fieldset>
      )}
      <div role="group" aria-label={data.formTitle} className="grid grid-cols-3 gap-3 sm:[grid-template-columns:repeat(var(--cols),minmax(0,1fr))]" style={{ "--cols": cols } as React.CSSProperties}>
        {suggested.map((c) => (
          <button
            key={c}
            type="button"
            aria-pressed={!other.trim() && picked === c}
            onClick={() => { setPicked(c); setOther(""); setError(null); }}
            className={cn("min-h-12 rounded-xl border px-3 py-3 text-lg font-semibold transition focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary", !other.trim() && picked === c ? GOLD_ON : GOLD_OFF)}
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
      {monthly && (
        <div className="space-y-3 rounded-xl border border-border bg-background px-4 py-3">
          <p className="text-sm text-foreground/85">{monthlyText(data, lang, "info", amountText || (lang === "de" ? "den gewählten Betrag" : "el importe elegido"))}</p>
          <label className="flex items-start gap-3 text-sm text-foreground">
            <input type="checkbox" checked={consent} onChange={(e) => { setConsent(e.target.checked); setError(null); }} className="mt-0.5 h-5 w-5 shrink-0 accent-primary" />
            <span>{monthlyText(data, lang, "consentLabel", amountText || (lang === "de" ? "den gewählten Betrag" : "el importe elegido"))}</span>
          </label>
        </div>
      )}
      {error && <p role="alert" className="text-sm font-medium text-destructive">{error}</p>}
      {unavailable && <p role="status" className="text-sm text-foreground/85">{data.unavailableMessage}</p>}
      <button type="submit" disabled={busy || unavailable} className="inline-flex min-h-12 w-full items-center justify-center rounded-full bg-primary px-6 py-3 text-base font-semibold text-primary-foreground shadow-sm transition hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
        {busy ? "…" : payText}
      </button>
      <p className="text-center text-sm text-muted-foreground">{noteText}</p>
    </form>
  );
}
