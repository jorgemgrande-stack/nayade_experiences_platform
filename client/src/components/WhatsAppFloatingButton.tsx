import { trackWhatsAppClick } from '@/lib/ga4';
import { PUBLIC_THEME_QUERY } from "@/lib/publicThemeQuery";
import { trpc } from "@/lib/trpc";
import { createContext, useContext, useEffect, useRef, useState, type CSSProperties } from "react";
import { X } from "lucide-react";
import { useCart } from "@/contexts/CartContext";
import { useLocation } from "wouter";
import { useSiteLocale } from "@/hooks/useSiteLocale";
import { cn } from "@/lib/utils";
import { svgDataUri } from "@shared/studio/svgSafe";
import {
  DEFAULT_WHATSAPP_BUTTON, WHATSAPP_AVOID_SELECTOR, WHATSAPP_AVOID_SELECTOR_LEGACY, WHATSAPP_GREEN, whatsappForeground, whatsappHidden, whatsappLabel,
  whatsappOnPage, whatsappTarget, whatsappText, type WhatsappButtonConfig,
} from "@shared/whatsappButton";

/**
 * Lienzo y vista previa del equipo: qué ruta pública se está viendo y, si se está editando, la configuración aún sin
 * guardar. Fuera de esas vistas no hay contexto y manda lo publicado.
 */
export type WhatsappPreview = { path: string; draft?: { config: WhatsappButtonConfig; whatsapp: string } | null };
export const WhatsappPreviewContext = createContext<WhatsappPreview | null>(null);

const GREETINGS: Record<string, string> = { es: "¿Te ayudamos?", de: "Können wir helfen?", en: "Can we help you?" };
const CLOSE: Record<string, string> = { es: "Cerrar el saludo", de: "Begrüßung schließen", en: "Close greeting" };
const SIZE = { s: "h-12 min-w-12", m: "h-[52px] min-w-[52px] sm:h-14 sm:min-w-14", l: "h-16 min-w-16" } as const;
const ICON = { s: "h-6 w-6", m: "h-7 w-7 sm:h-[30px] sm:w-[30px]", l: "h-8 w-8" } as const;
const HIDE = { mobile: "max-md:hidden", tablet: "md:max-lg:hidden", desktop: "lg:hidden" } as const;
const BOTTOM = "bottom-[calc(var(--wa-y)+env(safe-area-inset-bottom)+var(--wa-lift))] max-sm:bottom-[calc(var(--wa-my)+env(safe-area-inset-bottom)+var(--wa-lift))]";
const SIDE = {
  left: "left-[max(var(--wa-x),env(safe-area-inset-left))] max-sm:left-[max(var(--wa-mx),env(safe-area-inset-left))] items-start",
  right: "right-[max(var(--wa-x),env(safe-area-inset-right))] max-sm:right-[max(var(--wa-mx),env(safe-area-inset-right))] items-end",
} as const;

