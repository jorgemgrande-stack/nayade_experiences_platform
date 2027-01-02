/**
 * Bloque «Prueba gratuita» del Studio: formulario de alta y página de verificación del correo.
 *
 * El recorrido (alta, verificación, empresa, plan en prueba de 15 días, acceso inicial y correos) es del plano de control
 * de Big Elephant; aquí solo se muestra y se habla con su API PÚBLICA (`/cp/v1/public/trial`), que no lleva credenciales
 * (shared/trialSignup.ts). La dirección del plano de control sale de la configuración de la plataforma y solo se ofrece a
 * las empresas autorizadas (`public.studioTrialConfig`). Es una API de otro servicio, por eso va con `fetch` y no por tRPC.
 * En el editor y en la vista previa no se envía nada.
 */
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { createTrialSimulator, SIM_ENDPOINT, SIM_SAMPLE, SIM_VERIFY_STATES, simVerifyToken } from "@shared/trialSimulator";
import { trpc } from "@/lib/trpc";
import { useSiteLocale } from "@/hooks/useSiteLocale";
import { useLegalHref } from "@/hooks/useLegalHref";
import { useAnalyticsConsent } from "@/hooks/useMarketingConsent";
import { cn } from "@/lib/utils";
import type { BlockDataMap } from "@shared/pageBlocks";
import {
  TRIAL_COUNTRIES,
  attributionFromUrl,
  buildRegisterBody,
  countFunnelStepRequest,
  defaultCountry,
  mergeAttribution,
  cleanTag,
  parseVerifyParams,
  registerTrialRequest,
  resendVerificationDetailed,
  resendWaitSeconds,
  resolveSectors,
  secondsLeft,
  validateTrialForm,
  verifyTrialRequest,
  type TrialAttribution,
  type TrialFormField,
  type VerifyOutcome,
} from "@shared/trialSignup";

type Data = BlockDataMap["trial_signup"];

/** Sector y país: lo de siempre (en paralelo desde 640 px), apilados o en paralelo en cualquier ancho. */
const PAIR_LAYOUT = { auto: "grid gap-4 sm:grid-cols-2", stack: "grid gap-4", always: "grid grid-cols-2 gap-4" } as const;
const ATTRIBUTION_KEY = "be-trial-attribution";

const TONE: Record<Data["tone"], { input: string; button: string; muted: string; link: string; error: string }> = {
  soft: { input: "bg-background text-foreground border-border", button: "bg-primary text-primary-foreground hover:bg-primary/90", muted: "text-muted-foreground", link: "text-primary", error: "bg-destructive/10 text-destructive" },
  dark: { input: "bg-background text-foreground border-transparent", button: "bg-background text-foreground hover:bg-background/90", muted: "text-background/75", link: "text-background", error: "bg-background text-destructive" },
  brand: { input: "bg-background text-foreground border-transparent", button: "bg-foreground text-background hover:bg-foreground/90", muted: "text-primary-foreground/85", link: "text-primary-foreground", error: "bg-background text-destructive" },
};

const inputClass = "h-11 w-full rounded-lg border px-3 text-base shadow-sm outline-none focus-visible:ring-2 focus-visible:ring-ring";

/** Procedencia de la visita: la de esta página y, con el permiso «Analítica», la del primer contacto de la sesión. */
function readAttribution(consented: boolean): TrialAttribution | null {
  const page = attributionFromUrl(window.location.href, document.referrer, window.location.hostname);
  let stored: TrialAttribution | null = null;
  try {
    if (consented) {
      const raw = window.sessionStorage.getItem(ATTRIBUTION_KEY);
      stored = raw ? (JSON.parse(raw) as TrialAttribution) : null;
      // Una visita con UTM propios (otra campaña) sustituye a la guardada; navegar dentro del sitio no la cambia
      if (page && (!stored || page.source || page.campaign || page.adClick)) window.sessionStorage.setItem(ATTRIBUTION_KEY, JSON.stringify(page));
    }
  } catch {
    stored = null;
  }
  return mergeAttribution(stored, page);
}

