/**
 * Elephant Studio: ajustes por dispositivo en el inspector.
 *   - «Por dispositivo»: tamaño e interlineado del texto, alineación, espaciado y altura de la vista activa, con lo que
 *     se hereda, lo personalizado, «Restablecer» y «Aplicar a todos».
 *   - «Encuadre»: la foto entera, un punto focal arrastrable y lo que quedará visible en la vista activa.
 */
import { createContext, useContext, useEffect, useRef, useState } from "react";
import { Monitor, Smartphone, Tablet } from "lucide-react";
import ImageUploader from "@/components/ImageUploader";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { useStudioText } from "@/components/admin/studio/useStudioText";
import { siteRelativeFileUrl } from "@shared/imageUpload";
import { SECTION_LAYOUTS, SPANS_RE, sectionColumnCount, type Device, type PageBlock, type SectionDeviceConfig, type SectionLayout } from "@shared/pageBlocks";
import { resolveSectionDevice, setSectionDevice } from "@shared/studio/sectionDevices";
import { valueOrigin, widthRange, type ValueOrigin } from "@shared/studio/responsiveAv";
import {
  applyToAll, effectiveValue, ownValue, propsFor, setDeviceValue, visibleArea, DEVICE_VALUES, isOverflowOk, setOverflowOk,
  type DeviceProp, type Framing, type Point,
} from "@shared/studio/responsive";

/** La vista activa del lienzo: a ella se aplican los ajustes. */
export const StudioDeviceContext = createContext<Device>("desktop");
/** Dispositivo de un panel: arranca en el elegido arriba y lo sigue cuando cambia; se puede mirar otro sin tocar el lienzo. */
export function useFollowedDevice(): [Device, (d: Device) => void] {
  const studio = useContext(StudioDeviceContext);
  const [own, setOwn] = useState<{ studio: Device; device: Device }>({ studio, device: studio });
  if (own.studio !== studio) setOwn({ studio, device: studio });
  return [own.studio !== studio ? studio : own.device, (device: Device) => setOwn({ studio, device })];
}

const SCOPE: Record<Device, string> = { desktop: "Solo escritorio", tablet: "Solo tableta", mobile: "Solo móvil" };
const ICON = { desktop: Monitor, tablet: Tablet, mobile: Smartphone };
const PROP_LABEL: Record<DeviceProp, string> = {
  headingSize: "Tamaño de los títulos", headingLeading: "Interlineado de los títulos", textSize: "Tamaño del texto", textLeading: "Interlineado del texto",
  align: "Alineación", padTop: "Espacio interior arriba", padBottom: "Espacio interior abajo", height: "Altura de la portada",
};
const SIZE: Record<string, string> = { auto: "El de serie", s: "Pequeño", m: "Mediano", l: "Grande", xl: "Muy grande" };
const LEADING: Record<string, string> = { auto: "El de serie", tight: "Ajustado", normal: "Normal", relaxed: "Amplio" };
const ALIGN: Record<string, string> = { auto: "La de serie", left: "Izquierda", center: "Centro", right: "Derecha" };
const SPACE: Record<string, string> = { "0": "Ninguno", s: "Pequeño", m: "Medio", l: "Grande", xl: "Muy grande" };
const HEIGHT: Record<string, string> = { auto: "La de serie", s: "Baja", m: "Media", l: "Alta", full: "Pantalla completa" };
const VALUE_LABEL: Record<DeviceProp, Record<string, string>> = {
  headingSize: SIZE, textSize: SIZE, headingLeading: LEADING, textLeading: LEADING, align: ALIGN, padTop: SPACE, padBottom: SPACE, height: HEIGHT,
};

export function ScopeBadge({ device }: { device: Device }) {
  const tx = useStudioText();
  const Icon = ICON[device];
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-primary/15 px-2 py-0.5 text-xs font-semibold text-foreground">
      <Icon className="h-3 w-3" aria-hidden /> {tx(SCOPE[device])}
    </span>
  );
}

const linkClass = "text-xs font-medium text-primary underline-offset-2 hover:underline disabled:cursor-not-allowed disabled:opacity-40 disabled:no-underline";

