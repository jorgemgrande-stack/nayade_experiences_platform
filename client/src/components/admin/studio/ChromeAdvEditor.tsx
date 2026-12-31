/**
 * Elephant Studio ES-044 › Cabecera y pie › «Navegación avanzada»: medidas exactas por dispositivo, comportamiento al
 * desplazar, logotipo, menús, menú móvil, submenús, elemento destacado, sección activa y pie, sin escribir JSON ni CSS.
 * Se guarda dentro del ajuste que ya existe (`studio_site_ui`, apartado `chrome`); el servidor lo sanea al guardar
 * (shared/studio/chromeAdvanced.ts). Campo vacío = el valor de siempre.
 */
import { useMemo, useState } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { LinkPicker, type LinkTarget } from "@/components/admin/pageBuilder/BlockEditors";
import { Segmented } from "@/components/admin/studio/Inspector";
import { useStudioText } from "@/components/admin/studio/useStudioText";
import { PART_TOKENS } from "@shared/studio/parts";
import { CHROME_RANGES, DEVICE_KEYS, type DeviceKey } from "@shared/studio/chromeAdvanced";

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);
const getAt = (o: unknown, path: string[]): unknown => path.reduce<unknown>((a, k) => (isObj(a) ? a[k] : undefined), o);

/** Escribe un valor en una ruta (copia nueva) y poda lo vacío para no guardar ajustes que no cambian nada. */
function setAt(o: Obj, path: string[], v: unknown): Obj {
  const [k, ...rest] = path;
  const next: Obj = { ...o };
  const val = rest.length ? setAt(isObj(o[k]) ? (o[k] as Obj) : {}, rest, v) : v;
  if (val === "" || val === undefined || val === null || (isObj(val) && Object.keys(val).length === 0)) delete next[k];
  else next[k] = val;
  return next;
}

const DEVICE_LABEL: Record<DeviceKey, string> = { desktop: "Ordenador", tablet: "Tableta", mobile: "Móvil" };
const TOKEN_LABEL: Record<string, string> = { primary: "Color principal", secondary: "Color secundario", accent: "Acento", foreground: "Texto", "muted-foreground": "Texto atenuado", background: "Fondo", card: "Fondo de tarjeta", border: "Borde" };
const SHADOW_OPTIONS = [{ value: "", label: "De serie" }, { value: "none", label: "Sin sombra" }, { value: "s", label: "Suave" }, { value: "m", label: "Media" }, { value: "l", label: "Marcada" }];

