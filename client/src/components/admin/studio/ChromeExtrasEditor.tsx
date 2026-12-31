/**
 * Elephant Studio ES-044 (cierre) › Cabecera y pie › «Distribución y detalles avanzados»: composición con contenedores, megamenús
 * con contenido libre, orden y posición de las acciones, separadores, iconos propios, dimensiones del logotipo, animación del
 * menú móvil y de los submenús, y cabeceras o pies distintos por página. Mismo ajuste (`studio_site_ui`, apartado `chrome`),
 * mismo saneado del servidor (shared/studio/chromeAdvanced.ts). Campo vacío = el valor de siempre; sin nada, la web no cambia.
 */
import { useMemo, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { trpc } from "@/lib/trpc";
import { LinkPicker, type LinkTarget } from "@/components/admin/pageBuilder/BlockEditors";
import { Segmented } from "@/components/admin/studio/Inspector";
import { useStudioText } from "@/components/admin/studio/useStudioText";
import { FEATURE_ICONS } from "@shared/studio/modules";
import { PART_TOKENS } from "@shared/studio/parts";
import {
  ACTION_KEYS, ACTION_LABELS, CHROME_ICONS_MAX, CHROME_MEGA_MAX, CHROME_PAGES_MAX, CHROME_RANGES, DEVICE_KEYS, normalizeChromeMatch, type DeviceKey,
} from "@shared/studio/chromeAdvanced";

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);
const getAt = (o: unknown, path: string[]): unknown => path.reduce<unknown>((a, k) => (Array.isArray(a) ? a[Number(k)] : isObj(a) ? a[k] : undefined), o);

/** Escribe un valor en una ruta (copia nueva; admite posiciones de lista) y poda lo vacío de los objetos para no guardar ajustes que no cambian nada. */
function setAny(o: unknown, path: string[], v: unknown): unknown {
  const [k, ...rest] = path;
  const inList = Array.isArray(o) || (!isObj(o) && /^\d+$/.test(k));
  const cur = Array.isArray(o) ? o[Number(k)] : isObj(o) ? o[k] : undefined;
  const child = rest.length ? setAny(cur, rest, v) : v;
  if (inList) {
    const list = Array.isArray(o) ? [...o] : [];
    list[Number(k)] = child;
    return list;
  }
  const next: Obj = isObj(o) ? { ...o } : {};
  const empty = child === "" || child === undefined || child === null || (isObj(child) && Object.keys(child).length === 0) || (Array.isArray(child) && child.length === 0);
  if (empty) delete next[k];
  else next[k] = child;
  return next;
}

const DEVICE_LABEL: Record<DeviceKey, string> = { desktop: "Ordenador", tablet: "Tableta", mobile: "Móvil" };
const TOKEN_LABEL: Record<string, string> = { primary: "Color principal", secondary: "Color secundario", accent: "Acento", foreground: "Texto", "muted-foreground": "Texto atenuado", background: "Fondo", card: "Fondo de tarjeta", border: "Borde" };
const VSEP_LABEL: Record<string, string> = { afterLogo: "Tras el logotipo", navItems: "Entre los elementos del menú", beforeActions: "Antes de las acciones", actionItems: "Entre las acciones" };
const HSEP_LABEL: Record<string, string> = { top: "Filete superior de la cabecera", bottom: "Filete inferior de la cabecera", panelItems: "Entre los elementos del menú móvil" };