const DEVICE_NAME: Record<Device, string> = { desktop: "escritorio", tablet: "tableta", mobile: "móvil" };

/** ES-047: de dónde viene el valor de la vista activa y en qué otros dispositivos hay ajustes propios. */
function OriginNote({ origin, device }: { origin: ValueOrigin; device: Device }) {
  const tx = useStudioText();
  const dev = tx(DEVICE_NAME[device]);
  const text = origin.source === "own" ? tx("Valor propio de {dispositivo}", { dispositivo: dev })
    : origin.source === "legacyMobile" ? tx("Heredado del ajuste móvil anterior de la página")
    : origin.source === "base" ? tx("Heredado de la base (todos los tamaños)")
    : tx("De serie: sin ajuste en ningún tamaño");
  const others = origin.ownIn.filter((d) => d !== device);
  return (
    <p className="text-xs text-muted-foreground" data-origin={origin.source}>
      {text}
      {others.length > 0 && ` · ${tx("También propio en {lista}", { lista: others.map((d) => tx(DEVICE_NAME[d])).join(", ") })}`}
    </p>
  );
}

function Actions({ custom, onReset, onAll }: { custom: boolean; onReset: () => void; onAll?: () => void }) {
  const tx = useStudioText();
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <span className={cn("text-xs", custom ? "font-semibold text-foreground" : "text-muted-foreground")}>{custom ? tx("Personalizado") : tx("Heredado")}</span>
      <button type="button" className={linkClass} disabled={!custom} onClick={onReset}>{tx("Restablecer")}</button>
      {onAll && <button type="button" className={linkClass} onClick={onAll}>{tx("Aplicar a todos")}</button>}
    </div>
  );
}

const SECTION_LAYOUT_LABELS: Record<string, string> = {
  "1": "Una", "1-1": "Dos iguales", "1-2": "Estrecha y ancha", "2-1": "Ancha y estrecha", "2-3": "Dos y tres quintos",
  "1-1-1": "Tres iguales", "1-2-1": "Tres, la central ancha", "1-1-1-1": "Cuatro iguales", "1-1-1-1-1": "Cinco iguales", "1-1-1-1-1-1": "Seis iguales", "1-1-1-1-1-1-1": "Siete iguales", "1-1-1-1-1-1-1-1": "Ocho iguales",
};
const ORDER_LABEL = { natural: "En su orden", reverse: "Al revés (la última primero)" } as const;

/**
 * Reparto y orden de las columnas de una sección en la vista activa. El escritorio es la base («Columnas», más abajo);
 * tableta y móvil la heredan hasta que se personalizan, y «Restablecer» devuelve la herencia.
 */