export default function WhatsAppFloatingButton() {
  // Número de la empresa que sirve la web (en single, el de siempre); sin número, sin botón
  // (misma consulta y caché que useTenantTheme; sin importarlo para no crear un ciclo con PublicLayout)
  const { data: saved } = trpc.public.getTheme.useQuery(undefined, PUBLIC_THEME_QUERY);
  const preview = useContext(WhatsappPreviewContext);
  const draft = preview?.draft;
  const theme = saved && draft ? { ...saved, whatsappButton: draft.config, contact: { ...saved.contact, whatsapp: draft.whatsapp } } : saved;
  // Mensaje inicial en el idioma de la página (configurable por empresa); nunca en el panel
  const { locale } = useSiteLocale();
  const [location] = useLocation();
  const internal = !preview && location.startsWith("/admin");
  const config = (theme?.neutralSite ? theme.whatsappButton : null) ?? DEFAULT_WHATSAPP_BUTTON;
  const onPage = whatsappOnPage(config, preview?.path ?? location);
  const target = internal || !onPage ? null : whatsappTarget(theme, locale);
  // Náyade conserva su pulso; en las webs de las empresas, sin animaciones insistentes (solo al pasar el cursor)
  const pulse = theme ? !theme.neutralSite : false;
  // Con el carrito abierto se oculta a cualquier anchura (no tapa su pie ni «Finalizar compra»)
  const { isOpen: cartOpen } = useCart();
  // En móvil no tapa el precio ni el botón de compra (zonas marcadas con data-whatsapp-avoid): se aparta mientras los pisa
  const ref = useRef<HTMLAnchorElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const [hidden, setHidden] = useState(false);
  // El aviso de cookies ocupa el borde inferior: el botón sube por encima mientras está
  const [lift, setLift] = useState(0);
  const [dismissed, setDismissed] = useState(false);
  useEffect(() => {
    if (!target) return;
    let frame = 0;
    const check = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const el = ref.current;
        if (!el || !box.current) return;
        const avoid = Array.from(document.querySelectorAll(pulse ? WHATSAPP_AVOID_SELECTOR_LEGACY : WHATSAPP_AVOID_SELECTOR)).map((n) => n.getBoundingClientRect());
        setHidden(whatsappHidden(el.getBoundingClientRect(), avoid, window.innerWidth, cartOpen));
        if (pulse) return;
        const banner = document.querySelector("[data-cookie-banner] > *")?.getBoundingClientRect();
        const me = el.getBoundingClientRect();
        const base = parseFloat(window.getComputedStyle(box.current).bottom) - (parseFloat(box.current.style.getPropertyValue("--wa-lift")) || 0);
        const over = banner && banner.height > 0 && banner.left < me.right && banner.right > me.left;
        setLift(over ? Math.max(0, Math.round(window.innerHeight - banner.top + 8 - base)) : 0);
      });
    };
    check();
    window.addEventListener("scroll", check, { passive: true });
    window.addEventListener("resize", check);
    const observer = new MutationObserver(check);
    observer.observe(document.body, { childList: true, subtree: true });
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", check);
      window.removeEventListener("resize", check);
      observer.disconnect();
    };
  }, [target?.url, target?.position, cartOpen, pulse, config.shape, config.size, config.offsetY, config.mobileOffsetY]);
  if (!target) return null;
  const lang = locale.toLowerCase().split("-")[0];
  const legacy = !theme?.neutralSite;
  const background = !legacy && config.color ? config.color : WHATSAPP_GREEN;
  const color = whatsappForeground(background);
  const shape = legacy ? "circle" : config.shape;
  const size = legacy ? "m" : config.size;
  const round = shape === "pill" ? (config.corners === "soft" ? "rounded-xl" : "rounded-full") : config.corners === "soft" && !legacy ? "rounded-2xl" : "rounded-full";
  const label = shape === "pill" ? (whatsappText(config.labels, locale) ?? "WhatsApp") : null;
  const greeting = shape === "bubble" && !dismissed ? (whatsappText(config.greetings, locale) ?? GREETINGS[lang] ?? GREETINGS.es) : null;
  const name = label && label !== "WhatsApp" ? `${label} · ${whatsappLabel(locale)}` : whatsappLabel(locale);
  const ownIcon = !legacy && config.iconSvg ? svgDataUri(config.iconSvg, color) : "";
  const style = {
    "--wa-x": `${config.offsetX}px`, "--wa-y": `${config.offsetY}px`,
    "--wa-mx": `${config.mobileOffsetX}px`, "--wa-my": `${config.mobileOffsetY}px`, "--wa-lift": `${lift}px`,
  } as CSSProperties;
  return (
    <div
      ref={box}
      data-wa-container=""
      data-position={target.position}
      data-hidden={hidden || undefined}
      className={cn("pointer-events-none fixed z-[9990] flex flex-col gap-2", BOTTOM, SIDE[target.position], !legacy && config.hideOn.map((d) => HIDE[d]), "data-[hidden=true]:opacity-0 data-[hidden=true]:[&>*]:pointer-events-none")}
      style={style}
    >
      {greeting && (
        <div className="pointer-events-auto relative max-w-[min(260px,calc(100vw-48px))] rounded-2xl border border-slate-200 bg-white py-3 pl-4 pr-11 text-sm text-slate-900 shadow-lg">
          <a href={target.url} target="_blank" rel="noopener noreferrer" data-wa-button="" tabIndex={-1} aria-hidden="true" onClick={() => trackWhatsAppClick(target.phone)}>{greeting}</a>
          <button type="button" onClick={() => setDismissed(true)} aria-label={CLOSE[lang] ?? CLOSE.es} className="absolute right-0 top-0 flex h-11 w-11 items-center justify-center rounded-full text-slate-500 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900">
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      )}
      <a
        ref={ref}
        data-wa-button=""
        data-shape={shape}
        aria-hidden={hidden || undefined}
        tabIndex={hidden ? -1 : undefined}
        href={target.url}
        onClick={() => trackWhatsAppClick(target.phone)}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={name}
        title={name}
        data-position={target.position}
        data-hidden={hidden || undefined}
        className={cn(
          "pointer-events-auto flex items-center justify-center gap-2 shadow-lg transition-transform duration-200 hover:scale-105",
          "focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-slate-900/70 focus-visible:ring-offset-2",
          SIZE[size], round, label && "px-5",
          pulse ? "animate-wa-pulse" : "motion-safe:hover:-translate-y-0.5",
        )}
        style={{ backgroundColor: background, color }}
      >
        {/* Icono propio (como imagen: el navegador no ejecuta nada) o el oficial de WhatsApp */}
        {ownIcon ? <img src={ownIcon} alt="" aria-hidden="true" data-wa-icon="" className={cn("shrink-0 object-contain", ICON[size])} /> : <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" className={cn("shrink-0", ICON[size])} aria-hidden="true">
          <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z" />
        </svg>}
        {label && <span className="whitespace-nowrap text-sm font-semibold">{label}</span>}
      </a>
    </div>
  );
}