/** Etiqueta de procedencia del bloque: solo cuando la visita no trae una fuente propia (UTM). */
function withOrigin(a: TrialAttribution | null, tag: string | undefined): TrialAttribution | null {
  const t = cleanTag(tag, 60);
  if (!t || a?.source) return a;
  return { ...(a ?? {}), source: t };
}

const newKey = (): string => {
  const c = typeof crypto !== "undefined" ? crypto : undefined;
  if (c?.randomUUID) return c.randomUUID();
  return Array.from({ length: 24 }, () => Math.floor(Math.random() * 16).toString(16)).join("");
};

/**
 * A qué plano de control habla este bloque: el real de la empresa (si lo tiene configurado) o, en modo laboratorio, uno simulado en
 * memoria (shared/trialSimulator.ts) que no hace ninguna petición ni crea nada.
 */
function useTrialTransport(skip: boolean) {
  const cfg = trpc.public.studioTrialConfig.useQuery(undefined, { enabled: !skip, staleTime: 5 * 60_000, retry: false });
  const simulate = cfg.data?.simulate === true;
  const sim = useMemo(() => (simulate ? createTrialSimulator() : null), [simulate]);
  // `loading`: aún no se sabe si el alta está abierta (no se pinta el formulario para no mostrar algo que luego desaparece);
  // `failed`: no se pudo comprobar (un fallo de red no equivale a «cerrado»)
  return { loading: !skip && !cfg.isFetched, failed: !skip && cfg.isError, fetched: cfg.isFetched, simulate, endpoint: simulate ? SIM_ENDPOINT : cfg.data?.endpoint ?? null, f: (sim?.fetch ?? fetch) as typeof fetch };
}

/** Vista previa (no el lienzo): dice que no se envía nada y, si el alta no está abierta para la empresa, que así se publicará. */
function PreviewBanner({ closed }: { closed?: boolean }) {
  return (
    <p role="note" data-trial-preview className="mb-4 rounded-xl border border-dashed border-amber-500 bg-amber-50 px-4 py-3 text-sm text-amber-950">
      {closed ? "Vista previa: así se verá publicada (alta no disponible en esta empresa)." : "Vista previa: así se verá publicada. No se envía nada ni se registra ninguna visita."}
    </p>
  );
}

/** Cuenta atrás en segundos hasta una marca de tiempo; 0 = libre. */
function useCountdown(until: number) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (until <= Date.now()) return;
    setNow(Date.now());
    const t = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(t);
  }, [until]);
  return secondsLeft(until, now);
}

const fill = (text: string, seconds: number) => text.replace("{seconds}", String(seconds));

function LabBanner({ children }: { children?: React.ReactNode }) {
  return (
    <div role="note" data-trial-lab className="mb-4 rounded-xl border border-dashed border-amber-500 bg-amber-50 px-4 py-3 text-sm text-amber-950">
      <p className="font-semibold">Modo laboratorio</p>
      <p>Todo es simulado: no se crea ninguna empresa, no se envía ningún correo y no sale ninguna petición.</p>
      {children}
    </div>
  );
}

