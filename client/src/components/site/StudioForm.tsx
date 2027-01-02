/**
 * Formulario a medida de la web de la empresa (Elephant Studio). Pinta los campos que ha configurado la empresa,
 * valida antes de enviar (el servidor vuelve a validar contra el formulario publicado) y envía por
 * `public.submitLead` con `studioForm`: cada envío entra en el CRM como oportunidad. Antispam: campo trampa
 * invisible y tiempo mínimo de relleno. En el editor y en la vista previa no se envía nada.
 */
import { useEffect, useId, useRef, useState } from "react";
import { pageSlugFromPathname } from "@shared/studio/pagePaths";
import { useLocation } from "wouter";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { useSiteLocale } from "@/hooks/useSiteLocale";
import { useLegalHref } from "@/hooks/useLegalHref";
import { autoText, formPrefill, hashQuery, searchQuery, takesAutoText } from "@shared/studio/formPrefill";
import { formAfterLinks, formErrorKind, formErrorText, newIdempotencyKey } from "@shared/studio/formResult";
import { SmartLink } from "@/components/site/SmartLink";
import { siteUiText } from "@shared/siteUiText";
import { fileAcceptAttr, fileFormatNames, fileMaxBytes, formatOfName, FORM_FILES_TOTAL_BYTES } from "@shared/formFiles";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { cn } from "@/lib/utils";
import { DEFAULT_FORM_CONSENT_TEXT, DEFAULT_FORM_ERROR_MESSAGE, DEFAULT_FORM_MARKETING_TEXT, formFieldVisibility, type BlockDataMap, type FormFieldItem } from "@shared/pageBlocks";
import { useMarketingConsent } from "@/hooks/useMarketingConsent";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const options = (f: FormFieldItem) => Array.from(new Set(f.options.split(/\r?\n/).map((o) => o.trim()).filter(Boolean)));
const INPUT_TYPE: Partial<Record<FormFieldItem["kind"], string>> = { email: "email", phone: "tel", number: "number", date: "date", time: "time" };
const AUTOCOMPLETE: Record<string, string> = { name: "name", first_name: "given-name", last_name: "family-name", company: "organization", email: "email", phone: "tel" };
const UTM_KEYS = ["source", "medium", "campaign", "term", "content"] as const;

/** UTM de la dirección actual (si las hay); el servidor las vuelve a sanear. */
function currentUtm(): Partial<Record<(typeof UTM_KEYS)[number], string>> {
  const out: Partial<Record<(typeof UTM_KEYS)[number], string>> = {};
  try {
    const q = new URLSearchParams(window.location.search);
    for (const k of UTM_KEYS) {
      const v = q.get(`utm_${k}`);
      if (v) out[k] = v.slice(0, 100);
    }
  } catch {
    /* sin UTM */
  }
  return out;
}

declare global {
  interface Window {
    turnstile?: { render: (el: HTMLElement, o: Record<string, unknown>) => string; remove: (id: string) => void; reset: (id?: string) => void };
  }
}
const TURNSTILE_SRC = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

/**
 * Widget de Turnstile (solo si la empresa lo activó en este formulario Y tiene sus claves). Es un script de un tercero:
 * no se carga hasta que la persona acepta las cookies de terceros en el aviso de cookies.
 */
function TurnstileWidget({ siteKey, onToken, onFailed, theme }: { siteKey: string; onToken: (t: string) => void; onFailed?: (failed: boolean) => void; theme?: "auto" | "light" | "dark" }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let widget: string | undefined;
    let cancelled = false;
    const mount = () => {
      if (cancelled || !box.current || !window.turnstile) return;
      widget = window.turnstile.render(box.current, { sitekey: siteKey, theme: theme ?? "auto", callback: (t: string) => { onFailed?.(false); onToken(t); }, "expired-callback": () => onToken(""), "error-callback": () => { onToken(""); onFailed?.(true); } });
    };
    if (window.turnstile) mount();
    else {
      let s = document.querySelector<HTMLScriptElement>("script[data-studio-turnstile]");
      if (!s) {
        s = document.createElement("script");
        s.src = TURNSTILE_SRC;
        s.async = true;
        s.dataset.studioTurnstile = "1";
        document.head.appendChild(s);
      }
      s.addEventListener("load", mount);
      s.addEventListener("error", () => onFailed?.(true));
    }
    return () => {
      cancelled = true;
      if (widget && window.turnstile) window.turnstile.remove(widget);
    };
  }, [siteKey, onToken, onFailed, theme]);
  return <div ref={box} />;
}