export function ChromeExtrasEditor({ value, onChange, targets }: { value: string; onChange: (json: string) => void; targets: LinkTarget[] }) {
  const tx = useStudioText();
  const [dev, setDev] = useState<DeviceKey>("desktop");
  const globals = trpc.studioGlobalBlocks.list.useQuery(undefined, { staleTime: 30_000, retry: false });
  const raw = useMemo<Obj>(() => { try { const v = value ? JSON.parse(value) : {}; return isObj(v) ? v : {}; } catch { return {}; } }, [value]);
  const chrome: Obj = isObj(raw.chrome) ? raw.chrome : {};
  const set = (path: string[], v: unknown) => {
    const nextChrome = setAny(chrome, path, v) as Obj;
    const next = { ...raw };
    if (Object.keys(nextChrome).length) next.chrome = nextChrome; else delete next.chrome;
    onChange(JSON.stringify(next));
  };
  const at = (...path: string[]) => getAt(chrome, path);
  const str = (...path: string[]) => (typeof at(...path) === "string" ? (at(...path) as string) : "");
  const list = (...path: string[]): Obj[] => { const v = at(...path); return Array.isArray(v) ? v.filter(isObj) : []; };

  const seg = (label: string, path: string[], options: ReadonlyArray<{ value: string; label: string }>, fallback = "") => (
    <Segmented label={tx(label)} value={str(...path) || fallback} options={options} onChange={(v) => set(path, v === fallback ? "" : v)} />
  );
  const flag = (label: string, path: string[]) => (
    <div className="flex items-center justify-between gap-3">
      <Label className="font-normal">{tx(label)}</Label>
      <Switch checked={at(...path) === true} onCheckedChange={(x) => set(path, x ? true : "")} aria-label={tx(label)} />
    </div>
  );
  const numField = (id: string, label: string, path: string[], range: readonly [number, number], unit = "px") => {
    const cur = at(...path);
    return (
      <div className="space-y-1">
        <Label htmlFor={id} className="text-xs">{tx(label)} ({unit})</Label>
        <Input id={id} type="number" inputMode="numeric" min={range[0]} max={range[1]} value={typeof cur === "number" ? cur : ""} placeholder={tx("De serie")} onChange={(e) => set(path, e.target.value === "" ? "" : Number(e.target.value))} />
        <p className="text-xs text-muted-foreground">{tx("Entre {min} y {max}", { min: range[0], max: range[1] })}</p>
      </div>
    );
  };
  const colorField = (id: string, label: string, path: string[]) => (
    <div className="space-y-1">
      <Label htmlFor={id} className="text-xs">{tx(label)}</Label>
      <select id={id} className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm" value={PART_TOKENS.includes(str(...path) as never) ? str(...path) : ""} onChange={(e) => set(path, e.target.value)}>
        <option value="">{tx("De serie")}</option>
        {PART_TOKENS.map((t) => <option key={t} value={t}>{tx(TOKEN_LABEL[t])}</option>)}
      </select>
    </div>
  );
  /** Elige un bloque global (el que se diseñó libremente con contenedores en «Bloques globales»). */
  const globalSelect = (id: string, label: string, path: string[]) => (
    <div className="space-y-1">
      <Label htmlFor={id} className="text-xs">{tx(label)}</Label>
      <select id={id} className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm" value={str(...path)} onChange={(e) => set(path, e.target.value)}>
        <option value="">{tx("Ninguno (estructura de serie)")}</option>
        {(globals.data ?? []).filter((g) => g.status === "published").map((g) => <option key={g.key} value={g.key}>{g.name}</option>)}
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
  const devPicker = <Segmented label={tx("Dispositivo")} value={dev} options={DEVICE_KEYS.map((d) => ({ value: d, label: tx(DEVICE_LABEL[d]) }))} onChange={(v) => setDev(v as DeviceKey)} />;
  const toggleIn = (path: string[], slot: string) => {
    const cur = (at(...path) as string[] | undefined) ?? [];
    set(path, cur.includes(slot) ? cur.filter((x) => x !== slot) : [...cur, slot]);
  };
  const checks = (path: string[], slots: readonly string[], labels: Record<string, string>) => (
    <div className="space-y-1.5">
      {slots.map((s) => (
        <label key={s} className="flex items-center gap-2 text-xs">
          <input type="checkbox" className="h-4 w-4 accent-[var(--primary)]" checked={((at(...path) as string[] | undefined) ?? []).includes(s)} onChange={() => toggleIn(path, s)} />
          {tx(labels[s])}
        </label>
      ))}
    </div>
  );
  const R = CHROME_RANGES;
  const icons = list("header", "icons");
  const megas = list("header", "mega");
  const pages = list("pages");

  return (
    <section className="space-y-3 border-t border-border pt-6" aria-labelledby="chrome-extras">
      <h3 id="chrome-extras" className="text-sm font-semibold">{tx("Distribución y detalles avanzados")}</h3>
      <p className="text-xs text-muted-foreground">{tx("Diseña la cabecera y el pie con contenedores, abre megamenús con contenido libre, ordena las acciones, añade separadores e iconos propios y elige otra cabecera para cada página. Todo vacío = tu web se ve como hasta ahora.")}</p>

      {section("ext-compose", "Distribución libre con contenedores", (
        <>
          {globalSelect("ext-hc", "Cabecera diseñada en Bloques globales", ["header", "compose", "globalKey"])}
          {seg("La cabecera diseñada", ["header", "compose", "mode"], [{ value: "replace", label: tx("Sustituye a la de serie") }, { value: "above", label: tx("Va encima") }, { value: "below", label: tx("Va debajo") }], "replace")}
          {globalSelect("ext-fc", "Pie diseñado en Bloques globales", ["footer", "compose", "globalKey"])}
          {seg("El pie diseñado", ["footer", "compose", "mode"], [{ value: "replace", label: tx("Sustituye al de serie") }, { value: "above", label: tx("Va encima") }, { value: "below", label: tx("Va debajo") }], "replace")}
        </>
      ), "Crea en «Bloques globales» un bloque con secciones, columnas, imágenes, botones, iconos y separadores, publícalo y elígelo aquí. Si deja de estar publicado, se vuelve a la estructura de serie.")}

      {section("ext-logo", "Logotipo: anchura y recorte", (
        <>
          {devPicker}
          {numField(`ext-lw-${dev}`, `${tx("Anchura del logotipo")} · ${tx(DEVICE_LABEL[dev])}`, ["header", "logoWidth", dev], R.logoWidth)}
          {seg("Si alto y ancho no encajan", ["header", "logoFit"], [{ value: "", label: tx("De serie") }, { value: "contain", label: tx("Ver entero") }, { value: "cover", label: tx("Recortar") }])}
        </>
      ))}

      {section("ext-actions", "Acciones: orden, posición y visibilidad", (
        <>
          {devPicker}
          {seg("Dónde van las acciones", ["header", "actionsPos"], [{ value: "end", label: tx("Al final") }, { value: "afterLogo", label: tx("Tras el logotipo") }, { value: "start", label: tx("Al principio") }], "end")}
          {numField("ext-gap-a", "Separación entre acciones", ["header", "gapActions"], R.gap)}
          <ul className="space-y-2">
            {ACTION_KEYS.map((k) => (
              <li key={k} className="grid grid-cols-[1fr_5.5rem_auto] items-center gap-2 rounded-md border border-border p-2">
                <span className="text-xs font-medium">{tx(ACTION_LABELS[k])}</span>
                <Input aria-label={`${tx("Orden")}: ${tx(ACTION_LABELS[k])} (${tx(DEVICE_LABEL[dev])})`} type="number" min={R.order[0]} max={R.order[1]} placeholder={tx("Orden")} value={typeof at("header", "actions", k, "order", dev) === "number" ? (at("header", "actions", k, "order", dev) as number) : ""} onChange={(e) => set(["header", "actions", k, "order", dev], e.target.value === "" ? "" : Number(e.target.value))} />
                <label className="flex items-center gap-1.5 text-xs">
                  <Switch checked={at("header", "actions", k, "hidden", dev) === true} onCheckedChange={(x) => set(["header", "actions", k, "hidden", dev], x ? true : "")} aria-label={`${tx("Ocultar")}: ${tx(ACTION_LABELS[k])} (${tx(DEVICE_LABEL[dev])})`} />
                  {tx("Ocultar")}
                </label>
              </li>
            ))}
          </ul>
        </>
      ), "El orden es un número (menor = antes; vacío = el de serie) y vale solo para el dispositivo elegido. Así cada dispositivo puede tener un orden y unas acciones distintas.")}

      {section("ext-sep", "Separadores", (
        <>
          <p className="text-xs font-medium">{tx("Verticales")}</p>
          {checks(["header", "separators", "vertical"], ["afterLogo", "navItems", "beforeActions", "actionItems"], VSEP_LABEL)}
          <p className="text-xs font-medium">{tx("Horizontales")}</p>
          {checks(["header", "separators", "horizontal"], ["top", "bottom", "panelItems"], HSEP_LABEL)}
          <div className="grid grid-cols-2 gap-3">
            {colorField("ext-sep-c", "Color del separador", ["header", "separators", "color"])}
            {numField("ext-sep-t", "Grosor", ["header", "separators", "thickness"], R.sepThickness)}
            {numField("ext-sep-l", "Altura de los verticales", ["header", "separators", "length"], R.sepLength)}
          </div>
          {seg("Trazo", ["header", "separators", "style"], [{ value: "solid", label: tx("Continuo") }, { value: "dashed", label: tx("Guiones") }, { value: "dotted", label: tx("Puntos") }], "solid")}
          <p className="text-xs font-medium">{tx("En el pie")}</p>
          {flag("Separador vertical entre columnas", ["footer", "separators", "vertical"])}
          {flag("Filete superior del pie", ["footer", "separators", "top"])}
          {colorField("ext-fsep-c", "Color del separador del pie", ["footer", "separators", "color"])}
        </>
      ))}

      {section("ext-icons", "Iconos propios", (
        <>
          {icons.map((ic, i) => {
            const target = typeof ic.target === "string" ? ic.target : "";
            const isAction = target.startsWith("action:");
            const p = ["header", "icons", String(i)];
            return (
              <fieldset key={i} className="space-y-2 rounded-md border border-border p-2">
                <legend className="px-1 text-xs font-medium">{tx("Icono {n}", { n: i + 1 })}</legend>
                <Segmented label={tx("Va en")} value={isAction ? "action" : "link"} options={[{ value: "link", label: tx("Un elemento del menú") }, { value: "action", label: tx("Una acción") }]} onChange={(v) => set([...p, "target"], v === "action" ? "action:cta" : "")} />
                {isAction ? (
                  <select aria-label={tx("Acción")} className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm" value={target} onChange={(e) => set([...p, "target"], e.target.value)}>
                    {ACTION_KEYS.map((k) => <option key={k} value={`action:${k}`}>{tx(ACTION_LABELS[k])}</option>)}
                  </select>
                ) : (
                  <LinkPicker value={target} onChange={(url) => set([...p, "target"], url)} targets={targets} />
                )}
                <select aria-label={tx("Icono")} className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm" value={typeof ic.icon === "string" ? ic.icon : ""} onChange={(e) => { set([...p, "icon"], e.target.value); if (e.target.value) set([...p, "svg"], ""); }}>
                  <option value="">{tx("Sin icono de serie")}</option>
                  {FEATURE_ICONS.map((x) => <option key={x.value} value={x.value}>{tx(x.label)}</option>)}
                </select>
                <Label htmlFor={`ext-svg-${i}`} className="text-xs">{tx("O tu propio icono (código SVG)")}</Label>
                <Textarea id={`ext-svg-${i}`} rows={3} value={typeof ic.svg === "string" ? ic.svg : ""} onChange={(e) => set([...p, "svg"], e.target.value)} placeholder="<svg viewBox=&quot;0 0 24 24&quot;>…</svg>" />
                <div className="grid grid-cols-2 items-end gap-3">
                  {numField(`ext-isz-${i}`, "Tamaño", [...p, "size"], R.iconSize)}
                  <div className="space-y-2">
                    {flag("Solo el icono (sin texto visible)", [...p, "only"])}
                    {flag("Después del texto", [...p, "after"])}
                  </div>
                </div>
                <Button type="button" variant="ghost" size="sm" onClick={() => set(["header", "icons"], icons.filter((_, j) => j !== i))}><Trash2 className="mr-1 h-4 w-4" aria-hidden />{tx("Quitar icono")}</Button>
              </fieldset>
            );
          })}
          {icons.length < CHROME_ICONS_MAX && <Button type="button" variant="outline" size="sm" onClick={() => set(["header", "icons"], [...icons, { target: "action:cta", icon: "star" }])}><Plus className="mr-1 h-4 w-4" aria-hidden />{tx("Añadir icono")}</Button>}
        </>
      ), "El SVG propio se sanea al guardar: solo formas de dibujo, sin scripts ni imágenes externas. Con «solo el icono», el texto sigue disponible para lectores de pantalla.")}

      {section("ext-mega", "Megamenús con contenido libre", (
        <>
          {megas.map((m, i) => (
            <fieldset key={i} className="space-y-2 rounded-md border border-border p-2">
              <legend className="px-1 text-xs font-medium">{tx("Megamenú {n}", { n: i + 1 })}</legend>
              <p className="text-xs">{tx("Elemento del menú que lo abre")}</p>
              <LinkPicker value={typeof m.url === "string" ? m.url : ""} onChange={(url) => set(["header", "mega", String(i), "url"], url)} targets={targets} />
              {globalSelect(`ext-mg-${i}`, "Contenido (bloque global publicado)", ["header", "mega", String(i), "globalKey"])}
              {seg("Anchura", ["header", "mega", String(i), "width"], [{ value: "item", label: tx("Ajustada al contenido") }, { value: "container", label: tx("Ancho de la cabecera") }, { value: "full", label: tx("Pantalla completa") }], "item")}
              <Button type="button" variant="ghost" size="sm" onClick={() => set(["header", "mega"], megas.filter((_, j) => j !== i))}><Trash2 className="mr-1 h-4 w-4" aria-hidden />{tx("Quitar megamenú")}</Button>
            </fieldset>
          ))}
          {megas.length < CHROME_MEGA_MAX && <Button type="button" variant="outline" size="sm" onClick={() => set(["header", "mega"], [...megas, { url: "", globalKey: "" }])}><Plus className="mr-1 h-4 w-4" aria-hidden />{tx("Añadir megamenú")}</Button>}
        </>
      ), "El desplegable del elemento elegido muestra, en lugar de la lista de enlaces, el bloque global que diseñes (columnas, imágenes, destacados…). En el móvil se despliega como un acordeón dentro del menú.")}

      {section("ext-anim", "Apertura, cierre y animación de menús", (
        <>
          <p className="text-xs font-medium">{tx("Menú móvil")}</p>
          <div className="grid grid-cols-2 gap-3">
            {numField("ext-m-dur", "Duración de la animación", ["header", "mobile", "duration"], R.mobileMs, "ms")}
          </div>
          {seg("Curva", ["header", "mobile", "easing"], [{ value: "ease", label: tx("Suave") }, { value: "ease-in-out", label: tx("Entrada y salida") }, { value: "linear", label: tx("Lineal") }, { value: "snappy", label: tx("Ágil") }], "ease")}
          {seg("Efecto", ["header", "mobile", "effect"], [{ value: "slide", label: tx("Deslizar") }, { value: "fade", label: tx("Aparecer") }, { value: "none", label: tx("Sin animación") }], "slide")}
          {flag("Cerrar al pulsar fuera del menú", ["header", "mobile", "closeOnOutside"])}
          <div className="flex items-center justify-between gap-3">
            <Label className="font-normal">{tx("Cerrar al elegir un enlace")}</Label>
            <Switch checked={at("header", "mobile", "closeOnLink") !== false} onCheckedChange={(x) => set(["header", "mobile", "closeOnLink"], x ? "" : false)} aria-label={tx("Cerrar al elegir un enlace")} />
          </div>
          <p className="text-xs font-medium">{tx("Submenús de escritorio")}</p>
          <div className="grid grid-cols-2 gap-3">
            {numField("ext-s-dur", "Duración de la animación", ["header", "submenu", "duration"], R.submenuMs, "ms")}
            {numField("ext-s-close", "Espera antes de cerrar", ["header", "submenu", "closeDelay"], R.closeDelay, "ms")}
          </div>
          {seg("Efecto", ["header", "submenu", "effect"], [{ value: "default", label: tx("De serie") }, { value: "fade", label: tx("Aparecer") }, { value: "none", label: tx("Sin animación") }], "default")}
          <p className="text-xs text-muted-foreground">{tx("Con «reducir movimiento» activado en el dispositivo, las animaciones se omiten.")}</p>
        </>
      ))}

      {section("ext-pages", "Cabeceras y pies distintos por página", (
        <>
          {pages.map((pg, i) => {
            const p = ["pages", String(i)];
            const match = typeof pg.match === "string" ? pg.match : "";
            return (
              <fieldset key={i} className="space-y-2 rounded-md border border-border p-2">
                <legend className="px-1 text-xs font-medium">{tx("Página {n}", { n: i + 1 })}</legend>
                <Label htmlFor={`ext-pg-${i}`} className="text-xs">{tx("Dirección (por ejemplo /precios o /blog/*)")}</Label>
                <Input id={`ext-pg-${i}`} value={match} onChange={(e) => set([...p, "match"], e.target.value)} onBlur={(e) => set([...p, "match"], normalizeChromeMatch(e.target.value) || e.target.value.trim())} placeholder="/precios" />
                {match && !normalizeChromeMatch(match) && <p role="alert" className="text-xs text-destructive">{tx("Escribe una ruta que empiece por «/», sin espacios.")}</p>}
                {flag("Ocultar la cabecera en estas páginas", [...p, "header", "hidden"])}
                {flag("Ocultar el pie en estas páginas", [...p, "footer", "hidden"])}
                {flag("Cabecera transparente arriba del todo", [...p, "header", "transparentTop"])}
                {seg("Comportamiento al desplazar", [...p, "header", "scroll"], [{ value: "", label: tx("El general") }, { value: "hide", label: tx("Se oculta al bajar") }, { value: "shrink", label: tx("Se reduce") }])}
                <div className="grid grid-cols-2 gap-3">
                  {numField(`ext-pg-h-${i}`, "Altura (ordenador)", [...p, "header", "height", "desktop"], R.height)}
                  {colorField(`ext-pg-bg-${i}`, "Fondo de la cabecera", [...p, "header", "bg"])}
                  {colorField(`ext-pg-tx-${i}`, "Texto de la cabecera", [...p, "header", "text"])}
                  {colorField(`ext-pg-fb-${i}`, "Fondo del pie", [...p, "footer", "bg"])}
                </div>
                {globalSelect(`ext-pg-c-${i}`, "Cabecera diseñada para estas páginas", [...p, "header", "compose", "globalKey"])}
                {globalSelect(`ext-pg-fc-${i}`, "Pie diseñado para estas páginas", [...p, "footer", "compose", "globalKey"])}
                <Button type="button" variant="ghost" size="sm" onClick={() => set(["pages"], pages.filter((_, j) => j !== i))}><Trash2 className="mr-1 h-4 w-4" aria-hidden />{tx("Quitar página")}</Button>
              </fieldset>
            );
          })}
          {pages.length < CHROME_PAGES_MAX && <Button type="button" variant="outline" size="sm" onClick={() => set(["pages"], [...pages, { match: "/", header: { transparentTop: true } }])}><Plus className="mr-1 h-4 w-4" aria-hidden />{tx("Añadir página")}</Button>}
        </>
      ), "Lo que elijas aquí se aplica sobre los ajustes generales solo en esas páginas (y en las de debajo si acaba en /*). La primera que coincida manda. Las páginas sin regla usan los ajustes generales.")}
    </section>
  );
}
