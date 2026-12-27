import { useState, useEffect, useRef } from "react";
import { PUBLIC_THEME_QUERY } from "@/lib/publicThemeQuery";
import { Link, useLocation } from "wouter";
import { Cookie, X, ChevronDown, ChevronUp, Shield, BarChart2, Megaphone, Settings } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { useCart } from "@/contexts/CartContext";
import { cn } from "@/lib/utils";
import { cookieCategories, hasOptionalCookies } from "@shared/cookieCategories";
import { cookieBodyFor, cookieToggleLabel, cookieUiText } from "@shared/cookieTexts";
import { useSiteLocale } from "@/hooks/useSiteLocale";
import { useLegalHref } from "@/hooks/useLegalHref";
import { loadConsent, saveConsent } from "@/lib/consent";
import { consentTextOverrides } from "@shared/studio/siteUi";
import { OPEN_PREFERENCES_EVENT, PREFERENCES_HASH, type Granted } from "@shared/consent";

/** Si la persona ya decidió sobre las cookies (los módulos que se abren solos, como las ventanas emergentes, esperan a que lo haga). */
export function hasCookieDecision(): boolean {
  return !!loadConsent();
}

/**
 * Páginas sin aviso de cookies: el acceso (inicio de sesión, contraseñas) y el panel solo usan cookies técnicas
 * imprescindibles, y en móvil el aviso tapaba el botón principal (p. ej. «Establecer contraseña» del alta).
 */
const NO_BANNER = /^\/(admin(\/|$)|login\/?$|establecer-contrasena\/?$|recuperar-contrasena\/?$|nueva-contrasena\/?$)/;
export const showsCookieBanner = (path: string) => !NO_BANNER.test(path);

/**
 * Textos del aviso, válidos para cualquier empresa (art. 22.2 LSSI y guía de la AEPD): qué cookies se usan y para qué,
 * que las no necesarias solo se instalan con consentimiento, aceptar y rechazar al mismo nivel, configurar por
 * categorías y enlace a la política de cookies de la empresa.
 */
export const COOKIE_TEXTS = {
  title: "Esta web utiliza cookies",
  body: "Usamos cookies propias necesarias para que la web funcione y, solo si nos das tu consentimiento, cookies propias y de terceros para analizar su uso, recordar tus preferencias y mostrarte publicidad adaptada a tus intereses. Puedes aceptarlas, rechazarlas o",
  configure: "elegir cuáles permites",
  policy: "Política de cookies",
  necessary: "Imprescindibles para que la web funcione (sesión, carrito y seguridad). No necesitan tu consentimiento.",
  analytics: "Nos permiten medir cómo se usa la web para mejorarla.",
  marketing: "Permiten mostrarte publicidad adaptada a tus intereses en otras webs y redes sociales.",
  preferences: "Recuerdan tus ajustes, como el idioma o la región.",
  reject: "Rechazar",
  accept: "Aceptar todas",
  /** Sin cookies opcionales no hay nada que aceptar ni rechazar: solo se informa. */
  understood: "Entendido",
} as const;
export const COOKIE_POLICY_PATH = "/cookies";

/**
 * Capa del aviso: por encima de la página; con el carrito abierto, por debajo de su fondo (z-40) y del carrito
 * (z-50), para no tapar «Finalizar compra». Al cerrar el carrito vuelve a quedar delante.
 */
export const cookieBannerLayer = (cartOpen: boolean) => (cartOpen ? "z-30" : "z-[9999]");