export function ChromeAdvEditor({ value, onChange, targets }: { value: string; onChange: (json: string) => void; targets: LinkTarget[] }) {
  const tx = useStudioText();
  const [dev, setDev] = useState<DeviceKey>("desktop");
  const raw = useMemo<Obj>(() => { try { const v = value ? JSON.parse(value) : {}; return isObj(v) ? v : {}; } catch { return {}; } }, [value]);
  const chrome: Obj = isObj(raw.chrome) ? raw.chrome : {};
  const set = (path: string[], v: unknown) => {
    const nextChrome = setAt(chrome, path, v);
    const next = { ...raw };
    if (Object.keys(nextChrome).length) next.chrome = nextChrome; else delete next.chrome;
    onChange(JSON.stringify(next));
  };
  const at = (...path: string[]) => getAt(chrome, path);
  const str = (...path: string[]) => (typeof at(...path) === "string" ? (at(...path) as string) : "");

  const seg = (label: string, path: string[], options: ReadonlyArray<{ value: string; label: string }>, fallback = "", suffix = "") => (
    <Segmented label={tx(label) + suffix} value={str(...path) || fallback} options={options} onChange={(v) => set(path, v === fallback ? "" : v)} />
  );
  const flag = (label: string, path: string[], onValue = true) => (
    <div className="flex items-center justify-between gap-3">
      <Label className="font-normal">{tx(label)}</Label>
      <Switch checked={onValue ? at(...path) === true : at(...path) !== false} onCheckedChange={(x) => set(path, onValue ? (x ? true : "") : (x ? "" : false))} aria-label={tx(label)} />
    </div>
  );
  const numField = (id: string, label: string, path: string[], range: readonly [number, number], unit = "px", suffix = "") => {
    const cur = at(...path);
    return (
      <div className="space-y-1">
        <Label htmlFor={id} className="text-xs">{tx(label)}{suffix} ({unit})</Label>
        <Input id={id} type="number" inputMode="numeric" min={range[0]} max={range[1]} value={typeof cur === "number" ? cur : ""} placeholder={tx("De serie")} onChange={(e) => set(path, e.target.value === "" ? "" : Number(e.target.value))} />
        <p className="text-xs text-muted-foreground">{tx("Entre {min} y {max}", { min: range[0], max: range[1] })}</p>
      </div>
    );
  };
  const perDev = (id: string, label: string, field: string[], range: readonly [number, number]) => numField(`${id}-${dev}`, label, [...field, dev], range, "px", ` · ${tx(DEVICE_LABEL[dev])}`);
  const colorField = (id: string, label: string, path: string[]) => (
    <div className="space-y-1">
      <Label htmlFor={id} className="text-xs">{tx(label)}</Label>
      <select id={id} className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm" value={PART_TOKENS.includes(str(...path) as never) ? str(...path) : ""} onChange={(e) => set(path, e.target.value)}>
        <option value="">{tx("De serie")}</option>
        {PART_TOKENS.map((t) => <option key={t} value={t}>{tx(TOKEN_LABEL[t])}</option>)}
      </select>
    </div>
  );
  const section = (id: string, title: string, children: React.ReactNode, hint?: string) => (
    <details className="rounded-lg border border-border p-3" aria-labelledby={id}>
      <summary id={id} className="cursor-pointer text-xs font-medium">{tx(title)}</summary>
      <div className="mt-3 space-y-3">
        {hint && <p className="text-xs text-muted-foreground">{tx(hint)}</p>}
        {children}
      </div>
    </details>
  );
  const devPicker = (
    <Segmented label={tx("Dispositivo")} value={dev} options={DEVICE_KEYS.map((d) => ({ value: d, label: DEVICE_LABEL[d] }))} onChange={(v) => setDev(v as DeviceKey)} />
  );
  const R = CHROME_RANGES;

  return (
    <section className="space-y-3 border-t border-border pt-6" aria-labelledby="chrome-adv">
      <h3 id="chrome-adv" className="text-sm font-semibold">{tx("Navegación avanzada")}</h3>
      <p className="text-xs text-muted-foreground">{tx("Medidas exactas, comportamiento al desplazar, menú móvil, submenús y pie. Todo vacío = tu web se ve como hasta ahora. Se aplica a todas las páginas.")}</p>

      {section("adv-medidas", "Cabecera: medidas por dispositivo", (
        <>
          {devPicker}
          <div className="grid grid-cols-2 gap-3">
            {perDev("adv-h", "Altura", ["header", "height"], R.height)}
            {perDev("adv-px", "Relleno lateral", ["header", "padX"], R.padX)}
            {perDev("adv-py", "Relleno vertical", ["header", "padY"], R.padY)}
            {perDev("adv-mw", "Ancho máximo", ["header", "maxWidth"], R.maxWidth)}
            {perDev("adv-lh", "Altura del logotipo", ["header", "logoHeight"], R.logoHeight)}
            {numField("adv-gap", "Separación entre elementos", ["header", "gap"], R.gap)}
          </div>
          {seg("Posición del logotipo", ["header", "logoPos"], [{ value: "left", label: "Izquierda" }, { value: "center", label: "Centro" }], "left")}
          {seg("Alineación del menú", ["header", "navAlign"], [{ value: "", label: "De serie" }, { value: "left", label: "Izquierda" }, { value: "center", label: "Centro" }, { value: "right", label: "Derecha" }])}
          <p className="text-xs text-muted-foreground">{tx("La posición del logotipo y la alineación se aplican a la cabecera clásica; la cabecera centrada ya lleva el logotipo al centro.")}</p>
        </>
      ))}

      {section("adv-scroll", "Cabecera: al desplazar la página", (
        <>
          {seg("Comportamiento", ["header", "scroll"], [{ value: "fixed", label: "Fija" }, { value: "hide", label: "Se oculta al bajar" }, { value: "shrink", label: "Se reduce" }], "fixed")}
          {numField("adv-after", "Cambiar tras desplazar", ["header", "after"], R.after)}
          {str("header", "scroll") === "shrink" && numField("adv-shrink", "Altura reducida", ["header", "shrinkHeight"], R.shrinkHeight)}
          {colorField("adv-scrolled-bg", "Fondo tras desplazar", ["header", "scrolledBg"])}
          {flag("Transparente arriba del todo", ["header", "transparentTop"])}
          {at("header", "transparentTop") === true && flag("El contenido sube por debajo de la cabecera (portada)", ["header", "overlap"])}
          <p className="text-xs text-muted-foreground">{tx("Con «Se oculta al bajar», la cabecera reaparece al subir, al abrir el menú o al navegar con el teclado.")}</p>
        </>
      ))}

      {section("adv-movil", "Menú móvil (hamburguesa)", (
        <>
          {seg("Pasar al menú móvil por debajo de", ["header", "mobile", "breakpoint"], [{ value: "1024", label: "1024 px" }, { value: "1280", label: "1280 px" }, { value: "1536", label: "1536 px" }, { value: "all", label: "Siempre" }], "1024")}
          {seg("Cómo se abre", ["header", "mobile", "panel"], [{ value: "dropdown", label: "Desplegable" }, { value: "side", label: "Panel lateral" }, { value: "full", label: "Pantalla completa" }], "dropdown")}
          <div className="grid grid-cols-2 gap-3">
            {colorField("adv-m-bg", "Fondo del menú móvil", ["header", "mobile", "bg"])}
            {colorField("adv-m-text", "Texto del menú móvil", ["header", "mobile", "text"])}
          </div>
        </>
      ))}

      {section("adv-sub", "Submenús", (
        <>
          {seg("Se abren con", ["header", "submenu", "open"], [{ value: "hover", label: "Ratón encima" }, { value: "click", label: "Clic" }], "hover")}
          {seg("Estilo", ["header", "submenu", "style"], [{ value: "card", label: "Tarjeta" }, { value: "flat", label: "Plano" }, { value: "wide", label: "Ancho" }], "card")}
          <div className="grid grid-cols-2 gap-3">
            {colorField("adv-s-bg", "Fondo del submenú", ["header", "submenu", "bg"])}
            {colorField("adv-s-text", "Texto del submenú", ["header", "submenu", "text"])}
          </div>
        </>
      ))}

      {section("adv-dest", "Elemento destacado y sección activa", (
        <>
          <p className="text-xs font-medium">{tx("Elemento del menú que se ve como botón de acción")}</p>
          <LinkPicker value={str("header", "featured", "url")} onChange={(url) => set(["header", "featured", "url"], url)} targets={targets} />
          {seg("Estilo del botón", ["header", "featured", "style"], [{ value: "solid", label: "Relleno" }, { value: "outline", label: "Borde" }, { value: "soft", label: "Suave" }], "solid")}
          <div className="grid grid-cols-2 gap-3">
            {colorField("adv-f-bg", "Color del botón", ["header", "featured", "bg"])}
            {colorField("adv-f-text", "Color del texto del botón", ["header", "featured", "text"])}
          </div>
          {flag("Resaltar la página actual", ["header", "active", "page"])}
          {flag("Resaltar la sección que se está viendo", ["header", "active", "section"])}
          {seg("Resaltado", ["header", "active", "style"], [{ value: "underline", label: "Subrayado" }, { value: "pill", label: "Píldora" }, { value: "color", label: "Color" }], "underline")}
          {colorField("adv-a-color", "Color del resaltado", ["header", "active", "color"])}
        </>
      ), "El elemento destacado es el del menú cuya dirección elijas aquí. Los enlaces a secciones de la misma página se desplazan con suavidad sin quedar bajo la cabecera.")}

      {section("adv-hstyle", "Estilo de la cabecera", (
        <div className="grid grid-cols-2 gap-3">
          {colorField("adv-h-bg", "Fondo", ["header", "bg"])}
          {colorField("adv-h-text", "Texto", ["header", "text"])}
          {colorField("adv-h-border", "Borde inferior", ["header", "border"])}
          <div className="col-span-2">{seg("Sombra", ["header", "shadow"], SHADOW_OPTIONS)}</div>
        </div>
      ))}

      {section("adv-pie", "Pie: columnas, barra inferior y redes", (
        <>
          {devPicker}
          <div className="grid grid-cols-2 gap-3">{numField(`adv-cols-${dev}`, "Columnas", ["footer", "columns", dev], R.columns, tx("por fila"), ` · ${tx(DEVICE_LABEL[dev])}`)}</div>
          {seg("Orden de las columnas", ["footer", "order", dev], [{ value: "normal", label: "Normal" }, { value: "reverse", label: "Invertido" }, { value: "firstLast", label: "La primera al final" }], "normal", ` · ${tx(DEVICE_LABEL[dev])}`)}
          {seg("Anchos", ["footer", "widths"], [{ value: "equal", label: "Iguales" }, { value: "first", label: "Primera ancha" }, { value: "last", label: "Última ancha" }], "equal")}
          {seg("Barra inferior (legales)", ["footer", "bottomAlign"], [{ value: "between", label: "Repartida" }, { value: "left", label: "Izquierda" }, { value: "center", label: "Centro" }, { value: "right", label: "Derecha" }], "between")}
          {flag("Línea sobre la barra inferior", ["footer", "bottomBorder"], false)}
          {seg("Iconos de redes sociales", ["footer", "social", "shape"], [{ value: "round", label: "Redondos" }, { value: "square", label: "Cuadrados" }, { value: "plain", label: "Sin marco" }])}
          {numField("adv-soc", "Tamaño de los iconos", ["footer", "social", "size"], R.socialSize)}
        </>
      ), "Las columnas del pie salen de los menús del pie; aquí solo cambias cuántas se ven por fila, sus anchos y su orden.")}

      {section("adv-fstyle", "Estilo del pie", (
        <div className="grid grid-cols-2 gap-3">
          {colorField("adv-f2-bg", "Fondo", ["footer", "bg"])}
          {colorField("adv-f2-text", "Texto", ["footer", "text"])}
          {colorField("adv-f2-border", "Borde", ["footer", "border"])}
          <div className="col-span-2">{seg("Sombra", ["footer", "shadow"], SHADOW_OPTIONS)}</div>
        </div>
      ))}
    </section>
  );
}