function Field({ id, label, hint, error, children }: { id: string; label: string; hint?: string; error?: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-sm font-medium">
        {label}
      </label>
      {children}
      {hint && !error && <p id={`${id}-hint`} className="text-sm opacity-80">{hint}</p>}
      {error && (
        <p id={`${id}-err`} role="alert" className="text-sm font-medium text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}

export function TrialSignupForm({ data, preview, editing }: { data: Data; preview?: boolean; editing?: boolean }) {
  const id = useId();
  const tone = TONE[data.tone] ?? TONE.soft;
  const privacyHref = useLegalHref("privacidad");
  const consented = useAnalyticsConsent();
  // La vista previa consulta la misma configuración que la web publicada; el lienzo no, para poder editar el formulario
  const { endpoint, f, simulate, fetched, loading, failed } = useTrialTransport(!!editing);
  const unavailable = !editing && fetched && !failed && !endpoint;
  const showPreview = !!preview && !editing;
  const sectors = useMemo(() => resolveSectors(data.sectors), [data.sectors]);
  const [blockedUntil, setBlockedUntil] = useState(0);
  const wait = useCountdown(blockedUntil);
  const problemRef = useRef<HTMLDivElement>(null);
  const [v, setV] = useState({ fullName: "", email: "", companyName: "", sector: "", country: "ES", dial: "+34", phone: "", consent: false, marketing: false });
  const [trap, setTrap] = useState("");
  const [errors, setErrors] = useState<Partial<Record<TrialFormField, string>>>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [showFallback, setShowFallback] = useState(false);
  const [busy, setBusy] = useState(false);
  const [doneEmail, setDoneEmail] = useState<string | null>(null);
  const dialTouched = useRef(false);
  const keyRef = useRef<{ body: string; key: string } | null>(null);
  const counted = useRef({ visit: false, start: false });

  useEffect(() => {
    if (editing || preview) return;
    setV((s) => ({ ...s, country: defaultCountry(navigator.languages?.length ? navigator.languages : [navigator.language ?? ""]) }));
  }, [editing, preview]);
  useEffect(() => {
    if (dialTouched.current) return;
    const c = TRIAL_COUNTRIES.find((x) => x.code === v.country);
    if (c) setV((s) => (s.dial === c.dial ? s : { ...s, dial: c.dial }));
  }, [v.country]);
  // Embudo anónimo: visita a la página (una vez por montaje, sin datos personales)
  useEffect(() => {
    if (preview || editing || !endpoint || counted.current.visit) return;
    counted.current.visit = true;
    countFunnelStepRequest(endpoint, "visit", withOrigin(readAttribution(consented), data.originTag), f);
  }, [endpoint, consented]);

  const set = <K extends keyof typeof v>(k: K, value: (typeof v)[K]) => setV((s) => ({ ...s, [k]: value }));
  const fid = (n: string) => `${id}-${n}`;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setProblem(null);
    setShowFallback(false);
    if (busy || wait > 0) return;
    if (preview || editing) return setProblem("Vista previa: no se envía nada.");
    const errs = validateTrialForm(v, {}, sectors);
    setErrors(errs);
    const first = (Object.keys(errs) as TrialFormField[])[0];
    if (first) {
      document.getElementById(fid(first))?.focus();
      return;
    }
    if (!endpoint) {
      setShowFallback(true);
      return setProblem(data.closedMessage);
    }
    // Un doble envío del mismo contenido reutiliza la clave de idempotencia: no crea dos pruebas
    const content = JSON.stringify([v.email.trim().toLowerCase(), v.companyName.trim()]);
    if (!keyRef.current || keyRef.current.body !== content) keyRef.current = { body: content, key: newKey() };
    const body = buildRegisterBody({ ...v, termsVersion: data.termsVersion, privacyVersion: data.privacyVersion, attribution: withOrigin(readAttribution(consented), data.originTag), website: trap }, keyRef.current.key);
    setBusy(true);
    try {
      const out = await registerTrialRequest(endpoint, body, f);
      if (out.ok) return setDoneEmail(v.email.trim());
      setShowFallback(true);
      if (out.error === "invalid") setProblem(out.message ? (/[.!?]$/.test(out.message) ? out.message : `${out.message}.`) : data.invalidMessage);
      else if (out.error === "closed") setProblem(data.closedMessage);
      else if (out.error === "rate_limited") {
        const s = out.retryAfterSec ?? 30;
        setBlockedUntil(Date.now() + s * 1000);
        setProblem(data.rateLimitedMessage);
      } else if (out.cause === "network" || out.cause === "timeout") setProblem(data.networkMessage || data.errorMessage);
      else if (out.cause === "unreadable") setProblem(data.unreadableMessage || data.errorMessage);
      else setProblem(data.errorMessage);
      // En móvil el aviso queda fuera de pantalla bajo el botón: se lleva a la vista
      requestAnimationFrame(() => problemRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" }));
    } finally {
      setBusy(false);
    }
  };

  if (doneEmail) {
    return (
      <section role="status" aria-live="polite" tabIndex={-1} className="rounded-2xl bg-background/90 px-6 py-6 text-foreground shadow-sm">
        <h3 className="font-heading text-2xl font-semibold">{data.successTitle}</h3>
        <p className="mt-2 [overflow-wrap:anywhere] text-base">{data.successMessage}</p>
        <p className="mt-2 [overflow-wrap:anywhere] text-sm text-muted-foreground">{doneEmail}</p>
        {simulate && (
          <LabBanner>
            <p className="mt-1">Enlaces de verificación simulados (se abren en la página con el bloque en modo «verificación»):</p>
            <ul className="mt-1 list-disc pl-5 [overflow-wrap:anywhere]">
              {SIM_VERIFY_STATES.map((s) => (
                <li key={s}><code>{`?id=1&token=${simVerifyToken(s)}`}</code></li>
              ))}
            </ul>
          </LabBanner>
        )}
      </section>
    );
  }
  if (loading) {
    return <div aria-busy="true" aria-live="polite" className="min-h-[18rem] w-full animate-pulse rounded-2xl bg-background/60" />;
  }
  if (failed) {
    return (
      <div role="status" className="rounded-2xl bg-background/90 px-6 py-6 text-foreground shadow-sm">
        {showPreview && <PreviewBanner />}
        <p className="text-base">{data.networkMessage || data.errorMessage}</p>
        {data.fallbackUrl && (
          <a href={data.fallbackUrl} className="mt-3 inline-block font-semibold text-primary underline underline-offset-4">
            {data.fallbackLabel || data.fallbackUrl}
          </a>
        )}
      </div>
    );
  }
  if (unavailable) {
    return (
      <div role="status" className="rounded-2xl bg-background/90 px-6 py-6 text-foreground shadow-sm">
        {showPreview && <PreviewBanner closed />}
        <p className="text-base">{data.closedMessage}</p>
        {data.fallbackUrl && (
          <a href={data.fallbackUrl} className="mt-3 inline-block font-semibold text-primary underline underline-offset-4">
            {data.fallbackLabel || data.fallbackUrl}
          </a>
        )}
      </div>
    );
  }
  const err = (k: TrialFormField) => errors[k];
  const bind = (k: TrialFormField, hint?: boolean) => ({ "aria-invalid": err(k) ? true : undefined, "aria-describedby": err(k) ? `${fid(k)}-err` : hint ? `${fid(k)}-hint` : undefined });
  return (
    <form onSubmit={submit} noValidate className="w-full space-y-4 text-left" aria-label={data.buttonLabel} onFocus={() => {
      if (preview || editing || !endpoint || counted.current.start) return;
      counted.current.start = true;
      countFunnelStepRequest(endpoint, "form_start", withOrigin(readAttribution(consented), data.originTag), f);
    }}>
      {showPreview && <PreviewBanner />}
      {simulate && (
        <LabBanner>
          <p className="mt-1">Escenarios según el correo: <code>error@</code>, <code>limite@</code>, <code>cerrado@</code>, <code>invalido@</code>, <code>lento@</code>, <code>caido@</code>, <code>ilegible@</code>; otro correo = alta correcta.</p>
          <button type="button" className="mt-2 rounded-md border border-amber-600 px-3 py-1.5 font-medium" onClick={() => { setErrors({}); setV((s) => ({ ...s, ...SIM_SAMPLE })); }}>Rellenar con datos de prueba</button>
        </LabBanner>
      )}
      <div aria-hidden className="absolute -left-[9999px] h-px w-px overflow-hidden">
        <label>
          Web
          <input tabIndex={-1} autoComplete="off" value={trap} onChange={(e) => setTrap(e.target.value)} name="website" />
        </label>
      </div>
      <Field id={fid("fullName")} label={data.fullNameLabel} error={err("fullName")}>
        <input id={fid("fullName")} className={cn(inputClass, tone.input)} type="text" autoComplete="name" maxLength={120} value={v.fullName} onChange={(e) => set("fullName", e.target.value)} {...bind("fullName")} />
      </Field>
      <Field id={fid("email")} label={data.emailLabel} hint={data.emailHint} error={err("email")}>
        <input id={fid("email")} className={cn(inputClass, tone.input)} type="email" inputMode="email" autoComplete="email" maxLength={254} value={v.email} onChange={(e) => set("email", e.target.value)} {...bind("email", !!data.emailHint)} />
      </Field>
      <Field id={fid("companyName")} label={data.companyLabel} error={err("companyName")}>
        <input id={fid("companyName")} className={cn(inputClass, tone.input)} type="text" autoComplete="organization" maxLength={160} value={v.companyName} onChange={(e) => set("companyName", e.target.value)} {...bind("companyName")} />
      </Field>
      <div className={PAIR_LAYOUT[data.pairLayout ?? "auto"]}>
        <Field id={fid("sector")} label={data.sectorLabel} error={err("sector")}>
          <select id={fid("sector")} className={cn(inputClass, tone.input)} value={v.sector} onChange={(e) => set("sector", e.target.value)} {...bind("sector")}>
            <option value="">{data.sectorPlaceholder}</option>
            {sectors.map((s) => (
              <option key={s.key} value={s.key}>
                {s.label}
              </option>
            ))}
          </select>
        </Field>
        <Field id={fid("country")} label={data.countryLabel} error={err("country")}>
          <select id={fid("country")} className={cn(inputClass, tone.input)} autoComplete="country" value={v.country} onChange={(e) => set("country", e.target.value)} {...bind("country")}>
            {TRIAL_COUNTRIES.map((c) => (
              <option key={c.code} value={c.code}>
                {c.name}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <Field id={fid("phone")} label={data.phoneLabel} error={err("phone")}>
        <div className="flex gap-2">
          <select aria-label="Prefijo internacional" className={cn(inputClass, tone.input, "w-28 shrink-0")} value={v.dial} onChange={(e) => { dialTouched.current = true; set("dial", e.target.value); }}>
            {TRIAL_COUNTRIES.map((c) => (
              <option key={c.code} value={c.dial}>
                {c.code} {c.dial}
              </option>
            ))}
          </select>
          <input id={fid("phone")} className={cn(inputClass, tone.input, "min-w-0 flex-1")} type="tel" inputMode="tel" autoComplete="tel-national" maxLength={24} value={v.phone} onChange={(e) => set("phone", e.target.value)} {...bind("phone")} />
        </div>
      </Field>
      <div>
        <div className="flex items-start gap-3">
          <input id={fid("consent")} type="checkbox" checked={v.consent} onChange={(e) => set("consent", e.target.checked)} required className="mt-1 h-4 w-4 shrink-0 rounded border-border accent-[hsl(var(--primary))]" {...bind("consent")} />
          <label htmlFor={fid("consent")} className={cn("text-sm leading-relaxed", tone.muted)}>
            {data.consentText}{" "}
            <a href={privacyHref} className={cn("font-medium underline underline-offset-4", tone.link)} target="_blank" rel="noopener noreferrer">
              {data.privacyLabel || "Privacidad"}
            </a>
            {data.termsUrl && (
              <>
                {" · "}
                <a href={data.termsUrl} className={cn("font-medium underline underline-offset-4", tone.link)} target="_blank" rel="noopener noreferrer">
                  {data.termsLabel || "Condiciones"}
                </a>
              </>
            )}
          </label>
        </div>
        {err("consent") && (
          <p id={`${fid("consent")}-err`} role="alert" className="mt-1 text-sm font-medium text-destructive">
            {err("consent")}
          </p>
        )}
      </div>
      {data.marketingText.trim() && (
        <div className="flex items-start gap-3">
          <input id={fid("marketing")} type="checkbox" checked={v.marketing} onChange={(e) => set("marketing", e.target.checked)} className="mt-1 h-4 w-4 shrink-0 rounded border-border accent-[hsl(var(--primary))]" />
          <label htmlFor={fid("marketing")} className={cn("text-sm leading-relaxed", tone.muted)}>
            {data.marketingText}
          </label>
        </div>
      )}
      <button type="submit" disabled={busy || wait > 0} aria-busy={busy} className={cn("h-12 w-full rounded-full px-7 text-base font-semibold shadow-sm transition disabled:opacity-60 sm:w-auto", tone.button)}>
        {wait > 0 ? `${data.buttonLabel} (${wait} s)` : data.buttonLabel}
      </button>
      {problem && (
        <div ref={problemRef} role="alert" className={cn("scroll-mb-24 rounded-xl px-4 py-3 text-sm", tone.error)}>
          <p>{problem}</p>
          {wait > 0 && <p className="mt-1 font-medium">{fill(data.waitText || "Podrás reintentarlo en {seconds} s.", wait)}</p>}
          {showFallback && data.fallbackUrl && (
            <a href={data.fallbackUrl} className="mt-1 inline-block font-semibold underline underline-offset-4">
              {data.fallbackLabel || data.fallbackUrl}
            </a>
          )}
        </div>
      )}
    </form>
  );
}

type VerifyView = "checking" | VerifyOutcome["kind"];

/** Página a la que llega el enlace del correo: verifica la dirección y, si el entorno ya está creado, da su acceso. */
export function TrialVerify({ data, preview, editing }: { data: Data; preview?: boolean; editing?: boolean }) {
  const id = useId();
  const tone = TONE[data.tone] ?? TONE.soft;
  const { endpoint, f, simulate, fetched, failed } = useTrialTransport(!!editing);
  const { locale } = useSiteLocale();
  const [params, setParams] = useState(() => (typeof window === "undefined" ? null : parseVerifyParams(window.location.search)));
  const [resendUntil, setResendUntil] = useState(0);
  const resendWait = useCountdown(resendUntil);
  const [view, setView] = useState<VerifyView>(preview || editing ? "ready" : "checking");
  const [out, setOut] = useState<VerifyOutcome | null>(preview || editing ? { kind: "ready", url: "https://tu-empresa.example", domain: "tu-empresa.example", endsAt: Date.now() + 15 * 86_400_000 } : null);
  const [email, setEmail] = useState("");
  const [resend, setResend] = useState<"idle" | "busy" | "done" | "limited" | "error" | "network">("idle");
  const started = useRef(false);

  const run = async (p = params) => {
    if (!endpoint || !p) return;
    setView("checking");
    const o = await verifyTrialRequest(endpoint, p.id, p.token, f);
    setOut(o);
    setView(o.kind);
  };
  useEffect(() => {
    if (preview || editing) return;
    // El token no se queda en la barra de direcciones ni en el historial
    if (window.location.search) window.history.replaceState(null, "", window.location.pathname);
    if (!params) return setView("invalid");
    if (!fetched || started.current) return;
    started.current = true;
    if (!endpoint) return setView("closed");
    void run();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fetched, endpoint]);

  // Vista previa: se enseña la muestra «listo», salvo que la empresa no tenga el alta abierta (entonces, el cierre real)
  const shownView: VerifyView = preview && !editing && fetched && !failed && !endpoint ? "closed" : view;
  const ends = out?.kind === "ready" && out.endsAt ? new Intl.DateTimeFormat(locale || "es", { day: "numeric", month: "long", year: "numeric" }).format(new Date(out.endsAt)) : "";
  const box = "rounded-2xl bg-background/90 px-6 py-6 text-foreground shadow-sm";
  const btn = cn("h-11 rounded-full px-6 text-base font-semibold shadow-sm transition disabled:opacity-60", tone.button);
  return (
    <div aria-live="polite" className="w-full text-left">
      {preview && !editing && <PreviewBanner closed={shownView === "closed"} />}
      {simulate && (
        <LabBanner>
          <p className="mt-1">Elige el estado que quieres ver al abrir el enlace del correo:</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {SIM_VERIFY_STATES.map((s) => (
              <button key={s} type="button" className="rounded-md border border-amber-600 px-3 py-1.5 font-medium" onClick={() => { const p = { id: 1, token: simVerifyToken(s) }; setParams(p); started.current = true; setResend("idle"); void run(p); }}>{s}</button>
            ))}
          </div>
        </LabBanner>
      )}
      {shownView === "checking" && <p role="status" className="text-base">{data.checkingText}</p>}
      {shownView === "ready" && out?.kind === "ready" && (
        <section className={box} tabIndex={-1}>
          <h3 className="font-heading text-2xl font-semibold">{data.readyTitle}</h3>
          <p className="mt-2 text-base">{data.readyText}</p>
          {out.url && (
            <p className="mt-3 text-base">
              {data.readyLinkLabel}{" "}
              <a href={out.url} className="font-semibold text-primary underline underline-offset-4 [overflow-wrap:anywhere]" onClick={(e) => (preview || editing) && e.preventDefault()}>
                {out.domain}
              </a>
            </p>
          )}
          {ends && <p className="mt-2 text-sm text-muted-foreground">{data.readyEndsText.replace("{date}", ends)}</p>}
        </section>
      )}
      {shownView === "pending" && (
        <section className={box} tabIndex={-1}>
          <h3 className="font-heading text-2xl font-semibold">{data.pendingTitle}</h3>
          <p className="mt-2 text-base">{data.pendingText}</p>
        </section>
      )}
      {shownView === "invalid" && (
        <section className={box} tabIndex={-1}>
          <h3 className="font-heading text-2xl font-semibold">{data.invalidLinkTitle}</h3>
          <p className="mt-2 text-base">{data.invalidLinkText}</p>
          {endpoint && (
            <form
              className="mt-4 flex flex-col gap-2 sm:flex-row"
              onSubmit={async (e) => {
                e.preventDefault();
                if (resend === "busy" || !endpoint || resendWait > 0) return;
                setResend("busy");
                const r = await resendVerificationDetailed(endpoint, email.trim(), f);
                setResend(r.result === "accepted" ? "done" : r.result === "rate_limited" ? "limited" : r.cause === "network" || r.cause === "timeout" ? "network" : "error");
                // Cuenta atrás: la espera que pide el servidor o, si acepta, la configurada en el bloque
                setResendUntil(Date.now() + (r.result === "rate_limited" ? r.retryAfterSec ?? 30 : r.result === "accepted" ? resendWaitSeconds(data.resendWaitSeconds) : 5) * 1000);
              }}
            >
              <label htmlFor={`${id}-email`} className="sr-only">
                {data.emailLabel}
              </label>
              <input id={`${id}-email`} type="email" required autoComplete="email" maxLength={254} placeholder={data.emailLabel} value={email} onChange={(e) => setEmail(e.target.value)} className={cn(inputClass, tone.input, "sm:flex-1")} />
              <button type="submit" disabled={resend === "busy" || !email.trim() || resendWait > 0} className={btn}>
                {resendWait > 0 ? `${data.resendLabel} (${resendWait} s)` : data.resendLabel}
              </button>
            </form>
          )}
          {resend === "done" && <p role="status" className="mt-3 text-sm">{data.resendDone}</p>}
          {resend === "limited" && <p role="alert" className="mt-3 text-sm text-destructive">{data.rateLimitedMessage}{resendWait > 0 ? ` ${fill(data.waitText || "Podrás reintentarlo en {seconds} s.", resendWait)}` : ""}</p>}
          {resend === "done" && resendWait > 0 && <p className="mt-1 text-sm text-muted-foreground">{fill(data.waitText || "Podrás reintentarlo en {seconds} s.", resendWait)}</p>}
          {resend === "network" && <p role="alert" className="mt-3 text-sm text-destructive">{data.networkMessage || data.errorMessage}</p>}
          {resend === "error" && <p role="alert" className="mt-3 text-sm text-destructive">{data.errorMessage}</p>}
        </section>
      )}
      {(shownView === "closed" || shownView === "rate_limited" || shownView === "error") && (
        <section className={box} tabIndex={-1} role="alert">
          <p className="text-base">{shownView === "closed" ? data.closedMessage : shownView === "rate_limited" ? data.rateLimitedMessage : (out?.kind === "error" && (out.cause === "network" || out.cause === "timeout") ? data.networkMessage || data.errorMessage : data.errorMessage)}</p>
          {shownView !== "closed" && (
            <button type="button" className={cn(btn, "mt-3")} onClick={() => void run()}>
              {data.buttonLabel}
            </button>
          )}
          {data.fallbackUrl && (
            <a href={data.fallbackUrl} className="mt-3 block font-semibold text-primary underline underline-offset-4">
              {data.fallbackLabel || data.fallbackUrl}
            </a>
          )}
        </section>
      )}
    </div>
  );
}
