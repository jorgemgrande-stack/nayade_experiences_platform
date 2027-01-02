/**
 * Bloques de Elephant Studio con interacción propia: antes/después, barra de anuncio, cuenta atrás, audio/podcast,
 * pestañas, línea temporal y comparativa. Solo presentan datos: los títulos editables los pinta PageBlocksView y los
 * pasa ya montados, y los enlaces, a través de `renderLink` (así respetan la vista previa y el editor).
 */
import { IMAGE_SIZES, responsiveImage } from "@shared/studio/responsiveImage";
import { partLookCss, tabsPartSelectors, type PartLooks } from "@shared/studio/partLooks";
import { useIxTab } from "@/lib/interactions/IxRuntime";
import { useStripRow } from "@/hooks/useStripRow";
import { Fragment, useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { ArrowRight, Check, Minus, X } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { BlockDataMap } from "@shared/pageBlocks";
import { remaining, zonedTime } from "@shared/studio/countdown";
import { effectiveAnchors, indexForHash } from "@shared/studio/anchors";
import { parseState } from "@shared/studio/status";
import { TAB_PARTS, TAB_PARTS_DEFAULT } from "@shared/studio/tabParts";
import { tabStripCss } from "@shared/studio/tabStrip";
import { partColorCss } from "@shared/studio/parts";
import { tabStatesCss } from "@shared/studio/tabStates";
import { fallbackDevices, hasDeviceOrder, hiddenDevices, tabResponsiveCss } from "@shared/studio/tabResponsive";
import { StatusBadge } from "@/components/site/StatusBadge";
import { WindowBar } from "@/components/site/WindowBar";

type RenderLink = (href: string, children: ReactNode, className?: string) => ReactNode;

/**
 * Partes interiores editables por separado (PageBlocksView): cómo se pinta un texto y qué marca lleva lo demás. Sin ellas (uso
 * suelto del componente) se pinta el contenido sin marcas.
 */
export interface InnerParts {
  text: (key: string, value: string, o?: { as?: "span" | "div" | "p" | "h3"; className?: string; multiline?: boolean }) => ReactNode;
  attrs: (key: string) => Record<string, unknown>;
  hidden: (key: string) => boolean;
  /** Sin editar todavía: no lleva clave propia */
  idle: (key: string) => boolean;
  /** Se pinta tal cual, sin nada añadido (web, parte sin editar) */
  plain: (key: string) => boolean;
}
const PLAIN_PARTS: InnerParts = {
  text: (_k, value, o) => { const Tag = o?.as; return Tag ? <Tag className={o?.className}>{value}</Tag> : value; },
  attrs: () => ({}),
  hidden: () => false,
  idle: () => true,
  plain: () => true,
};

/** Textos fijos de estos bloques, según el idioma de la página (los demás los escribe la empresa en cada idioma). */
const WORDS = {
  es: { compare: "Comparar", notice: "Aviso", close: "Cerrar el aviso", left: "Quedan", ended: "El plazo ha terminado.", download: "Descargar el audio", tab: "Pestaña", pickTab: "Elegir pestaña", yes: "Incluido", no: "No incluido", feature: "Característica" },
  de: { compare: "Vergleichen", notice: "Hinweis", close: "Hinweis schließen", left: "Noch", ended: "Die Frist ist abgelaufen.", download: "Audio herunterladen", tab: "Reiter", pickTab: "Reiter wählen", yes: "Enthalten", no: "Nicht enthalten", feature: "Merkmal" },
  en: { compare: "Compare", notice: "Notice", close: "Close notice", left: "Remaining", ended: "This offer has ended.", download: "Download audio", tab: "Tab", pickTab: "Choose tab", yes: "Included", no: "Not included", feature: "Feature" },
};
const pageLang = () => (typeof document === "undefined" ? "es" : document.documentElement.lang.slice(0, 2)) || "es";
const words = () => WORDS[pageLang() as keyof typeof WORDS] ?? WORDS.es;
/** «días», «Stunden»… en el idioma de la página, sin diccionario propio. */
const unitName = (n: number, unit: "day" | "hour" | "minute" | "second") =>
  new Intl.NumberFormat(pageLang(), { style: "unit", unit, unitDisplay: "long" }).formatToParts(n).find((p) => p.type === "unit")?.value ?? unit;

export function BeforeAfter({ d }: { d: BlockDataMap["before_after"] }) {
  const [pos, setPos] = useState(Number(d.start) || 50);
  useEffect(() => setPos(Number(d.start) || 50), [d.start]);
  const before = d.beforeLabel || "Antes";
  const after = d.afterLabel || "Después";
  const tag = "pointer-events-none absolute top-3 rounded-full bg-black/65 px-3 py-1 text-xs font-semibold text-white";
  return (
    <figure className="mx-auto max-w-4xl">
      <div className="relative aspect-[4/3] w-full select-none overflow-hidden rounded-2xl bg-muted sm:aspect-video">
        <img {...responsiveImage(d.afterImageUrl, IMAGE_SIZES.content)} alt={d.afterAlt || after} className="absolute inset-0 h-full w-full object-cover" loading="lazy" decoding="async" />
        <img {...responsiveImage(d.beforeImageUrl, IMAGE_SIZES.content)} alt={d.beforeAlt || before} className="absolute inset-0 h-full w-full object-cover" style={{ clipPath: `inset(0 ${100 - pos}% 0 0)` }} loading="lazy" decoding="async" />
        <span className={cn(tag, "left-3")} aria-hidden="true">{before}</span>
        <span className={cn(tag, "right-3")} aria-hidden="true">{after}</span>
        {/* El control nativo cubre la imagen: funciona con dedo, ratón y teclado (flechas, Inicio y Fin) */}
        <input
          type="range"
          min={0}
          max={100}
          value={pos}
          onChange={(e) => setPos(Number(e.target.value))}
          aria-label={`${words().compare}: ${before} / ${after}`}
          aria-valuetext={`${pos} % ${before}, ${100 - pos} % ${after}`}
          className="peer absolute inset-0 h-full w-full cursor-ew-resize touch-pan-y appearance-none bg-transparent opacity-0"
        />
        <div className="pointer-events-none absolute inset-y-0 w-0.5 -translate-x-1/2 bg-white shadow" style={{ left: `${pos}%` }} aria-hidden="true" />
        <div className="pointer-events-none absolute top-1/2 flex h-11 w-11 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-white text-lg font-bold text-slate-900 shadow-lg peer-focus-visible:ring-4 peer-focus-visible:ring-primary" style={{ left: `${pos}%` }} aria-hidden="true">
          ⇆
        </div>
      </div>
      {d.caption && <figcaption className="mt-3 text-center text-sm text-muted-foreground">{d.caption}</figcaption>}
    </figure>
  );
}

const TONE: Record<string, string> = { brand: "bg-primary text-primary-foreground", dark: "bg-[linear-gradient(#0f172a,#0f172a)] text-white", soft: "bg-muted text-foreground" };

export function AnnouncementBar({ d, text, renderLink, editing }: { d: BlockDataMap["announcement"]; text: ReactNode; renderLink: RenderLink; editing: boolean }) {
  const key = `elephant-aviso:${d.text}`;
  const [closed, setClosed] = useState(() => {
    try {
      return !editing && d.dismissible === "on" && sessionStorage.getItem(key) === "1";
    } catch {
      return false;
    }
  });
  if (closed) return null;
  return (
    <div className={cn("relative flex min-h-12 flex-wrap items-center justify-center gap-x-4 gap-y-1 px-12 py-2.5 text-center text-sm font-medium", TONE[d.tone] ?? TONE.brand)} role="region" aria-label={words().notice}>
      {text}
      {d.linkLabel && d.linkUrl && renderLink(d.linkUrl, d.linkLabel, "font-semibold underline underline-offset-4")}
      {d.dismissible === "on" && (
        <button
          type="button"
          aria-label={words().close}
          className="absolute right-1 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full opacity-80 hover:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-current"
          onClick={() => {
            if (editing) return;
            setClosed(true);
            try {
              sessionStorage.setItem(key, "1");
            } catch {
              /* sin almacenamiento: se cierra solo en esta página */
            }
          }}
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

export function Countdown({ d, heading, renderLink, editing }: { d: BlockDataMap["countdown"]; heading: ReactNode; renderLink: RenderLink; editing: boolean }) {
  const target = zonedTime(d.endsAt, d.timeZone);
  const [now, setNow] = useState(() => Date.now());
  const done = target !== null && target <= now;
  useEffect(() => {
    setNow(Date.now());
    if (target === null || target <= Date.now()) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [target]);
  // Al caducar: desaparece o deja el mensaje final. En el editor nunca desaparece (hay que poder cambiarlo)
  if (done && d.afterEnd === "hide" && !editing) return null;
  const r = target === null ? null : remaining(target, now);
  const units: Array<[number, string]> = r ? [[r.days, unitName(r.days, "day")], [r.hours, unitName(r.hours, "hour")], [r.minutes, unitName(r.minutes, "minute")], [r.seconds, unitName(r.seconds, "second")]] : [];
  return (
    <section className="container py-8 text-center md:py-10">
      {heading}
      {target === null ? (
        editing ? <p className="mx-auto max-w-xl rounded-xl border border-dashed border-border p-4 text-sm text-muted-foreground">Elige la fecha y la hora en el panel de la derecha</p> : null
      ) : done ? (
        <p className="text-lg font-semibold">
          {d.endMessage || words().ended}
          {editing && d.afterEnd === "hide" && <span className="block text-sm font-normal text-muted-foreground">(Caducada: en tu web publicada no se muestra)</span>}
        </p>
      ) : (
        <>
          <div role="timer" aria-label={`${words().left}: ${units.slice(0, 3).map(([n, u]) => `${n} ${u}`).join(", ")}`} className="mt-4 flex justify-center gap-2 sm:gap-4">
            {units.map(([n, label]) => (
              <div key={label} className="min-w-[4.25rem] rounded-xl border border-border bg-background px-2 py-3 sm:min-w-24" aria-hidden="true">
                <span className="block text-2xl font-bold tabular-nums sm:text-4xl">{String(n).padStart(2, "0")}</span>
                <span className="block text-xs text-muted-foreground">{label}</span>
              </div>
            ))}
          </div>
          {d.buttonLabel && d.buttonUrl && <div className="mt-5">{renderLink(d.buttonUrl, d.buttonLabel, buttonVariants({ size: "lg" }))}</div>}
        </>
      )}
    </section>
  );
}

export function Podcast({ d }: { d: BlockDataMap["podcast"] }) {
  const episodes = d.episodes.filter((e) => e.audioUrl);
  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-5 rounded-2xl border border-border bg-background p-4 sm:flex-row sm:p-6">
      {d.coverUrl && <img {...responsiveImage(d.coverUrl, IMAGE_SIZES.logo)} alt={d.coverAlt} className="aspect-square w-40 shrink-0 self-center rounded-xl object-cover sm:self-start" loading="lazy" decoding="async" />}
      <ol className="min-w-0 flex-1 space-y-4">
        {episodes.map((e, i) => (
          <li key={i} className={cn(i > 0 && "border-t border-border pt-4")}>
            <p className="font-semibold">{e.title}</p>
            {e.text && <p className="mt-0.5 text-sm text-muted-foreground">{e.text}</p>}
            {/* preload="none": el audio no se descarga hasta que alguien pulsa reproducir */}
            <audio controls preload="none" src={e.audioUrl} className="mt-2 w-full" aria-label={e.title || "Audio"}>
              <a href={e.audioUrl}>{words().download}</a>
            </audio>
          </li>
        ))}
      </ol>
    </div>
  );
}

/** Proporciones de las capturas de Pestañas → ancho y alto que se declaran. */
const TAB_IMAGE_RATIOS: Record<string, [number, number]> = { "16-10": [1600, 1000], "16-9": [1600, 900], "3-2": [1500, 1000], "4-3": [1600, 1200], "1-1": [1200, 1200] };

/** Número con color propio: suave en reposo y macizo en la pestaña activa, con el texto que más contraste tenga. */
export function numberStyle(color: string | undefined, active: boolean, color2?: string): { color: string; backgroundColor: string; backgroundImage?: string } | undefined {
  const m = /^#([0-9a-f]{6})$/i.exec(color ?? "");
  const m2 = /^#([0-9a-f]{6})$/i.exec(color2 ?? "");
  if (!m) return undefined;
  // En reposo el número va sobre un fondo suave: se mezcla con el color del texto del tema para que se lea en claro y en oscuro
  if (!active) return { color: `color-mix(in srgb, #${m[1]} 40%, var(--foreground))`, backgroundColor: `#${m[1]}2e` };
  const lum = (hex: string) => {
    const [r, g, b] = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  // Con degradado, el texto se elige sobre la media de los dos colores
  const l = m2 ? (lum(m[1]) + lum(m2[1])) / 2 : lum(m[1]);
  return { color: l > 0.179 ? "#000000" : "#ffffff", backgroundColor: `#${m[1]}`, ...(m2 ? { backgroundImage: `linear-gradient(135deg,#${m[1]},#${m2[1]})` } : {}) };
}

/** Pestañas: nombre, título, descripción, puntos, imagen, etiqueta y enlace por pestaña; arriba o lista lateral con panel. */
const NO_GEO = () => ({});
export function Tabs({ d, renderLink, parts: inner = PLAIN_PARTS, blockId, deepLinks = false, geo = NO_GEO, activeIndex, partIndex, onIndex, looks }: { d: BlockDataMap["tabs"]; renderLink?: RenderLink; parts?: InnerParts; blockId?: string; /** Marcas de «Medidas interiores» (vacías sin ellas) */ geo?: (part: "content" | "pad" | "row" | "actions") => { "data-geo"?: string }; /** Web publicada: lee #ancla, actualiza la dirección y avisa con un evento (no en el editor ni en la vista previa) */ deepLinks?: boolean; /** Editor (053): pestaña en la que se trabaja en el inspector, la de la parte seleccionada y aviso al elegir otra en el lienzo. En la web no se pasan */ activeIndex?: number; partIndex?: number; onIndex?: (index: number) => void; /** Estilos y efectos de partes (`block.partLooks`) */ looks?: PartLooks }) {
  const items = d.items;
  const side = d.layout === "side" || d.layout === "right";
  const numbered = d.numbered === "on";
  const [active, setActive] = useState(() => partIndex ?? activeIndex ?? 0);
  // 053: el lienzo enseña la pestaña que se edita, también con el selector oculto
  useEffect(() => { if (activeIndex !== undefined) setActive(activeIndex); }, [activeIndex]);
  useEffect(() => { if (partIndex !== undefined) setActive(partIndex); }, [partIndex]);
  const id = useId();
  const list = useRef<HTMLDivElement>(null);
  const current = Math.min(active, items.length - 1);
  // ES-038: una acción de la página puede elegir la pestaña, y elegirla a mano avisa a las reglas de «cambio de pestaña»
  const ixTab = useIxTab(blockId, items.length);
  useEffect(() => { if (ixTab.requested !== null) setActive(ixTab.requested); }, [ixTab.requested]);
  // CAP-11: enlace directo por pestaña (ancla propia o derivada del nombre)
  const anchors = effectiveAnchors(items.map((t) => ({ anchor: t.anchor, name: t.label })), d.deepLink === "on");
  const anchorsKey = anchors.join("|");
  useEffect(() => {
    if (!deepLinks) return;
    const fromHash = () => {
      const i = indexForHash(anchors, window.location.hash);
      if (i < 0) return;
      setActive(i);
      ixTab.arrive(i);
      requestAnimationFrame(() => list.current?.scrollIntoView({ block: "start", behavior: "auto" }));
    };
    fromHash();
    window.addEventListener("hashchange", fromHash);
    return () => window.removeEventListener("hashchange", fromHash);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deepLinks, anchorsKey]);
  const choose = (i: number) => {
    setActive(i);
    ixTab.announce(i);
    onIndex?.(i);
    const a = anchors[i];
    if (!deepLinks || !a) return;
    try { window.history.replaceState(null, "", `#${a}`); } catch { /* sin historial */ }
    // Para sincronizar elementos decorativos de la página (maqueta móvil, imagen…): `studio:tab` con la pestaña activa
    window.dispatchEvent(new CustomEvent("studio:tab", { detail: { block: blockId ?? "", anchor: a, index: i } }));
  };
  // 048: tira deslizable en móvil (solo CSS, `tabStripCss`). La lista lateral pasa allí a horizontal, así que con la tira valen los dos ejes de flechas
  const strip = d.mobileSelector === "scroll" && d.selector !== "hide";
  // En esa tira la lista lateral se ve en fila: así se anuncia (en servidor y fuera del móvil, vertical como siempre)
  const stripRow = useStripRow(strip && side);
  // La pestaña elegida queda a la vista dentro de la tira, sin desplazar la página. Si la lista no desborda, no hace nada
  useEffect(() => {
    const el = list.current;
    if (!strip || !el || el.scrollWidth <= el.clientWidth) return;
    const tab = el.querySelectorAll<HTMLElement>('[role="tab"]')[current];
    if (!tab) return;
    const a = tab.getBoundingClientRect(), b = el.getBoundingClientRect();
    if (a.left < b.left) el.scrollLeft -= b.left - a.left;
    else if (a.right > b.right) el.scrollLeft += a.right - b.right;
  }, [strip, current]);
  const onKey = (e: KeyboardEvent) => {
    const next_ = side ? "ArrowDown" : "ArrowRight";
    const prev_ = side ? "ArrowUp" : "ArrowLeft";
    const also = strip && side;
    const to = e.key === next_ || (also && e.key === "ArrowRight") ? current + 1 : e.key === prev_ || (also && e.key === "ArrowLeft") ? current - 1 : e.key === "Home" ? 0 : e.key === "End" ? items.length - 1 : null;
    if (to === null) return;
    e.preventDefault();
    const next = (to + items.length) % items.length;
    choose(next);
    list.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus();
  };
  const num = (i: number) => String(i + 1).padStart(2, "0");
  // 050: tamaño y radio propios del número (px); sin ellos, los de siempre
  const px = (v: string | undefined, min: number, max: number) => {
    const n = v?.trim() ? Number(v.replace(",", ".")) : NaN;
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : undefined;
  };
  const numSize = px(d.numberSize, 20, 96), numRadius = px(d.numberRadius, 0, 48);
  const numberBox = numSize !== undefined || numRadius !== undefined ? { ...(numSize !== undefined ? { width: numSize, height: numSize } : {}), ...(numRadius !== undefined ? { borderRadius: numRadius } : {}) } : undefined;
  const anim = d.transition && d.transition !== "none" ? d.transition : null;
  const animMs = Number(d.transitionMs ?? "300") || 300;
  const hideSelector = d.selector === "hide";
  // ES-039: colores por estado (globales y por pestaña), con selectores que no dependen de las clases del tema
  const stateCss = tabStatesCssFor(id, d.stateColors, items.map((t) => t.stateColors));
  const partCssText = partLookCss(looks, tabsPartSelectors(id, numbered));
  // BE-03: selector oculto por dispositivo y orden por dispositivo: solo CSS (el mismo componente, la pestaña elegida no se reinicia al cambiar de tamaño)
  const devOrder = hasDeviceOrder(d, items);
  const covered = ixTab.altDevices;
  const fbOn = fallbackDevices(d.selector, d.selectorHidden, d.selectorFallback, covered).length > 0;
  const partial = !hideSelector && hiddenDevices(d.selector, d.selectorHidden).length > 0;
  const respCss = tabResponsiveCss({ id, selector: d.selector, selectorHidden: d.selectorHidden, selectorFallback: d.selectorFallback, covered, panelOrder: d.panelOrder, panelOrderTablet: d.panelOrderTablet, panelOrderMobile: d.panelOrderMobile, items: items.map((t) => ({ order: t.order, orderTablet: t.orderTablet, orderMobile: t.orderMobile, side: t.panelLayout === "side" && !!t.imageUrl })) });
  const dp = (k: string) => (devOrder ? { "data-part": k } : {});
  // Con orden por dispositivo, una parte editada va dentro de su caja ordenable: el elemento lleva la clave de sus ajustes
  // (`items.N.campo`) y la caja la del orden. Sin editar, el propio elemento lleva la del orden, como siempre.
  const box = (k: string, key: string, node: ReactNode) => (devOrder && !inner.idle(key) ? <div key={k} {...dp(k)}>{node}</div> : <Fragment key={k}>{node}</Fragment>);
  const own = (k: string, key: string) => (inner.idle(key) ? { ...inner.attrs(key), ...dp(k) } : inner.attrs(key));
  const panel = (raw: BlockDataMap["tabs"]["items"][number], i: number) => {
    const key = (f: string) => `items.${i}.${f}`;
    // Una parte quitada desde el inspector no se pinta (su contenido se conserva)
    const t = { ...raw };
    const txt = (k: string, value: string, as: "h3" | "p", className: string) => {
      const Tag = as;
      return box(k, key(k), inner.plain(key(k)) || (devOrder && inner.idle(key(k))) ? <Tag {...own(k, key(k))} className={className}>{value}</Tag> : inner.text(key(k), value, { as, className, multiline: as === "p" }));
    };
    for (const f of ["title", "text", "bullets", "badge", "imageUrl", "linkLabel"] as const) if (inner.hidden(key(f))) t[f] = "";
    const bullets = (t.bullets ?? "").split(/\n/).map((x) => x.trim()).filter(Boolean);
    const hasRich = !!(t.title || t.imageUrl || bullets.length || t.badge || parseState(t.badgeState) || (t.linkLabel && t.linkUrl));
    const order = tabPartsOrder(t.order || d.panelOrder);
    const customInner = order.join(",") !== TAB_PARTS_DEFAULT || t.panelLayout === "side" || devOrder;
    const inv = t.panelStyle === "brand" || t.panelStyle === "dark";
    const frame = PANEL_FRAME[t.panelStyle ?? "default"] ?? PANEL_FRAME.default;
    // Marco de ventana y margen de la imagen: con ellos, la caja que envuelve es la que se ordena (`data-part`)
    const framed = d.imageFrame === "browser";
    const inset = Math.min(80, Math.max(0, Number(d.imageInset) || 0));
    // 037/038: variantes por densidad en las fotos propias y, con proporción elegida, hueco reservado antes de cargar
    const ratio = TAB_IMAGE_RATIOS[d.imageRatio ?? ""];
    const picture = (attrs: Record<string, unknown>, rounded: boolean) => <img {...attrs} {...responsiveImage(t.imageUrl ?? "", side ? "(max-width: 767px) 100vw, 900px" : "(max-width: 767px) 100vw, 768px")} alt={t.imageAlt ?? ""} {...(t.imageAlt ? {} : { "aria-hidden": true })} {...(ratio ? { width: ratio[0], height: ratio[1], style: { aspectRatio: `${ratio[0]} / ${ratio[1]}` } } : {})} loading="lazy" decoding="async" className={cn("block h-auto w-full bg-muted object-cover", rounded && "rounded-xl")} />;
    const image = () => {
      if (!framed && !inset) return box("image", key("imageUrl"), picture(own("image", key("imageUrl")), customInner));
      const shot = picture(inner.attrs(key("imageUrl")), !framed);
      return (
        <div key="image" {...dp("image")} data-tab-image style={inset ? { padding: inset } : undefined}>
          {framed ? <div data-frame="browser" className="overflow-hidden rounded-xl border border-border bg-card shadow-xl"><WindowBar title={t.frameTitle} dots={d.frameDots} barColor={d.frameBarColor} />{shot}</div> : shot}
        </div>
      );
    };
    const parts: Record<string, ReactNode> = {
      image: t.imageUrl ? image() : null,
      title: t.title ? txt("title", t.title, "h3", cn("font-heading text-xl font-semibold md:text-2xl", !inv && "text-foreground")) : null,
      text: t.text ? txt("text", t.text, "p", cn("whitespace-pre-line", inv ? "opacity-80" : "text-muted-foreground")) : null,
      bullets: bullets.length > 0 ? box("bullets", key("bullets"), (
        <ul {...own("bullets", key("bullets"))} className={cn("flex flex-wrap gap-x-5 gap-y-2 text-sm", !inv && "text-foreground")}>
          {bullets.map((x, j) => (
            <li key={j} className="flex items-center gap-1.5"><Check className="h-4 w-4 shrink-0 text-primary" style={d.bulletColor ? { color: partColorCss(d.bulletColor) } : undefined} aria-hidden="true" />{x}</li>
          ))}
        </ul>
      )) : null,
      badge: t.badge || parseState(t.badgeState) ? box("badge", key("badge"), (
        <div {...own("badge", key("badge"))} className="space-y-3">
          {t.badge && <p>{(inner.plain(key("badge")) ? PLAIN_PARTS : inner).text(key("badge"), t.badge, { as: "span", className: "inline-flex rounded-full border border-primary/40 bg-primary/10 px-3 py-1 text-xs font-semibold text-primary" })}</p>}
          {parseState(t.badgeState) && <p><StatusBadge state={parseState(t.badgeState)!} locale={pageLang()} /></p>}
        </div>
      )) : null,
      link: t.linkLabel && t.linkUrl ? box("link", key("linkLabel"), <div {...own("link", key("linkLabel"))}>{renderLink?.(t.linkUrl, inner.plain(key("linkLabel")) ? t.linkLabel : inner.text(key("linkLabel"), t.linkLabel), "inline-block text-sm font-semibold text-primary underline-offset-4 hover:underline")}</div>) : null,
    };
    const body = (() => {
      if (!customInner) {
        // Orden y diseño de serie: exactamente la estructura de siempre (la imagen a todo el ancho arriba)
        return (
          <>
            {parts.image}
            <div {...geo("pad")} className="space-y-3 p-5 md:p-6">
              {order.filter((k) => k !== "image").map((k) => parts[k])}
            </div>
          </>
        );
      }
      if (t.panelLayout === "side" && t.imageUrl) {
        const imageFirst = order.indexOf("image") <= order.indexOf("text");
        const rest = order.filter((k) => k !== "image").map((k) => parts[k]);
        return (
          <div {...geo("pad")} className="grid items-center gap-5 p-5 md:grid-cols-2 md:p-6">
            <div {...(devOrder ? { "data-side": "image" } : {})} className={cn(!devOrder && !imageFirst && "md:order-2")}>{parts.image}</div>
            <div {...(devOrder ? { "data-side": "rest" } : {})} className={devOrder ? "flex flex-col gap-3" : "space-y-3"}>{rest}</div>
          </div>
        );
      }
      return <div {...geo("pad")} className={cn(devOrder ? "flex flex-col gap-3" : "space-y-3", "p-5 md:p-6")}>{order.map((k) => parts[k])}</div>;
    })();
    return (
      <div
        key={i}
        role="tabpanel"
        id={`${id}-p${i}`}
        {...(hideSelector ? { "aria-label": t.label || `${words().tab} ${i + 1}` } : { "aria-labelledby": `${id}-t${i}` })}
        hidden={i !== current}
        tabIndex={0}
        data-tab-anim={anim ?? undefined}
        style={anim ? { animationDuration: `${animMs}ms` } : undefined}
        {...(!hasRich ? { "data-tab-box": i, ...geo("pad") } : {})}
        className={cn(side ? "min-w-0" : "py-5", !hasRich && "whitespace-pre-line text-muted-foreground")}
      >
        {hasRich ? (
          <div data-tab-box={i} className={cn("overflow-hidden", frame)}>{body}</div>
        ) : (
          t.text && (inner.plain(key("text")) ? t.text : inner.text(key("text"), t.text, { as: "div", multiline: true }))
        )}
      </div>
    );
  };
  const fallback = fbOn ? (
    <select
      data-tabs-fb=""
      aria-label={words().pickTab}
      value={current}
      onChange={(e) => choose(Number(e.target.value))}
      className="mb-3 min-h-11 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {items.map((t, i) => <option key={i} value={i}>{t.label || `${words().tab} ${i + 1}`}</option>)}
    </select>
  ) : null;
  // Estilo del selector (solo en horizontal): «píldoras» y «segmentado» sustituyen al subrayado
  const chip = !side && (d.selectorStyle === "pills" || d.selectorStyle === "segmented") ? d.selectorStyle : null;
  const barColor = !side && d.selectorBarColor ? d.selectorBarColor : undefined;
  const align = d.selectorAlign === "center" ? "mx-auto justify-center" : d.selectorAlign === "end" ? "ml-auto justify-end" : "";
  const chipList = chip === "pills" ? cn("flex w-fit max-w-full flex-wrap gap-2", barColor && "rounded-full p-1.5", align) : cn("flex w-fit max-w-full flex-wrap gap-1 rounded-xl p-1", !barColor && "bg-muted", align);
  const chipTab = (on: boolean) => chip === "pills"
    ? cn("min-h-11 rounded-full border px-4 py-2 text-sm font-semibold transition-colors", on ? "border-primary bg-primary text-primary-foreground" : "border-border text-muted-foreground hover:text-foreground")
    : cn("min-h-11 rounded-lg px-4 py-2 text-sm font-semibold transition-colors", on ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground");
  const tablist = hideSelector ? null : (
    <div
      ref={list}
      {...(partial ? { "data-tabs-list": "" } : {})}
      data-anchors={anchors.filter(Boolean).join(" ") || undefined}
      role="tablist"
      {...geo("actions")}
      aria-orientation={side && !stripRow ? "vertical" : "horizontal"}
      className={chip ? chipList : cn(side ? "flex flex-col gap-3" : "flex flex-wrap gap-1 border-b border-border", !side && d.selectorAlign === "center" && "justify-center", !side && d.selectorAlign === "end" && "justify-end", d.layout === "bottom" && "border-b-0 border-t border-border", d.layout === "right" && "md:order-2")}
      {...(barColor ? { style: { backgroundColor: barColor }, "data-tabs-bar": "" } : {})}
      onKeyDown={onKey}
    >
      {items.map((t, i) => {
        const on = i === current;
        return (
          <button
            key={i}
            type="button"
            role="tab"
            data-typo-trigger=""
            {...geo("row")}
            id={`${id}-t${i}`}
            aria-controls={`${id}-p${i}`}
            aria-selected={on}
            tabIndex={on ? 0 : -1}
            onClick={() => choose(i)}
            className={cn(
              "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              chip
                ? cn(chipTab(on), d.activeMark === "arrow" && "inline-flex items-center gap-2")
                : side
                ? cn("flex min-h-14 w-full items-center gap-3 rounded-2xl border px-4 py-3 text-left font-heading text-base font-semibold transition-colors", on ? "border-primary bg-primary/10 text-foreground shadow-sm" : "border-border bg-card/40 text-muted-foreground hover:text-foreground")
                : cn("min-h-11 border-b-2 px-4 py-2 text-sm font-semibold focus-visible:ring-inset", d.activeMark === "arrow" && "inline-flex items-center gap-2", d.layout === "bottom" && "border-b-0 border-t-2", on ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"),
            )}
          >
            {numbered && <span className={cn("inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-sm font-bold", on ? "bg-primary text-primary-foreground" : "bg-muted text-foreground")} style={numberBox ? { ...numberBox, ...numberStyle(t.numberColor, on, t.numberColor2) } : numberStyle(t.numberColor, on, t.numberColor2)}>{num(i)}</span>}
            <span {...inner.attrs(`items.${i}.label`)} className={cn("min-w-0 flex-1", inner.hidden(`items.${i}.label`) && "sr-only")}>{t.label || `${words().tab} ${i + 1}`}</span>
            {parseState(t.badgeState) && <StatusBadge state={parseState(t.badgeState)!} locale={pageLang()} compact />}
            {d.activeMark === "arrow" && <ArrowRight className={cn("h-4 w-4 shrink-0", !on && "invisible")} aria-hidden="true" />}
          </button>
        );
      })}
    </div>
  );
  return (
    <div data-tabs={id} {...geo("content")} className={cn("mx-auto", side ? "max-w-6xl" : "max-w-3xl")}>
      {anim && <style>{TAB_ANIM_CSS}</style>}
      {stateCss && <style>{stateCss}</style>}
      {partCssText && <style>{partCssText}</style>}
      {respCss && <style>{respCss}</style>}
      {strip && <style>{tabStripCss(id)}</style>}
      {fallback}
      <div {...(partial ? { "data-tabs-wrap": "" } : {})} {...(side && !hideSelector && geo("content")["data-geo"] ? { "data-geo-side": d.layout === "right" ? "right" : "left" } : {})} className={cn(side && !hideSelector && "grid items-start gap-6 md:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:gap-10", side && !hideSelector && d.layout === "right" && "md:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]")}>
        {d.layout === "bottom" ? <div className="min-w-0">{items.map(panel)}</div> : tablist}
        {/* En el móvil el panel de la pestaña elegida queda justo debajo de la lista */}
        {d.layout === "bottom" ? tablist : <div className={cn("min-w-0", d.layout === "right" && !hideSelector && "md:order-1")}>{items.map(panel)}</div>}
      </div>
    </div>
  );
}

/** ES-039: CSS de los colores por estado. Globales sobre todas las pestañas y, después, los de cada pestaña (ganan por orden y por especificidad). */
function tabStatesCssFor(id: string, global: string | undefined, perTab: Array<string | undefined>): string {
  const scope = `:root [data-tabs="${id}"]`;
  const parts: string[] = [];
  const g = tabStatesCss(global, (p) => (p === "s" ? `${scope} [role=tab]` : `${scope} [data-tab-box]`));
  if (g) parts.push(g);
  perTab.forEach((v, i) => {
    const c = tabStatesCss(v, (p) => (p === "s" ? `${scope} [id="${id}-t${i}"]` : `${scope} [data-tab-box="${i}"]`));
    if (c) parts.push(c);
  });
  return parts.join("");
}
/** ES-039: partes del interior de una pestaña en el orden pedido (las que falten, al final; nada desconocido). */
function tabPartsOrder(v: string | undefined): string[] {
  const all = TAB_PARTS.map((p) => p.value as string);
  const given = (v ?? "").split(",").filter((x, i, a) => all.includes(x) && a.indexOf(x) === i);
  return [...given, ...all.filter((x) => !given.includes(x))];
}
const PANEL_FRAME: Record<string, string> = {
  default: "rounded-2xl border border-border bg-card/60 text-card-foreground shadow-sm",
  soft: "rounded-2xl border border-border bg-muted text-foreground shadow-sm",
  brand: "rounded-2xl border border-primary bg-primary text-primary-foreground shadow-sm",
  dark: "rounded-2xl border border-transparent bg-neutral-900 text-white shadow-sm",
  plain: "text-foreground",
};
/** Transición entre contenidos (solo con movimiento permitido): el panel que se muestra entra con el efecto elegido. */
const TAB_ANIM_CSS = "@media (prefers-reduced-motion:no-preference){@keyframes studio-tab-fade{from{opacity:0}to{opacity:1}}@keyframes studio-tab-slide{from{opacity:0;transform:translateX(16px)}to{opacity:1;transform:none}}@keyframes studio-tab-zoom{from{opacity:0;transform:scale(.97)}to{opacity:1;transform:none}}[data-tab-anim=fade]{animation:studio-tab-fade both}[data-tab-anim=slide]{animation:studio-tab-slide both}[data-tab-anim=zoom]{animation:studio-tab-zoom both}}";

export function Timeline({ items }: { items: BlockDataMap["timeline"]["items"] }) {
  return (
    <ol className="mx-auto max-w-2xl border-l-2 border-primary/30 pl-6">
      {items.map((it, i) => (
        <li key={i} className="relative pb-7 last:pb-0">
          <span className="absolute -left-[31px] top-1.5 h-3 w-3 rounded-full bg-primary" aria-hidden="true" />
          {it.date && <p className="text-sm font-semibold text-primary">{it.date}</p>}
          <p className="font-semibold">{it.title}</p>
          {it.text && <p className="whitespace-pre-line text-muted-foreground">{it.text}</p>}
        </li>
      ))}
    </ol>
  );
}

/** «sí», «x» o «✓» pintan una marca; «no» o «-», una raya; lo demás, el texto tal cual. */
function Cell({ value }: { value: string }) {
  const v = value.trim().toLowerCase();
  if (["sí", "si", "x", "✓", "ja", "yes"].includes(v))
    return (
      <>
        <Check className="mx-auto h-5 w-5 text-primary" aria-hidden="true" />
        <span className="sr-only">{words().yes}</span>
      </>
    );
  if (["no", "-", "–", "nein"].includes(v))
    return (
      <>
        <Minus className="mx-auto h-5 w-5 text-muted-foreground" aria-hidden="true" />
        <span className="sr-only">{words().no}</span>
      </>
    );
  return <>{value}</>;
}

export function Comparison({ d }: { d: BlockDataMap["comparison"] }) {
  const plans = [d.plan1, d.plan2, d.plan3].map((name, i) => ({ name, key: (["a", "b", "c"] as const)[i] })).filter((p) => p.name);
  return (
    // La tabla desborda dentro de su caja, nunca la página; con foco, se desplaza con el teclado
    <div className="mx-auto max-w-4xl overflow-x-auto rounded-xl border border-border" tabIndex={0} role="group" aria-label={d.title || "Comparativa"}>
      <table className="w-full min-w-[20rem] border-collapse text-sm">
        <thead>
          <tr className="bg-muted">
            <th scope="col" className="p-3 text-left"><span className="sr-only">{words().feature}</span></th>
            {plans.map((p) => (
              <th key={p.key} scope="col" className="p-3 text-center font-semibold">{p.name}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {d.rows.map((r, i) => (
            <tr key={i} className="border-t border-border">
              <th scope="row" className="p-3 text-left font-medium">{r.feature}</th>
              {plans.map((p) => (
                <td key={p.key} className="p-3 text-center"><Cell value={r[p.key]} /></td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