/** Dirección de la página en la que está el formulario («/» es la portada). */
function currentSlug(): string {
  return pageSlugFromPathname(window.location.pathname);
}

type Values = Record<string, string | string[] | boolean>;

/** Contenido del archivo en base64 (sin el prefijo «data:…»). */
const toBase64 = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(",")[1] ?? "");
    r.onerror = () => reject(r.error);
    r.readAsDataURL(file);
  });

/** Datos que el formulario recoge y un envío propio (p. ej. la solicitud del cotizador) necesita además de las respuestas. */
export interface RemoteSubmitContext { elapsedMs: number; website: string; captchaToken: string; marketing: boolean }
export type RemoteSubmit = (values: Record<string, string | string[] | boolean>, consent: boolean, ctx: RemoteSubmitContext) => Promise<{ ok: true; message?: string; redirectUrl?: string } | { ok: false; errors?: Record<string, string> }>;

export function StudioFormFields({ blockId, form, preview, pageTitle, editing, simulate, remote }: {
  /** Envío propio (cotizador): sustituye a `public.submitLead`; la validación, el consentimiento, el campo trampa y el antirrobots son los mismos. Lanza un error con el texto para la persona si falla. */
  remote?: RemoteSubmit; blockId: string; form: BlockDataMap["form"]; preview?: boolean; pageTitle?: string; editing?: boolean; /** «Probar formulario» (ST-18): en lugar de enviar, pide al servidor una simulación sin efectos */ simulate?: (values: Record<string, string | string[] | boolean>, consent: boolean) => Promise<{ ok: boolean; errors?: Record<string, string> }> }) {
  const id = useId();
  // Textos fijos en el idioma de la página y la política de privacidad real de la empresa en ese idioma
  const ui = siteUiText(useSiteLocale().locale);
  const privacyHref = useLegalHref("privacidad");
  const [, navigate] = useLocation();
  const shownAt = useRef(Date.now());
  const [values, setValues] = useState<Values>({});
  const [files, setFiles] = useState<Record<string, File | undefined>>({});
  const [consent, setConsent] = useState(false);
  const [marketing, setMarketing] = useState(false);
  const [trap, setTrap] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [sent, setSent] = useState<{ message: string; reference: string; duplicate: boolean } | null>(null);
  // CAP-07: una clave por formulario abierto; reintentar el mismo envío no crea otra solicitud
  const idemKey = useRef(newIdempotencyKey());
  const [submitError, setSubmitError] = useState("");
  const [captchaFailed, setCaptchaFailed] = useState(false);
  const submit = trpc.public.submitLead.useMutation();
  const thirdParty = useMarketingConsent();
  const useCaptcha = form.captcha === "on" && !preview && !editing;
  const captchaKey = trpc.public.studioFormCaptcha.useQuery(undefined, { enabled: useCaptcha, staleTime: 5 * 60_000 });
  const siteKey = useCaptcha ? captchaKey.data?.siteKey ?? null : null;
  const [captchaToken, setCaptchaToken] = useState("");
  // Enlaces con la elección hecha («#solicitud?experiencia=Viaje del Alma»): el formulario llega ya rellenado, también en la vista
  // previa (allí no se envía nada). En el lienzo del editor no, para no confundir lo escrito con lo que trae la dirección.
  useEffect(() => {
    if (editing) return;
    const apply = (query: string) => {
      const p = formPrefill(form.fields, query);
      if (Object.keys(p).length) setValues((s) => ({ ...s, ...p }));
    };
    // Elección en la dirección («/contratacion?plan=essential&periodo=anual», p. ej. del cotizador): misma regla; el ancla manda
    apply(searchQuery(window.location.search));
    apply(hashQuery(window.location.hash));
    const onEvent = (e: Event) => apply(String((e as CustomEvent).detail ?? ""));
    const onHash = () => apply(hashQuery(window.location.hash));
    window.addEventListener("studio:prefill", onEvent);
    window.addEventListener("hashchange", onHash);
    return () => {
      window.removeEventListener("studio:prefill", onEvent);
      window.removeEventListener("hashchange", onHash);
    };
  }, [form.fields, editing]);
  /** Último texto puesto por la dirección en cada campo: se puede cambiar por otro mientras nadie lo haya tocado */
  const autoFilled = useRef<Record<string, string>>({});
  // Texto inicial elegido por la dirección: solo en campos que nadie ha tocado (también en la vista previa, donde no se envía nada)
  useEffect(() => {
    if (editing) return;
    const apply = (query: string) => {
      const p: Record<string, string> = {};
      form.fields.forEach((f, i) => {
        const t = takesAutoText(f.kind) ? autoText(f.autoText, query) : "";
        // Un texto corto admite 300 caracteres: lo que se ve es lo que se envía
        if (t) p[`f${i}`] = f.kind === "text" ? t.slice(0, 300) : t;
      });
      if (!Object.keys(p).length) return;
      const before = autoFilled.current;
      autoFilled.current = { ...before, ...p };
      setValues((s) => {
        const next = { ...s };
        for (const [k, v] of Object.entries(p)) if (s[k] === undefined || s[k] === before[k]) next[k] = v;
        return next;
      });
    };
    apply(searchQuery(window.location.search));
    apply(hashQuery(window.location.hash));
    const onEvent = (e: Event) => apply(String((e as CustomEvent).detail ?? ""));
    const onHash = () => apply(hashQuery(window.location.hash));
    window.addEventListener("studio:prefill", onEvent);
    window.addEventListener("hashchange", onHash);
    return () => {
      window.removeEventListener("studio:prefill", onEvent);
      window.removeEventListener("hashchange", onHash);
    };
  }, [form.fields, editing]);
  const set = (k: string, v: string | string[] | boolean) => {
    setValues((s) => ({ ...s, [k]: v }));
    setErrors((e) => (e[k] ? { ...e, [k]: "" } : e));
  };

  // Campos con condición: solo los que tocan según las respuestas (en el editor se ven todos, marcados)
  const visible = formFieldVisibility(form.fields, values);

  const check = (): Record<string, string> => {
    const out: Record<string, string> = {};
    // Texto de error propio del formulario; vacío, el de serie del idioma de la página
    const msg = (own: string | undefined, std: string) => own?.trim() || std;
    form.fields.forEach((f, i) => {
      if (!visible[i]) return;
      const k = `f${i}`;
      const v = values[k];
      if (f.kind === "hidden") return;
      if (f.kind === "file") {
        const file = files[k];
        const mb = String(fileMaxBytes(f.maxMb) / (1024 * 1024));
        if (!file) {
          if (f.required === "on") out[k] = msg(form.fileRequiredError, ui.fileRequired);
        } else if (!formatOfName(file.name, f.accept)) out[k] = msg(form.fileTypeError, ui.fileType).replace("{formats}", fileFormatNames(f.accept));
        else if (file.size > fileMaxBytes(f.maxMb)) out[k] = msg(form.fileSizeError, ui.fileTooBig).replace("{mb}", mb);
        return;
      }
      const empty = v === undefined || v === "" || v === false || (Array.isArray(v) && !v.length);
      if (f.required === "on" && empty) out[k] = f.kind === "checkbox" ? msg(form.checkboxError, ui.checkboxRequired) : msg(form.requiredError, ui.required);
      else if (f.kind === "email" && typeof v === "string" && v && !EMAIL_RE.test(v.trim())) out[k] = msg(form.emailError, ui.invalidEmail);
    });
    const chosen = form.fields.flatMap((f, i) => (f.kind === "file" && visible[i] && files[`f${i}`] ? [files[`f${i}`]!] : []));
    if (chosen.reduce((n, x) => n + x.size, 0) > FORM_FILES_TOTAL_BYTES) out.files = ui.filesTooBig;
    if (siteKey && !captchaToken) out.captcha = thirdParty ? ui.captchaThirdParty : ui.captchaCookies;
    if (form.consent === "on" && !consent) out.consent = msg(form.consentError, ui.consentRequired);
    return out;
  };

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const found = check();
    setErrors(found);
    setSubmitError("");
    if (Object.values(found).some(Boolean)) {
      document.getElementById(`${id}-${Object.keys(found).find((k) => found[k])}`)?.focus();
      return;
    }
    if (simulate) {
      const r = await simulate(Object.fromEntries(Object.entries(values).filter(([k]) => visible[Number(k.slice(1))] !== false)), consent);
      if (!r.ok) setErrors(r.errors ?? {});
      return;
    }
    if (preview) {
      toast.info(ui.previewNotSent);
      return;
    }
    if (remote) {
      try {
        const r = await remote(Object.fromEntries(Object.entries(values).filter(([k]) => visible[Number(k.slice(1))] !== false)), consent, { elapsedMs: Date.now() - shownAt.current, website: trap, captchaToken, marketing });
        if (!r.ok) { setErrors(r.errors ?? {}); return; }
        if (r.redirectUrl) navigate(r.redirectUrl);
        else setSent({ message: r.message || form.successMessage || ui.sent, reference: "", duplicate: false });
      } catch (err) {
        toast.error((err as Error).message || DEFAULT_FORM_ERROR_MESSAGE);
        if (window.turnstile) window.turnstile.reset();
        setCaptchaToken("");
      }
      return;
    }
    const emailIdx = form.fields.findIndex((f) => f.role === "email");
    const nameIdx = form.fields.findIndex((f) => f.role === "name");
    const email = emailIdx >= 0 ? String(values[`f${emailIdx}`] ?? "").trim() : "";
    const part = (role: string) => { const j = form.fields.findIndex((f) => f.role === role); return j >= 0 ? String(values[`f${j}`] ?? "").trim() : ""; };
    const name = nameIdx >= 0 ? String(values[`f${nameIdx}`] ?? "").trim() : [part("first_name"), part("last_name")].filter(Boolean).join(" ");
    try {
      const attached = await Promise.all(
        form.fields.flatMap((f, i) => {
          const file = f.kind === "file" && visible[i] ? files[`f${i}`] : undefined;
          return file ? [toBase64(file).then((data) => ({ key: `f${i}`, name: file.name, data }))] : [];
        }),
      );
      const r = await submit.mutateAsync({
        // El servidor toma el nombre, el correo y el mensaje de las respuestas validadas del formulario publicado
        name: name.length >= 2 ? name : "Contacto web",
        email: EMAIL_RE.test(email) ? email : "sin-correo@formulario.invalid",
        message: pageTitle ? `Página: ${pageTitle}` : undefined,
        source: "web_formulario",
        studioForm: { slug: currentSlug(), blockId, values: Object.fromEntries(Object.entries(values).filter(([k]) => visible[Number(k.slice(1))] !== false)), consent, ...(form.marketingConsent === "on" ? { marketingConsent: marketing } : {}), website: trap, elapsedMs: Date.now() - shownAt.current, meta: { page: window.location.pathname, referrer: typeof document !== "undefined" ? document.referrer.slice(0, 300) : "", utm: currentUtm() }, idempotencyKey: idemKey.current, ...(captchaToken ? { captchaToken } : {}), ...(attached.length ? { files: attached } : {}) },
      });
      const studio = (r as { studio?: { ok: boolean; errors?: Record<string, string>; message?: string; redirectUrl?: string; reference?: string; duplicate?: boolean } }).studio;
      if (studio && !studio.ok) {
        setErrors(studio.errors ?? {});
        return;
      }
      if (studio?.redirectUrl) navigate(studio.redirectUrl);
      else setSent({ message: studio?.message || form.successMessage || ui.sent, reference: form.showReference === "on" ? studio?.reference ?? "" : "", duplicate: !!studio?.duplicate });
    } catch (err) {
      // Mensaje distinto según el fallo: ya recibida (409), demasiados envíos (429), servicio no disponible (503/sin conexión) u otro
      const data = (err as { data?: { httpStatus?: number; code?: string } | null }).data;
      const kind = formErrorKind({ status: data?.httpStatus ?? null, code: data?.code ?? null });
      const general = form.errorMessage?.trim() || (kind === "general" ? (err as Error).message : "") || DEFAULT_FORM_ERROR_MESSAGE;
      const text = kind === "general" ? general : formErrorText(kind, form, { general, conflict: ui.errConflict, rateLimit: ui.errRateLimit, unavailable: ui.errUnavailable });
      setSubmitError(text);
      toast.error(text);
      if (window.turnstile) window.turnstile.reset();
      setCaptchaToken("");
    }
  };

  if (sent) {
    const links = formAfterLinks(form.afterLinks);
    return (
      <div role="status" className="space-y-2 rounded-lg bg-primary/10 px-4 py-3 text-foreground" data-testid="form-resultado">
        {form.resultTitle?.trim() && <p className="font-heading text-lg font-semibold">{form.resultTitle.trim()}</p>}
        <p>{sent.message}</p>
        {sent.duplicate && <p className="text-sm" data-testid="form-duplicado">{form.duplicateMessage?.trim() || ui.alreadyReceived}</p>}
        {sent.reference && (
          <p className="text-sm text-muted-foreground" data-testid="form-referencia">
            {ui.referenceLabel}: <strong className="font-mono text-foreground">{sent.reference}</strong>
          </p>
        )}
        {links.length > 0 && (
          <ul className="flex flex-wrap gap-x-4 gap-y-1 pt-1 text-sm">
            {links.map((l, i) => (
              <li key={i}>
                <SmartLink href={l.url} preview={preview} className="underline decoration-primary underline-offset-4">{l.label}</SmartLink>
              </li>
            ))}
          </ul>
        )}
      </div>
    );
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4" noValidate>
      {/* Campo trampa: invisible para las personas (y para los lectores de pantalla) */}
      <div aria-hidden className="absolute -left-[9999px] h-px w-px overflow-hidden">
        <label>
          Web
          <input tabIndex={-1} autoComplete="off" value={trap} onChange={(e) => setTrap(e.target.value)} name="website" />
        </label>
      </div>
      <div className="grid grid-cols-2 gap-4">
        {form.fields.map((f, i) => {
          if (f.kind === "hidden") return null;
          if (!visible[i] && !editing) return null;
          const cond =
            editing && (f.showIf ?? "").trim() ? (
              <span className="block text-xs font-normal text-muted-foreground">
                Se muestra si «{(f.showIf ?? "").trim()}» es «{(f.showValue ?? "").trim() || "Sí"}»
              </span>
            ) : null;
          const k = `f${i}`;
          const fid = `${id}-${k}`;
          const err = errors[k];
          const required = f.required === "on";
          const label = (
            <>
              {f.label || `Campo ${i + 1}`}
              {required && <span className="text-destructive" aria-hidden> *</span>}
            </>
          );
          const common = { id: fid, "aria-invalid": !!err || undefined, "aria-describedby": err ? `${fid}-err` : undefined, required };
          let control: React.ReactNode;
          if (f.kind === "file") {
            const hint = ui.fileHint.replace("{formats}", fileFormatNames(f.accept)).replace("{mb}", String(fileMaxBytes(f.maxMb) / (1024 * 1024)));
            control = (
              <>
                <input
                  {...common}
                  type="file"
                  accept={fileAcceptAttr(f.accept)}
                  aria-describedby={[`${fid}-hint`, err ? `${fid}-err` : ""].join(" ").trim()}
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    setFiles((s) => ({ ...s, [k]: file }));
                    setErrors((x) => ({ ...x, [k]: "", files: "" }));
                  }}
                  className="block w-full min-w-0 rounded-md border border-input bg-transparent p-1.5 text-sm file:mr-3 file:cursor-pointer file:rounded file:border-0 file:bg-primary file:px-3 file:py-1.5 file:text-sm file:font-medium file:text-primary-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                />
                <p id={`${fid}-hint`} className="text-xs text-muted-foreground">
                  {f.help?.trim() ? `${f.help.trim()} · ${hint}` : hint}
                </p>
              </>
            );
          } else if (f.kind === "textarea") {
            control = <Textarea {...common} rows={5} maxLength={4000} className="min-h-32" placeholder={f.placeholder} value={String(values[k] ?? "")} onChange={(e) => set(k, e.target.value)} />;
          } else if (f.kind === "select") {
            control = (
              <select {...common} value={String(values[k] ?? "")} onChange={(e) => set(k, e.target.value)} className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                <option value="">{f.placeholder || ui.chooseOption}</option>
                {options(f).map((o) => (
                  <option key={o} value={o}>
                    {o}
                  </option>
                ))}
              </select>
            );
          } else if (f.kind === "radio" || f.kind === "multi") {
            const picked = values[k];
            control = (
              <div role={f.kind === "radio" ? "radiogroup" : "group"} aria-labelledby={`${fid}-lbl`} aria-describedby={common["aria-describedby"]} className="flex flex-wrap gap-x-5 gap-y-2 pt-1">
                {options(f).map((o, j) => {
                  const oid = `${fid}-${j}`;
                  const checked = f.kind === "radio" ? picked === o : Array.isArray(picked) && picked.includes(o);
                  return (
                    <label key={o} htmlFor={oid} className="flex items-center gap-2 text-sm">
                      <input
                        id={oid}
                        type={f.kind === "radio" ? "radio" : "checkbox"}
                        name={fid}
                        checked={checked}
                        onChange={(e) => {
                          if (f.kind === "radio") set(k, o);
                          else {
                            const cur = Array.isArray(picked) ? picked : [];
                            set(k, e.target.checked ? [...cur, o] : cur.filter((x) => x !== o));
                          }
                        }}
                        className="h-4 w-4 accent-[var(--primary)]"
                      />
                      {o}
                    </label>
                  );
                })}
              </div>
            );
          } else if (f.kind === "checkbox") {
            return (
              <div key={i} className={cn("col-span-2", cond && "rounded-md border border-dashed border-border p-2")}>
                {cond}
                <div className="flex items-start gap-2">
                  <Checkbox id={fid} checked={values[k] === true} onCheckedChange={(v) => set(k, v === true)} aria-invalid={!!err || undefined} aria-describedby={common["aria-describedby"]} className="mt-0.5" />
                  <Label htmlFor={fid} className="block text-sm font-normal leading-snug">
                    {label}
                  </Label>
                </div>
                {err && (
                  <p id={`${fid}-err`} role="alert" className="mt-1 text-sm text-destructive">
                    {err}
                  </p>
                )}
              </div>
            );
          } else {
            control = (
              <Input
                {...common}
                type={INPUT_TYPE[f.kind] ?? "text"}
                autoComplete={AUTOCOMPLETE[f.role]}
                maxLength={f.kind === "text" ? 300 : 200}
                placeholder={f.placeholder}
                value={String(values[k] ?? "")}
                onChange={(e) => set(k, e.target.value)}
              />
            );
          }
          return (
            <div key={i} className={cn("space-y-1.5", fieldSpan(f), cond && "rounded-md border border-dashed border-border p-2")}>
              {cond}
              <Label id={`${fid}-lbl`} htmlFor={fid}>
                {label}
              </Label>
              {control}
              {err && (
                <p id={`${fid}-err`} role="alert" className="text-sm text-destructive">
                  {err}
                </p>
              )}
            </div>
          );
        })}
      </div>
      {(siteKey || errors.captcha) && (
        <div>
          {!siteKey ? null : thirdParty ? <TurnstileWidget siteKey={siteKey} onToken={setCaptchaToken} onFailed={setCaptchaFailed} theme={form.captchaTheme} /> : <p className="text-sm text-muted-foreground">Para verificar que no eres un robot necesitamos que aceptes las cookies de terceros en el aviso de cookies.</p>}
          {errors.captcha && (
            <p role="alert" className="mt-1 text-sm text-destructive">
              {errors.captcha}
            </p>
          )}
          {captchaFailed && (
            <p role="alert" className="mt-1 text-sm text-destructive" data-testid="form-captcha-error">
              {form.captchaErrorMessage?.trim() || ui.captchaFailed}
            </p>
          )}
        </div>
      )}
      {form.consent === "on" && (
        <div>
          <div className="flex items-start gap-2">
            <Checkbox id={`${id}-consent`} checked={consent} onCheckedChange={(v) => setConsent(v === true)} aria-invalid={!!errors.consent || undefined} className="mt-0.5" />
            <Label htmlFor={`${id}-consent`} className="block text-sm font-normal leading-snug">
              {(form.consentText ?? "").trim() && (form.consentText ?? "").trim() !== DEFAULT_FORM_CONSENT_TEXT ? (
                <>
                  {form.consentText.trim()}{" "}
                  <a href={privacyHref} className="underline decoration-primary underline-offset-4" onClick={(e) => preview && e.preventDefault()}>
                    {ui.privacyLinkTitle}
                  </a>
                  .
                </>
              ) : (
                <>
                  {ui.consentBefore}
                  <a href={privacyHref} className="underline decoration-primary underline-offset-4" onClick={(e) => preview && e.preventDefault()}>
                    {ui.privacyLink}
                  </a>
                  {ui.consentAfter}
                </>
              )}
            </Label>
          </div>
          {errors.consent && (
            <p role="alert" className="mt-1 text-sm text-destructive">
              {errors.consent}
            </p>
          )}
        </div>
      )}
      {form.marketingConsent === "on" && (
        <div className="flex items-start gap-2">
          <Checkbox id={`${id}-marketing`} checked={marketing} onCheckedChange={(v) => setMarketing(v === true)} className="mt-0.5" />
          <Label htmlFor={`${id}-marketing`} className="block text-sm font-normal leading-snug">
            {(form.marketingConsentText ?? "").trim() || DEFAULT_FORM_MARKETING_TEXT}
          </Label>
        </div>
      )}
      {errors.files && (
        <p role="alert" className="text-sm text-destructive">
          {errors.files}
        </p>
      )}
      {submitError && (
        <p role="alert" className="text-sm text-destructive" data-testid="form-error">
          {submitError}
        </p>
      )}
      <Button type="submit" size="lg" disabled={submit.isPending}>
        {submit.isPending ? ui.sending : form.submitLabel || ui.send}
      </Button>
    </form>
  );
}