function SectionDeviceLayout({ block, update, device }: { block: Extract<PageBlock, { type: "section" }>; update: (fn: (b: PageBlock) => PageBlock, coalesceKey?: string) => void; device: Device }) {
  const tx = useStudioText();
  // Los hooks van ANTES de cualquier return: cambiar de dispositivo no puede cambiar su número
  const [badSpans, setBadSpans] = useState(false);
  if (device === "desktop") {
    return <p className="text-xs leading-relaxed text-muted-foreground" data-section-device="desktop">{tx("En el escritorio se usa el reparto base («Columnas», más abajo). Cambia a tableta o móvil para darles el suyo.")}</p>;
  }
  const r = resolveSectionDevice(block.data, device);
  const count = block.data.columns.length;
  const layouts = SECTION_LAYOUTS.filter((l) => sectionColumnCount(l) <= count || l === r.layout);
  const patch = (p: SectionDeviceConfig, key: string) => update((b) => (b.type === "section" ? ({ ...b, data: setSectionDevice(b.data, device, p) } as PageBlock) : b), `${block.id}:${device}:${key}`);
  return (
    <div className="space-y-3" data-section-device={device}>
      <div className="space-y-1" data-device-prop="sectionLayout">
        <span className="text-sm font-medium">{tx("Reparto de las columnas")}</span>
        <Select value={r.layout} onValueChange={(v) => patch({ layout: v as SectionLayout }, "layout")}>
          <SelectTrigger className="h-9" aria-label={`${tx("Reparto de las columnas")} · ${tx(SCOPE[device])}`}><SelectValue /></SelectTrigger>
          <SelectContent>{layouts.map((l) => <SelectItem key={l} value={l}>{tx(SECTION_LAYOUT_LABELS[l])}</SelectItem>)}</SelectContent>
        </Select>
        <Actions custom={r.ownLayout} onReset={() => patch({ layout: undefined }, "layout")} />
      </div>
      <div className="space-y-1" data-device-prop="sectionSpans">
        <span className="text-sm font-medium">{tx("Rejilla de 12 con filas")}</span>
        <Input
          className="h-9 font-mono text-xs"
          defaultValue={block.data.devices?.[device]?.spans ?? ""}
          key={`${block.id}:${device}:${block.data.devices?.[device]?.spans ?? ""}`}
          placeholder={count > 0 ? Array.from({ length: count }, () => Math.max(1, Math.floor(12 / count))).join("-") : "4-4-4"}
          aria-label={`${tx("Rejilla de 12 con filas")} · ${tx(SCOPE[device])}`}
          aria-invalid={badSpans || undefined}
          onChange={() => setBadSpans(false)}
          onBlur={(e) => {
            const v = e.target.value.trim();
            // Vacío: quita la rejilla propia. Válido: la guarda. Con una errata NO se toca lo guardado: se avisa y se recupera el valor
            if (!v) { setBadSpans(false); patch({ spans: undefined }, "spans"); return; }
            if (SPANS_RE.test(v) && v.split("-").length === count) { setBadSpans(false); patch({ spans: v }, "spans"); return; }
            setBadSpans(true);
            e.target.value = block.data.devices?.[device]?.spans ?? "";
          }}
        />
        {badSpans && <p role="alert" className="text-xs text-destructive">{tx("Rejilla no válida: usa {n} números del 1 al 12 separados por guion. Se ha conservado la anterior.", { n: count })}</p>}
        <Actions custom={r.ownSpans} onReset={() => patch({ spans: undefined }, "spans")} />
        <p className="text-xs text-muted-foreground">{tx("Un número por columna (de 1 a 12), separados por guion: 4-4-4 son tres iguales; 6-6-12 dos arriba y una debajo a todo el ancho. Si la suma pasa de 12, la columna salta de fila. Vacío: se usa el reparto de arriba.")}</p>
      </div>
      <div className="space-y-1" data-device-prop="sectionOrder">
        <span className="text-sm font-medium">{tx("Orden de las columnas")}</span>
        <Select value={r.order} onValueChange={(v) => patch({ order: v as "natural" | "reverse" }, "order")}>
          <SelectTrigger className="h-9" aria-label={`${tx("Orden de las columnas")} · ${tx(SCOPE[device])}`}><SelectValue /></SelectTrigger>
          <SelectContent>{(["natural", "reverse"] as const).map((o) => <SelectItem key={o} value={o}>{tx(ORDER_LABEL[o])}</SelectItem>)}</SelectContent>
        </Select>
        <Actions custom={r.ownOrder} onReset={() => patch({ order: undefined }, "order")} />
        <p className="text-xs text-muted-foreground">{tx("El orden cambia también el de lectura y el del teclado, no solo lo que se ve.")}</p>
      </div>
    </div>
  );
}