export default function CookieBanner() {
  const [location] = useLocation();
  const [visible, setVisible] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [analytics, setAnalytics] = useState(false);
  const [marketing, setMarketing] = useState(false);
  const [preferences, setPreferences] = useState(false);
  // Solo las categorías que la web usa de verdad (misma consulta y caché que el tema de la web)
  const { data: theme } = trpc.public.getTheme.useQuery(undefined, PUBLIC_THEME_QUERY);
  const cats = cookieCategories(theme);
  // Textos y enlace a la política en el idioma de la página (el aviso solo informa si no hay cookies opcionales)
  const { locale } = useSiteLocale();
  // Textos y versión propios de la empresa (Studio › Cookies); sin ellos, los de serie
  const consentUi = theme?.siteUi?.consent;
  const overrides = consentTextOverrides(consentUi, locale);
  const consentVersion = consentUi?.version ?? "";
  const T = cookieUiText(locale, overrides);
  const policyHref = useLegalHref("cookies");
  const { isOpen: cartOpen } = useCart();

  // Abierto a petición del visitante («Configurar cookies»): se muestra lo guardado y se puede cerrar sin cambiar nada
  const [reopened, setReopened] = useState(false);
  const panel = useRef<HTMLDivElement>(null);

  // Sin elección vigente (nunca decidió, o la empresa cambió la versión de su política) se muestra el aviso
  useEffect(() => {
    if (!loadConsent()) {
      // Small delay so the page renders first
      const timer = setTimeout(() => setVisible(true), 800);
      return () => clearTimeout(timer);
    }
  }, [consentVersion]);

  useEffect(() => {
    const open = () => {
      const saved = loadConsent();
      setAnalytics(!!saved?.analytics);
      setMarketing(!!saved?.marketing);
      setPreferences(!!saved?.preferences);
      setReopened(true);
      setExpanded(true);
      setVisible(true);
    };
    const onClick = (e: MouseEvent) => {
      const a = (e.target as Element | null)?.closest?.("a[href]");
      if (!a?.getAttribute("href")?.endsWith(PREFERENCES_HASH)) return;
      e.preventDefault();
      open();
    };
    window.addEventListener(OPEN_PREFERENCES_EVENT, open);
    document.addEventListener("click", onClick, true);
    return () => {
      window.removeEventListener(OPEN_PREFERENCES_EVENT, open);
      document.removeEventListener("click", onClick, true);
    };
  }, []);

  useEffect(() => {
    if (visible && reopened && cats) panel.current?.focus();
  }, [visible, reopened, !!cats]);

  if (!visible || !cats || !showsCookieBanner(location)) return null;
  const optional = hasOptionalCookies(cats);

  const decide = (choice: Granted) => {
    saveConsent(choice);
    setVisible(false);
    setExpanded(false);
    setReopened(false);
  };
  const handleAcceptAll = () => decide({ analytics: cats.analytics, marketing: cats.marketing, preferences: cats.preferences });
  const handleNecessaryOnly = () => decide({ analytics: false, marketing: false, preferences: false });
  const handleSaveCustom = () => decide({ analytics: analytics && cats.analytics, marketing: marketing && cats.marketing, preferences: preferences && cats.preferences });

  return (
    <div data-cookie-banner="" className={cn("fixed bottom-0 left-0 right-0 p-4 md:p-6 pointer-events-none", cookieBannerLayer(cartOpen))}>
      <div
        ref={panel}
        tabIndex={-1}
        role="dialog"
        aria-label={T.title}
        className="pointer-events-auto relative mx-auto max-h-[85vh] max-w-4xl overflow-y-auto rounded-2xl shadow-2xl"
        style={{
          background: "var(--brand-surface, linear-gradient(135deg, oklch(0.14 0.06 235) 0%, oklch(0.20 0.09 225) 100%))",
          border: "1px solid var(--brand-line, oklch(0.30 0.08 225 / 0.6))",
        }}
      >
        {reopened && (
          <button type="button" onClick={() => { setVisible(false); setReopened(false); setExpanded(false); }} aria-label={T.close} className="absolute right-2 top-2 rounded-lg p-2 text-white/70 hover:bg-white/10 hover:text-white">
            <X className="h-4 w-4" />
          </button>
        )}
        {/* Main banner row */}
        <div className="flex flex-col md:flex-row items-start md:items-center gap-4 p-5 md:p-6">
          {/* Icon + text */}
          <div className="flex items-start gap-4 flex-1 min-w-0">
            <div className="shrink-0 flex h-10 w-10 items-center justify-center rounded-full"
              style={{ background: "color-mix(in srgb, var(--brand-accent, oklch(0.70 0.20 42)) 15%, transparent)", border: `1px solid color-mix(in srgb, var(--brand-accent, oklch(0.70 0.20 42)) 30%, transparent)` }}>
              <Cookie className="h-5 w-5" style={{ color: "var(--brand-accent, oklch(0.70 0.20 42))" }} />
            </div>
            <div className="min-w-0">
              <p className="text-white font-semibold text-sm mb-1">{T.title}</p>
              <p className="text-white/60 text-xs leading-relaxed">
                {cookieBodyFor(cats, locale, overrides)}{" "}
                {optional && (
                  <>
                    <button
                      onClick={() => setExpanded(v => !v)}
                      className="underline underline-offset-2 text-white/80 hover:text-white transition-colors"
                    >
                      {T.configure}
                    </button>.
                  </>
                )}
                {" "}
                {T.moreInfo}{" "}
                <Link href={policyHref} className="underline underline-offset-2 text-white/80 hover:text-white transition-colors">
                  {T.policy}
                </Link>.
              </p>
            </div>
          </div>

          {/* Action buttons */}
          <div className="flex flex-wrap items-center gap-2 shrink-0 w-full md:w-auto">
            {optional && (
              <>
                <button
                  onClick={() => setExpanded(v => !v)}
                  className="flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium text-white/70 hover:text-white hover:bg-white/10 transition-colors border border-white/15"
                >
                  <Settings className="h-3.5 w-3.5" />
                  {T.configureButton}
                  {expanded ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
                </button>
                <button
                  onClick={handleNecessaryOnly}
                  className="rounded-lg px-5 py-2 text-xs font-semibold text-white hover:bg-white/10 transition-colors border border-white/40"
                >
                  {T.reject}
                </button>
              </>
            )}
            <button
              onClick={optional ? handleAcceptAll : handleNecessaryOnly}
              className="rounded-lg px-5 py-2 text-xs font-semibold transition-all hover:opacity-90 active:scale-95"
              style={{ background: "var(--brand-accent, oklch(0.70 0.20 42))", color: "var(--brand-accent-foreground, #fff)", boxShadow: `0 2px 12px color-mix(in srgb, var(--brand-accent, oklch(0.70 0.20 42)) 35%, transparent)` }}
            >
              {optional ? T.accept : T.understood}
            </button>
          </div>
        </div>

        {/* Expanded configuration panel */}
        {expanded && optional && (
          <div className="border-t px-5 pb-5 md:px-6 md:pb-6 space-y-3" style={{ borderColor: "var(--brand-line, oklch(0.30 0.08 225 / 0.4))" }}>
            <p className="text-white/50 text-xs pt-4 pb-1">{T.manage}</p>

            {/* Necessary — always on */}
            <div className="flex items-start justify-between gap-4 rounded-xl p-4"
              style={{ background: "var(--brand-surface-2, oklch(0.20 0.07 230 / 0.5))", border: "1px solid var(--brand-line, oklch(0.32 0.08 225 / 0.4))" }}>
              <div className="flex items-start gap-3">
                <Shield className="h-4 w-4 mt-0.5 shrink-0" style={{ color: "var(--brand-accent, oklch(0.70 0.20 42))" }} />
                <div>
                  <p className="text-white text-xs font-semibold">{T.catNecessary} <span className="ml-1 rounded-full bg-white/10 px-1.5 py-0.5 text-[10px] text-white/60">{T.catAlwaysOn}</span></p>
                  <p className="text-white/50 text-xs mt-0.5">{T.necessary}</p>
                </div>
              </div>
              <div className="shrink-0">
                <div className="h-5 w-9 rounded-full flex items-center justify-end px-0.5 cursor-not-allowed"
                  style={{ background: "var(--brand-accent, oklch(0.70 0.20 42))" }}>
                  <div className="h-4 w-4 rounded-full bg-white shadow" />
                </div>
              </div>
            </div>

            {/* Analytics */}
            {cats.analytics && <div className="flex items-start justify-between gap-4 rounded-xl p-4"
              style={{ background: "var(--brand-surface-2, oklch(0.20 0.07 230 / 0.5))", border: "1px solid var(--brand-line, oklch(0.32 0.08 225 / 0.4))" }}>
              <div className="flex items-start gap-3">
                <BarChart2 className="h-4 w-4 mt-0.5 shrink-0" style={{ color: "var(--brand-icon, oklch(0.65 0.15 200))" }} />
                <div>
                  <p className="text-white text-xs font-semibold">{T.catAnalytics}</p>
                  <p className="text-white/50 text-xs mt-0.5">{T.analytics}</p>
                </div>
              </div>
              <button
                onClick={() => setAnalytics(v => !v)}
                className="shrink-0 h-5 w-9 rounded-full flex items-center px-0.5 transition-all duration-200"
                style={{ background: analytics ? "var(--brand-accent, oklch(0.70 0.20 42))" : "var(--brand-muted, oklch(0.35 0.05 230))", justifyContent: analytics ? "flex-end" : "flex-start" }}
                aria-label={cookieToggleLabel(T, analytics, T.catAnalytics.toLowerCase())}
                role="switch"
                aria-checked={analytics}
                data-category="analytics"
              >
                <div className="h-4 w-4 rounded-full bg-white shadow" />
              </button>
            </div>}

            {/* Marketing */}
            {cats.marketing && <div className="flex items-start justify-between gap-4 rounded-xl p-4"
              style={{ background: "var(--brand-surface-2, oklch(0.20 0.07 230 / 0.5))", border: "1px solid var(--brand-line, oklch(0.32 0.08 225 / 0.4))" }}>
              <div className="flex items-start gap-3">
                <Megaphone className="h-4 w-4 mt-0.5 shrink-0" style={{ color: "var(--brand-accent, oklch(0.70 0.20 42))" }} />
                <div>
                  <p className="text-white text-xs font-semibold">{T.catMarketing}</p>
                  <p className="text-white/50 text-xs mt-0.5">{T.marketing}</p>
                </div>
              </div>
              <button
                onClick={() => setMarketing(v => !v)}
                className="shrink-0 h-5 w-9 rounded-full flex items-center px-0.5 transition-all duration-200"
                style={{ background: marketing ? "var(--brand-accent, oklch(0.70 0.20 42))" : "var(--brand-muted, oklch(0.35 0.05 230))", justifyContent: marketing ? "flex-end" : "flex-start" }}
                aria-label={cookieToggleLabel(T, marketing, T.catMarketing.toLowerCase())}
                role="switch"
                aria-checked={marketing}
                data-category="marketing"
              >
                <div className="h-4 w-4 rounded-full bg-white shadow" />
              </button>
            </div>}

            {/* Preferences */}
            {cats.preferences && <div className="flex items-start justify-between gap-4 rounded-xl p-4"
              style={{ background: "var(--brand-surface-2, oklch(0.20 0.07 230 / 0.5))", border: "1px solid var(--brand-line, oklch(0.32 0.08 225 / 0.4))" }}>
              <div className="flex items-start gap-3">
                <Settings className="h-4 w-4 mt-0.5 shrink-0" style={{ color: "var(--brand-icon, oklch(0.75 0.12 280))" }} />
                <div>
                  <p className="text-white text-xs font-semibold">{T.catPreferences}</p>
                  <p className="text-white/50 text-xs mt-0.5">{T.preferences}</p>
                </div>
              </div>
              <button
                onClick={() => setPreferences(v => !v)}
                className="shrink-0 h-5 w-9 rounded-full flex items-center px-0.5 transition-all duration-200"
                style={{ background: preferences ? "var(--brand-accent, oklch(0.70 0.20 42))" : "var(--brand-muted, oklch(0.35 0.05 230))", justifyContent: preferences ? "flex-end" : "flex-start" }}
                aria-label={cookieToggleLabel(T, preferences, T.catPreferences.toLowerCase())}
                role="switch"
                aria-checked={preferences}
                data-category="preferences"
              >
                <div className="h-4 w-4 rounded-full bg-white shadow" />
              </button>
            </div>}

            {/* Save custom */}
            <div className="flex justify-end pt-1">
              <button
                onClick={handleSaveCustom}
                className="rounded-lg px-5 py-2 text-xs font-semibold text-white transition-all hover:opacity-90 active:scale-95"
                style={{ background: "var(--brand-accent, oklch(0.70 0.20 42))", boxShadow: `0 2px 12px color-mix(in srgb, var(--brand-accent, oklch(0.70 0.20 42)) 35%, transparent)` }}
              >
                {T.savePreferences}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