// Ancho de cada campo por dispositivo. Los literales van aquí (no en shared/) para que Tailwind los vea.
const SPAN_BASE = { 1: "col-span-1", 2: "col-span-2" } as const;
const SPAN_PHONE = { 1: "sm:max-md:col-span-1", 2: "sm:max-md:col-span-2" } as const;
const SPAN_TABLET = { 1: "md:max-lg:col-span-1", 2: "md:max-lg:col-span-2" } as const;
const SPAN_DESKTOP = { 1: "lg:col-span-1", 2: "lg:col-span-2" } as const;

/** Sin ajustes propios, lo de siempre (mitad desde 640 px); con ellos, cada dispositivo usa el suyo o hereda el ancho del campo. */
function fieldSpan(f: { width: string; widthTablet?: string; widthMobile?: string }): string {
  const own = (v?: string) => (v === "half" ? 1 : v === "full" ? 2 : undefined);
  const wide = f.width === "half" ? 1 : 2;
  const tablet = own(f.widthTablet);
  const mobile = own(f.widthMobile);
  if (tablet === undefined && mobile === undefined) return wide === 1 ? "col-span-2 sm:col-span-1" : "col-span-2";
  return [SPAN_BASE[mobile ?? 2], SPAN_PHONE[mobile ?? wide], SPAN_TABLET[tablet ?? wide], SPAN_DESKTOP[wide]].join(" ");
}