export function DeviceDesign({ block, update }: { block: PageBlock; update: (fn: (b: PageBlock) => PageBlock, coalesceKey?: string) => void }) {
  const tx = useStudioText();
  const device = useContext(StudioDeviceContext);
  return (
    <section className="space-y-3 rounded-lg border border-primary/40 bg-primary/5 p-3" aria-label={tx("Por dispositivo")}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{tx("Por dispositivo")}</h3>
        <ScopeBadge device={device} />
      </div>
      <p className="text-xs leading-relaxed text-muted-foreground">{tx("Cambia la vista (arriba) para ajustar otro tamaño. Lo que no personalices hereda el valor base.")}</p>
      {block.type === "section" && <SectionDeviceLayout block={block} update={update} device={device} />}
      {propsFor(block.type).map((prop) => {
        const value = effectiveValue(block, prop, device);
        const half = value.endsWith("-half");
        const options = half ? [...DEVICE_VALUES[prop], value] : DEVICE_VALUES[prop];
        const label = (v: string) => (v.endsWith("-half") ? tx("{valor} (la mitad)", { valor: tx(VALUE_LABEL[prop][v.replace("-half", "")] ?? v) }) : tx(VALUE_LABEL[prop][v] ?? v));
        return (
          <div key={prop} className="space-y-1" data-device-prop={prop}>
            <span className="text-sm font-medium">{tx(PROP_LABEL[prop])}</span>
            <Select value={value} onValueChange={(v) => update((b) => setDeviceValue(b, prop, device, v), `${block.id}:${device}:${prop}`)}>
              <SelectTrigger className="h-9" aria-label={`${tx(PROP_LABEL[prop])} · ${tx(SCOPE[device])}`}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {options.map((v) => (
                  <SelectItem key={v} value={v}>{label(v)}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <OriginNote origin={valueOrigin(block, prop, device)} device={device} />
            <Actions
              custom={ownValue(block, prop, device) !== undefined}
              onReset={() => update((b) => setDeviceValue(b, prop, device, undefined))}
              onAll={() => update((b) => applyToAll(b, prop, value))}
            />
          </div>
        );
      })}
      <RangeNote device={device} />
      <label className="flex items-start gap-2 border-t border-border pt-2 text-xs" data-overflow-ok>
        <input type="checkbox" className="mt-0.5" checked={isOverflowOk(block)} onChange={(e) => update((b) => setOverflowOk(b, e.target.checked), `${block.id}:overflowOk`)} />
        <span><span className="font-medium text-foreground">{tx("Desborde intencionado")}</span><br /><span className="text-muted-foreground">{tx("Márcalo si este bloque se sale del ancho a propósito (cinta, carrusel propio…): el aviso de desbordes lo mostrará como intencionado y no como error.")}</span></span>
      </label>
      <p className="border-t border-border pt-2 text-xs leading-relaxed text-muted-foreground">{tx("Todavía iguales en los tres tamaños: fondo y capa, tipo y color de letra, caja, separación entre bloques, animación, reparto en columnas y las opciones propias de cada módulo.")}</p>
    </section>
  );
}

/** Qué dispositivo y qué rango de anchos corresponde a la vista activa (los cortes de la web son fijos: 767 y 1023). */
function RangeNote({ device }: { device: Device }) {
  const tx = useStudioText();
  const r = widthRange(device === "mobile" ? 390 : device === "tablet" ? 800 : 1280);
  const rango = r.to === null ? tx("desde {a} px", { a: r.from }) : r.from === 0 ? tx("hasta {b} px", { b: r.to }) : tx("de {a} a {b} px", { a: r.from, b: r.to });
  return <p className="text-xs text-muted-foreground" data-device-range>{tx("Los ajustes de {dispositivo} se aplican {rango}.", { dispositivo: tx(DEVICE_NAME[device]), rango })}</p>;
}

// ─── Encuadre ────────────────────────────────────────────────────────────────

/** Tamaño de la caja de la foto en el lienzo (la vista activa): de ahí sale lo que quedará visible. */
function useCanvasBox(blockId: string, frame: number, device: Device): { w: number; h: number } | null {
  const [box, setBox] = useState<{ w: number; h: number } | null>(null);
  useEffect(() => {
    const read = () => {
      for (const f of Array.from(document.querySelectorAll("iframe"))) {
        const el = f.contentDocument?.querySelector<HTMLElement>(`[data-studio-block="${blockId}"] [data-qs-frame="${frame}"]`);
        if (el && el.offsetWidth && el.offsetHeight) {
          setBox((cur) => (cur && cur.w === el.offsetWidth && cur.h === el.offsetHeight ? cur : { w: el.offsetWidth, h: el.offsetHeight }));
          return;
        }
      }
    };
    setBox(null);
    read();
    const t = setInterval(read, 500);
    return () => clearInterval(t);
  }, [blockId, frame, device]);
  return box;
}

export function FramingField({
  blockId, frame, imageUrl, mobileImageUrl, framing, legacy, onChange, onMobileImage,
}: {
  blockId: string;
  /** Número de la foto dentro del bloque (la diapositiva) */
  frame: number;
  imageUrl: string;
  mobileImageUrl?: string;
  framing: Framing | undefined;
  /** Encuadre que ya tenía la foto: el que se hereda */
  legacy: Point;
  onChange: (framing: Framing | undefined) => void;
  /** Portada e Imagen: elegir otra foto para el móvil (la presentación ya tiene su campo) */
  onMobileImage?: (url: string) => void;
}) {
  const tx = useStudioText();
  const device = useContext(StudioDeviceContext);
  const box = useCanvasBox(blockId, frame, device);
  const [natural, setNatural] = useState({ w: 0, h: 0 });
  const stage = useRef<HTMLDivElement>(null);
  const src = device === "mobile" && mobileImageUrl ? mobileImageUrl : imageUrl;
  const own = framing?.[device];
  const point = own ?? legacy;

  const put = (p: Point) => onChange({ ...framing, [device]: { x: Math.min(100, Math.max(0, Math.round(p.x))), y: Math.min(100, Math.max(0, Math.round(p.y))) } });
  const fromEvent = (e: React.PointerEvent) => {
    const r = stage.current!.getBoundingClientRect();
    put({ x: ((e.clientX - r.left) / r.width) * 100, y: ((e.clientY - r.top) / r.height) * 100 });
  };
  const area = box ? visibleArea(natural, box, point) : null;
  const whole = !!area && area.width > 0.995 && area.height > 0.995;

  return (
    <div className="space-y-2 rounded-lg border border-border p-2.5" data-framing={frame}>
      {imageUrl && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm font-medium">{tx("Encuadre")}</span>
            <ScopeBadge device={device} />
          </div>
          <div
            ref={stage}
            className="relative cursor-crosshair touch-none select-none overflow-hidden rounded-md"
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              fromEvent(e);
            }}
            onPointerMove={(e) => e.buttons === 1 && fromEvent(e)}
          >
            <img src={src} alt="" aria-hidden="true" draggable={false} className="block h-auto w-full" onLoad={(e) => setNatural({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })} />
            {area && !whole && (
              <div
                aria-hidden
                data-visible-area
                className="pointer-events-none absolute border-2 border-white shadow-[0_0_0_999px_rgba(0,0,0,0.55)]"
                style={{ left: `${area.left * 100}%`, top: `${area.top * 100}%`, width: `${area.width * 100}%`, height: `${area.height * 100}%` }}
              />
            )}
            <button
              type="button"
              aria-label={tx("Punto focal: {x} % horizontal y {y} % vertical. Muévelo con las flechas.", { x: point.x, y: point.y })}
              className="absolute h-6 w-6 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-primary shadow-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              style={{ left: `${point.x}%`, top: `${point.y}%` }}
              onKeyDown={(e) => {
                const step = e.shiftKey ? 10 : 1;
                const d: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
                if (!d[e.key]) return;
                e.preventDefault();
                e.stopPropagation();
                put({ x: point.x + d[e.key][0], y: point.y + d[e.key][1] });
              }}
            />
          </div>
          {box && (
            <div className="space-y-1">
              <span className="text-xs text-muted-foreground">{whole ? tx("En este tamaño la foto se ve entera. Para recortarla, elige una proporción.") : tx("Así quedará visible:")}</span>
              {!whole && (
                <div className="overflow-hidden rounded-md border border-border" style={{ aspectRatio: `${box.w} / ${box.h}`, width: box.w >= box.h ? "100%" : `${Math.max(40, (box.w / box.h) * 100)}%` }}>
                  <img src={src} alt="" aria-hidden="true" data-framing-preview className="h-full w-full object-cover" style={{ objectPosition: `${point.x}% ${point.y}%` }} />
                </div>
              )}
            </div>
          )}
          <Actions
            custom={!!own}
            onReset={() => {
              const next = { ...framing };
              delete next[device];
              onChange(Object.keys(next).length ? next : undefined);
            }}
            onAll={() => onChange({ desktop: point, tablet: point, mobile: point })}
          />
        </>
      )}
      {onMobileImage && (
        <ImageUploader label={tx("Imagen para móvil (opcional)")} value={mobileImageUrl ?? ""} onChange={(url) => onMobileImage(siteRelativeFileUrl(url))} />
      )}
    </div>
  );
}
