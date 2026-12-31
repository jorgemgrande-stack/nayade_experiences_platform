/**
 * Elephant Studio: interacciones entre componentes (ES-038). Panel del inspector (pestaña Comportamiento): reglas «cuando pase X, haz Y»
 * y reacciones «cuando el estado sea Z, este componente cambia». Todo se configura aquí, sin código; el mismo modelo lo usa el
 * renderizador publicado y las herramientas para agentes.
 */
import { useState } from "react";
import { NumInput } from "@/components/admin/studio/NumInput";
import { Plus, Trash2 } from "lucide-react";
import ImageUploader from "@/components/ImageUploader";
import { useStudioText } from "@/components/admin/studio/useStudioText";
import { cn } from "@/lib/utils";
import { blockLabel, type PageBlock } from "@shared/pageBlocks";
import { IX_LIMITS, interactionProblems, openKey, selKey, tabKey, visKey, type BlockInteract, type IxAction, type IxActionKind, type IxEvent, type IxReaction, type IxRule } from "@shared/studio/interactions";
import { walk } from "@shared/studio/tree";
import { LinkPicker, type LinkTarget } from "@/components/admin/pageBuilder/BlockEditors";

const field = "h-8 w-full min-w-0 rounded border border-border bg-background px-1.5 text-sm";
const EVENT_LABEL: Record<IxEvent, string> = {
  click: "Al hacer clic", hoverIn: "Al entrar el cursor", hoverOut: "Al salir el cursor", focus: "Al recibir el foco", blur: "Al perder el foco",
  inView: "Al entrar en pantalla", outView: "Al salir de pantalla", scroll: "Al alcanzar una posición de desplazamiento", load: "Al cargar la página",
  delay: "Al transcurrir un tiempo", state: "Al cambiar un estado", hash: "Al navegar a un ancla", change: "Al cambiar una selección",
};
const ACTION_LABEL: Record<IxActionKind, string> = {
  setState: "Activar un estado", toggleState: "Alternar entre dos estados", show: "Mostrar un componente", hide: "Ocultar un componente", toggle: "Alternar visibilidad",
  scrollTo: "Desplazarse hasta un componente", navigate: "Ir a una página o dirección", openModal: "Abrir una ventana emergente", closeModal: "Cerrar la ventana abierta", selectTab: "Seleccionar una pestaña", reset: "Restablecer el estado inicial",
  openPanel: "Abrir un panel (apartado de acordeón)", closePanel: "Cerrar un panel (apartado de acordeón)", togglePanel: "Abrir o cerrar un panel (apartado de acordeón)",
  playAnim: "Ejecutar una animación", pauseAnim: "Pausar una animación", resumeAnim: "Reanudar una animación", select: "Marcar o desmarcar como seleccionado",
};
const PANEL_KINDS = ["openPanel", "closePanel", "togglePanel"] as const;
const ANIM_KINDS = ["playAnim", "pauseAnim", "resumeAnim"] as const;

/** Copia de `obj` con el valor de `path` puesto (o quitado si es undefined), sin dejar objetos vacíos. */
function setIn(obj: Record<string, unknown> | undefined, path: string[], value: unknown): Record<string, unknown> | undefined {
  const [head, ...rest] = path;
  const out: Record<string, unknown> = { ...(obj ?? {}) };
  const next = rest.length ? setIn(out[head] as Record<string, unknown> | undefined, rest, value) : value;
  if (next === undefined) delete out[head]; else out[head] = next;
  return Object.keys(out).length ? out : undefined;
}
const getIn = (obj: unknown, path: string[]): unknown => path.reduce<unknown>((o, k) => (o && typeof o === "object" ? (o as Record<string, unknown>)[k] : undefined), obj);
const POS_DEVICES = ["desktop", "tablet", "mobile"] as const;
/** Estados visuales que una reacción puede cambiar: el normal y los del motor de estilos (cursor, pulsado, foco, deshabilitado). */
const LOOK_STATE_LABEL: Record<string, string> = { base: "Normal", hover: "Al pasar el cursor", active: "Activo (pulsado)", focus: "Con foco", disabled: "Deshabilitado" };
const BOX_UNITS = ["px", "%", "rem", "em", "vw", "vh"] as const;
const DEVICE_LABEL = { desktop: "Escritorio", tablet: "Tableta", mobile: "Móvil" } as const;

const textOf = (b: PageBlock): string => {
  const d = b.data as unknown as Record<string, unknown>;
  const t = [d.title, d.label, d.heading, d.text].find((v) => typeof v === "string" && v.trim());
  return typeof t === "string" ? t.replace(/<[^>]+>/g, "").trim().slice(0, 28) : "";
};

/** Nombre legible de un campo de contenido; los desconocidos se muestran tal cual. */
const FIELD_LABEL: Record<string, string> = { title: "Titular", subtitle: "Subtítulo", eyebrow: "Antetítulo", text: "Texto", html: "Texto con formato", body: "Cuerpo", description: "Descripción", label: "Etiqueta", heading: "Titular", imageUrl: "Imagen", image: "Imagen", src: "Imagen o archivo", url: "Enlace", buttonLabel: "Texto del botón", caption: "Pie de imagen", alt: "Texto alternativo" };
const fieldLabel = (k: string, t: (s: string) => string): string => (FIELD_LABEL[k] ? t(FIELD_LABEL[k]) : k);

export function InteractionsEditor({ block, blocks, update, targets = [] }: { block: PageBlock; blocks: PageBlock[]; targets?: LinkTarget[]; update: (fn: (b: PageBlock) => PageBlock, coalesceKey?: string) => void }) {
  const tx = useStudioText();
  const [lookState, setLookState] = useState<Record<number, string>>({});
  const cur: BlockInteract = block.interact ?? {};
  const rules = cur.on ?? [];
  const react = cur.react ?? [];

  const all: Array<{ id: string; label: string; type: string; anim: boolean }> = [];
  const keys = new Set<string>();
  const modals: Array<{ slug: string; title: string }> = [];
  walk(blocks, ({ block: b }) => {
    if (b.type === "tabs" || b.type === "carousel") keys.add(tabKey(b.id));
    if (b.type === "accordion") keys.add(openKey(b.id));
    for (const r of b.interact?.on ?? []) for (const a of r.do) if (a.kind === "select" && a.target) keys.add(selKey(a.target));
    all.push({ id: b.id, type: b.type, anim: !!b.anim, label: `${b.label || tx(blockLabel(b.type))}${textOf(b) ? ` · ${textOf(b)}` : ""}` });
    if (b.type === "modal") modals.push({ slug: b.data.slug, title: b.data.title });
    for (const r of b.interact?.on ?? []) for (const a of r.do) if (a.key) keys.add(a.key);
    for (const r of b.interact?.react ?? []) if (!r.key.includes(":")) keys.add(r.key);
  });
  keys.add(selKey(block.id));
  const problems = interactionProblems(blocks).filter((p) => p.blockId === block.id);

  const write = (next: BlockInteract, key: string) =>
    update((b) => {
      const { interact: _old, ...rest } = b as PageBlock & { interact?: unknown };
      const clean: BlockInteract = {};
      if (next.on?.length) clean.on = next.on;
      if (next.react?.length) clean.react = next.react;
      if (next.startHidden) clean.startHidden = true;
      return (Object.keys(clean).length ? { ...rest, interact: clean } : rest) as PageBlock;
    }, `${block.id}:interact:${key}`);

  const setRule = (i: number, p: Partial<IxRule>) => write({ ...cur, on: rules.map((r, j) => (j === i ? { ...r, ...p } : r)) }, `r${i}`);
  const setAction = (i: number, k: number, p: Partial<IxAction>) => setRule(i, { do: rules[i].do.map((a, j) => (j === k ? { ...a, ...p } : a)) });
  const newAction = (kind: IxActionKind): IxAction => ({ kind, ...(kind === "setState" || kind === "toggleState" ? { key: "seleccion", value: "1" } : kind === "show" || kind === "hide" || kind === "toggle" || kind === "scrollTo" || kind === "selectTab" ? { target: all.find((x) => x.id !== block.id)?.id ?? block.id } : kind === "openPanel" || kind === "closePanel" || kind === "togglePanel" ? { target: all.find((x) => x.type === "accordion")?.id ?? block.id } : kind === "playAnim" || kind === "pauseAnim" || kind === "resumeAnim" ? { target: all.find((x) => x.anim)?.id ?? block.id } : kind === "select" ? { target: block.id, value: "toggle" } : {}) });
  const addRule = () => {
    const fresh: IxRule = { id: `r${Date.now().toString(36)}`, on: "click", do: [newAction("setState")] };
    write({ ...cur, on: [...rules, fresh].slice(0, IX_LIMITS.rules) }, "addRule");
  };
  const setReact = (i: number, p: Partial<IxReaction>) => write({ ...cur, react: react.map((r, j) => (j === i ? { ...r, ...p } : r)) }, `x${i}`);

  const data = block.data as unknown as Record<string, unknown>;
  const editable = Object.keys(data).filter((k) => typeof data[k] === "string" && !/^(type|id|align|anchor)$/.test(k));

  const targetSelect = (value: string | undefined, onChange: (v: string) => void, label: string, only?: (x: (typeof all)[number]) => boolean) => (
    <select aria-label={label} value={value ?? ""} onChange={(e) => onChange(e.target.value)} className={field}>
      {!all.some((x) => x.id === value) && <option value={value ?? ""}>{tx("(componente que ya no existe)")}</option>}
      {all.filter((x) => !only || only(x) || x.id === value).map((x) => <option key={x.id} value={x.id}>{x.id === block.id ? `${tx("Este componente")} · ${x.label}` : x.label}</option>)}
    </select>
  );

  // Atajos de estado: seleccionado, pestaña activa, apartados abiertos o cerrados
  const stateShortcuts = (onPick: (key: string, is: string) => void) => (
    <select aria-label={tx("Atajo de estado")} value="" onChange={(e) => { const [k, v] = e.target.value.split("|"); if (k) onPick(k, v ?? ""); }} className={field}>
      <option value="">{tx("Atajos: seleccionado, pestaña, apartado…")}</option>
      <option value={`${selKey(block.id)}|1`}>{tx("Este componente está seleccionado")}</option>
      {all.filter((x) => x.type === "tabs" || x.type === "carousel").map((x) => <option key={`t${x.id}`} value={`${tabKey(x.id)}|0`}>{`${tx("La primera pestaña está activa")}: ${x.label}`}</option>)}
      {all.filter((x) => x.type === "accordion").flatMap((x) => [
        <option key={`o${x.id}`} value={`${openKey(x.id)}|0`}>{`${tx("El primer apartado está abierto")}: ${x.label}`}</option>,
        <option key={`c${x.id}`} value={`${openKey(x.id)}|`}>{`${tx("Todos los apartados están cerrados")}: ${x.label}`}</option>,
      ])}
    </select>
  );

  return (
    <section className="space-y-3 rounded-lg border border-border bg-card p-3" aria-label={tx("Interacciones")} data-studio-interactions>
      <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{tx("Interacciones")}</h3>
      <p className="text-xs leading-relaxed text-muted-foreground">{tx("Haz que este componente reaccione a lo que pasa en la página, sin recargarla. Funcionan en la web y en la Vista previa; en el lienzo de edición no se ejecutan.")}</p>
      <datalist id="ix-keys">{Array.from(keys).map((k) => <option key={k} value={k} />)}</datalist>

      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={!!cur.startHidden} onChange={(e) => write({ ...cur, startHidden: e.target.checked }, "hidden")} />
        {tx("Empieza oculto (hasta que una acción lo muestre)")}
      </label>

      <h4 className="text-sm font-medium">{tx("Cuando…")}</h4>
      {rules.map((r, i) => (
        <fieldset key={r.id} className="space-y-2 rounded-md border border-border p-2" data-ix-rule={i}>
          <legend className="px-1 text-xs font-medium">{tx("Regla")} {i + 1}</legend>
          <div className="flex items-center gap-1">
            <select aria-label={tx("Evento")} value={r.on} onChange={(e) => setRule(i, { on: e.target.value as IxEvent })} className={field}>
              {(Object.keys(EVENT_LABEL) as IxEvent[]).map((ev) => <option key={ev} value={ev}>{tx(EVENT_LABEL[ev])}</option>)}
            </select>
            <button type="button" aria-label={tx("Quitar regla")} onClick={() => write({ ...cur, on: rules.filter((_, j) => j !== i) }, `delRule${i}`)} className="rounded p-1 hover:bg-muted"><Trash2 className="h-4 w-4" aria-hidden /></button>
          </div>
          {r.on === "delay" && <label className="flex items-center gap-2 text-xs">{tx("Milisegundos")}<input type="number" min={0} max={IX_LIMITS.delayMax} step={100} value={r.ms ?? 1000} onChange={(e) => setRule(i, { ms: Number(e.target.value) })} className={field} /></label>}
          {r.on === "scroll" && <label className="flex items-center gap-2 text-xs">{tx("Píxeles desde arriba")}<NumInput min={0} step={50} value={r.at ?? 300} onCommit={(e) => setRule(i, { at: Number(e.target.value) })} className={field} /></label>}
          {r.on === "hash" && <label className="flex items-center gap-2 text-xs">{tx("Ancla")}<input type="text" value={r.anchor ?? ""} onChange={(e) => setRule(i, { anchor: e.target.value.replace(/^#/, "") })} className={field} /></label>}
          {r.on === "change" && (
            <div className="grid grid-cols-2 gap-1">
              <input aria-label={tx("Solo si el valor elegido es")} placeholder={tx("Cualquier valor")} value={r.is ?? ""} maxLength={60} onChange={(e) => setRule(i, { is: e.target.value || undefined })} className={field} />
              <input list="ix-keys" aria-label={tx("Guardar el valor en el estado")} placeholder={tx("Guardar en un estado")} value={r.key ?? ""} maxLength={40} onChange={(e) => setRule(i, { key: e.target.value || undefined })} className={field} />
            </div>
          )}
          {r.on === "state" && (
            <div className="grid grid-cols-2 gap-1">
              <input list="ix-keys" aria-label={tx("Estado")} placeholder={tx("Estado")} value={r.key ?? ""} onChange={(e) => setRule(i, { key: e.target.value })} className={field} />
              <input aria-label={tx("Valor")} placeholder={tx("Valor")} value={r.is ?? ""} onChange={(e) => setRule(i, { is: e.target.value })} className={field} />
              <div className="col-span-2">{stateShortcuts((key, is) => setRule(i, { key, is }))}</div>
            </div>
          )}
          <p className="text-xs font-medium text-muted-foreground">{tx("…haz esto")}{r.do.length > 1 && (
            <select aria-label={tx("Orden de las acciones")} value={r.mode ?? "parallel"} onChange={(e) => setRule(i, { mode: e.target.value as "parallel" | "sequence" })} className="ml-2 h-6 rounded border border-border bg-background px-1 text-xs">
              <option value="parallel">{tx("a la vez")}</option><option value="sequence">{tx("una tras otra")}</option>
            </select>)}</p>
          {r.do.map((a, k) => (
            <div key={k} className="space-y-1 rounded bg-muted/50 p-1.5" data-ix-action={k}>
              <div className="flex items-center gap-1">
                <select aria-label={tx("Acción")} value={a.kind} onChange={(e) => setRule(i, { do: r.do.map((x, j) => (j === k ? newAction(e.target.value as IxActionKind) : x)) })} className={field}>
                  {(Object.keys(ACTION_LABEL) as IxActionKind[]).map((kind) => <option key={kind} value={kind}>{tx(ACTION_LABEL[kind])}</option>)}
                </select>
                <button type="button" aria-label={tx("Quitar acción")} disabled={r.do.length === 1} onClick={() => setRule(i, { do: r.do.filter((_, j) => j !== k) })} className="rounded p-1 hover:bg-muted disabled:opacity-40"><Trash2 className="h-3.5 w-3.5" aria-hidden /></button>
              </div>
              {(a.kind === "setState" || a.kind === "toggleState") && (
                <div className={cn("grid gap-1", a.kind === "toggleState" ? "grid-cols-3" : "grid-cols-2")}>
                  <input list="ix-keys" aria-label={tx("Estado")} placeholder={tx("Estado")} value={a.key ?? ""} onChange={(e) => setAction(i, k, { key: e.target.value })} className={field} />
                  <input aria-label={tx("Valor")} placeholder={tx("Valor")} value={a.value ?? ""} onChange={(e) => setAction(i, k, { value: e.target.value })} className={field} />
                  {a.kind === "toggleState" && <input aria-label={tx("Valor alternativo")} placeholder={tx("Alternativo")} value={a.value2 ?? ""} onChange={(e) => setAction(i, k, { value2: e.target.value })} className={field} />}
                </div>
              )}
              {a.kind === "reset" && <input list="ix-keys" aria-label={tx("Estado")} placeholder={tx("Vacío = todos los estados")} value={a.key ?? ""} onChange={(e) => setAction(i, k, { key: e.target.value })} className={field} />}
              {(a.kind === "show" || a.kind === "hide" || a.kind === "toggle" || a.kind === "scrollTo") && targetSelect(a.target, (v) => setAction(i, k, { target: v }), tx("Componente"))}
              {a.kind === "selectTab" && (
                <div className="grid grid-cols-[1fr_5rem] gap-1">
                  {targetSelect(a.target, (v) => setAction(i, k, { target: v }), tx("Pestañas o carrusel"))}
                  <input type="number" min={1} disabled={!!a.step} aria-label={tx("Pestaña nº")} value={(a.index ?? 0) + 1} onChange={(e) => setAction(i, k, { index: Math.max(0, Number(e.target.value) - 1) })} className={field} />
                  <select aria-label={tx("Qué elegir")} value={a.step ?? ""} onChange={(e) => setAction(i, k, { step: e.target.value === "next" || e.target.value === "prev" ? e.target.value : undefined })} className={cn(field, "col-span-2")}>
                    <option value="">{tx("La posición indicada")}</option>
                    <option value="next">{tx("La siguiente (solo carrusel)")}</option>
                    <option value="prev">{tx("La anterior (solo carrusel)")}</option>
                  </select>
                </div>
              )}
              {a.kind === "navigate" && (
                <div className="space-y-1.5">
                  <LinkPicker value={a.url ?? ""} onChange={(url) => setAction(i, k, { url })} targets={targets} />
                  <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={!!a.newTab} onChange={(e) => setAction(i, k, { newTab: e.target.checked ? true : undefined })} />{tx("Abrir en una pestaña nueva")}</label>
                </div>
              )}
              {(PANEL_KINDS as readonly string[]).includes(a.kind) && (
                <div className="grid grid-cols-[1fr_5rem] gap-1">
                  {targetSelect(a.target, (v) => setAction(i, k, { target: v }), tx("Acordeón"), (x) => x.type === "accordion")}
                  <input type="number" min={1} aria-label={tx("Apartado nº (vacío = todos)")} placeholder={tx("Todos")} value={a.index === undefined ? "" : a.index + 1} onChange={(e) => setAction(i, k, { index: e.target.value === "" ? undefined : Math.max(0, Number(e.target.value) - 1) })} className={field} />
                </div>
              )}
              {(ANIM_KINDS as readonly string[]).includes(a.kind) && targetSelect(a.target, (v) => setAction(i, k, { target: v }), tx("Componente con animación"), (x) => x.anim)}
              {a.kind === "select" && (
                <div className="grid grid-cols-2 gap-1">
                  {targetSelect(a.target, (v) => setAction(i, k, { target: v }), tx("Componente"))}
                  <select aria-label={tx("Qué hacer")} value={a.value ?? "toggle"} onChange={(e) => setAction(i, k, { value: e.target.value })} className={field}>
                    <option value="toggle">{tx("Alternar")}</option><option value="on">{tx("Marcar como seleccionado")}</option><option value="off">{tx("Quitar la selección")}</option>
                  </select>
                </div>
              )}
              {a.kind === "openModal" && (
                <select aria-label={tx("Ventana")} value={a.slug ?? ""} onChange={(e) => setAction(i, k, { slug: e.target.value })} className={field}>
                  <option value="">{tx("Elige una ventana…")}</option>
                  {modals.map((m) => <option key={m.slug} value={m.slug}>{m.title || m.slug}</option>)}
                </select>
              )}
              {r.do.length > 1 && <label className="flex items-center gap-2 text-xs">{tx("Retraso (ms)")}<NumInput min={0} step={100} value={a.delay ?? 0} onCommit={(e) => setAction(i, k, { delay: Number(e.target.value) })} className={field} /></label>}
            </div>
          ))}
          <div className="flex flex-wrap items-center gap-3">
            {r.do.length < IX_LIMITS.actions && <button type="button" onClick={() => setRule(i, { do: [...r.do, newAction("show")] })} className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"><Plus className="h-3 w-3" aria-hidden />{tx("Otra acción")}</button>}
            <label className="flex items-center gap-1 text-xs"><input type="checkbox" checked={!!r.once} onChange={(e) => setRule(i, { once: e.target.checked || undefined })} />{tx("Solo una vez")}</label>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="text-muted-foreground">{tx("Solo en")}:</span>
            {(["desktop", "tablet", "mobile"] as const).map((d) => {
              const on = !r.devices || r.devices.includes(d);
              return (
                <label key={d} className="flex items-center gap-1"><input type="checkbox" checked={on} onChange={(e) => {
                  const set = new Set(r.devices ?? ["desktop", "tablet", "mobile"]);
                  if (e.target.checked) set.add(d); else set.delete(d);
                  const next = (["desktop", "tablet", "mobile"] as const).filter((x) => set.has(x));
                  if (next.length) setRule(i, { devices: next.length === 3 ? undefined : next });
                }} />{tx(DEVICE_LABEL[d])}</label>
              );
            })}
          </div>
        </fieldset>
      ))}
      {rules.length < IX_LIMITS.rules && <button type="button" onClick={addRule} className="inline-flex items-center gap-1 text-sm font-medium text-primary hover:underline"><Plus className="h-4 w-4" aria-hidden />{tx("Añadir una regla")}</button>}

      <h4 className="pt-2 text-sm font-medium">{tx("Este componente cambia cuando…")}</h4>
      {react.map((r, i) => (
        <fieldset key={i} className="space-y-2 rounded-md border border-border p-2" data-ix-react={i}>
          <legend className="px-1 text-xs font-medium">{tx("Reacción")} {i + 1}</legend>
          <div className="flex items-center gap-1">
            <input list="ix-keys" aria-label={tx("Estado")} placeholder={tx("Estado")} value={r.key} onChange={(e) => setReact(i, { key: e.target.value })} className={field} />
            <span className="text-xs">=</span>
            <input aria-label={tx("Valor")} placeholder={tx("Valor (vacío = inicial)")} value={r.is} onChange={(e) => setReact(i, { is: e.target.value })} className={field} />
            <button type="button" aria-label={tx("Quitar reacción")} onClick={() => write({ ...cur, react: react.filter((_, j) => j !== i) }, `delReact${i}`)} className="rounded p-1 hover:bg-muted"><Trash2 className="h-4 w-4" aria-hidden /></button>
          </div>
          {stateShortcuts((key, is) => setReact(i, { key, is }))}
          <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={!!r.hidden} onChange={(e) => setReact(i, { hidden: e.target.checked || undefined })} />{tx("Se oculta")}</label>
          <div className="grid grid-cols-2 gap-1.5 text-xs" role="group" aria-label={tx("Cambios de aspecto")}>
            <label className="col-span-2 flex items-center gap-1">{tx("Estado visual")}
              <select value={lookState[i] ?? "base"} onChange={(e) => setLookState({ ...lookState, [i]: e.target.value })} className={field}>
                {Object.keys(LOOK_STATE_LABEL).map((k) => <option key={k} value={k}>{tx(LOOK_STATE_LABEL[k])}</option>)}
              </select></label>
            <label className="flex items-center gap-1">{tx("Opacidad (%)")}
              <NumInput min={0} max={100} value={(getIn(r.look, [lookState[i] ?? "base", "opacity"]) as number | undefined) ?? ""} onCommit={(e) => setReact(i, { look: setIn(r.look, [lookState[i] ?? "base", "opacity"], e.target.value === "" ? undefined : Math.min(100, Math.max(0, Number(e.target.value)))) })} className={field} /></label>
            <label className="flex items-center gap-1">{tx("Relleno")}
              <input type="color" value={(() => { const c = getIn(r.look, [lookState[i] ?? "base", "fill", "color"]); return typeof c === "string" && /^#[0-9a-f]{6}$/i.test(c) ? c : "#ffffff"; })()} onChange={(e) => setReact(i, { look: setIn(r.look, [lookState[i] ?? "base", "fill"], { kind: "solid", color: e.target.value, alpha: 100 }) })} className="h-6 w-8 rounded border border-border p-0.5" />
              {!!getIn(r.look, [lookState[i] ?? "base", "fill"]) && <button type="button" onClick={() => setReact(i, { look: setIn(r.look, [lookState[i] ?? "base", "fill"], undefined) })} className="text-primary hover:underline">{tx("Quitar")}</button>}</label>
            <label className="flex items-center gap-1">{tx("Color del texto")}
              <input type="color" value={(() => { const c = getIn(r.typo, ["all", "color"]); return typeof c === "string" && /^#[0-9a-f]{6}$/i.test(c) ? c : "#000000"; })()} onChange={(e) => setReact(i, { typo: setIn(r.typo, ["all", "color"], e.target.value) })} className="h-6 w-8 rounded border border-border p-0.5" />
              {!!getIn(r.typo, ["all", "color"]) && <button type="button" onClick={() => setReact(i, { typo: setIn(r.typo, ["all", "color"], undefined) })} className="text-primary hover:underline">{tx("Quitar")}</button>}</label>
            <label className="flex items-center gap-1">{tx("Girar (°)")}
              <NumInput min={-360} max={360} value={(getIn(r.pos, ["desktop", "rotate"]) as number | undefined) ?? ""} onCommit={(e) => setReact(i, { pos: POS_DEVICES.reduce<Record<string, unknown> | undefined>((acc, d) => setIn(acc, [d, "rotate"], e.target.value === "" ? undefined : Number(e.target.value)), r.pos) })} className={field} /></label>
            <label className="flex items-center gap-1">{tx("Escala (%)")}
              <NumInput min={5} max={2000} value={getIn(r.pos, ["desktop", "scale"]) === undefined ? "" : Math.round(Number(getIn(r.pos, ["desktop", "scale"])) * 100)} onCommit={(e) => setReact(i, { pos: POS_DEVICES.reduce<Record<string, unknown> | undefined>((acc, d) => setIn(acc, [d, "scale"], e.target.value === "" ? undefined : Number(e.target.value) / 100), r.pos) })} className={field} /></label>
          </div>
          <div className="flex items-center gap-2 text-xs">
            <span>{tx("Color de fondo")}</span>
            <input type="color" aria-label={tx("Color de fondo")} value={r.style?.bgColor && /^#[0-9a-f]{6}$/i.test(r.style.bgColor) ? r.style.bgColor : "#ffffff"} onChange={(e) => setReact(i, { style: { ...r.style, background: "color", bgColor: e.target.value } })} className="h-6 w-8 rounded border border-border p-0.5" />
            {r.style?.bgColor && <button type="button" onClick={() => { const { background: _b, bgColor: _c, ...rest } = r.style ?? {}; setReact(i, { style: Object.keys(rest).length ? rest : undefined }); }} className="text-primary hover:underline">{tx("Quitar")}</button>}
            {(["w", "minH"] as const).map((bk) => {
              const len = getIn(r.box, ["desktop", bk, "len"]) as { v?: number; u?: string } | undefined;
              const put = (v: number | undefined, u: string) => setReact(i, { box: POS_DEVICES.reduce<Record<string, unknown> | undefined>((acc, d) => setIn(acc, [d, bk], v === undefined ? undefined : { kind: "len", len: { v, u } }), r.box) });
              return (
                <div key={bk} className="flex items-center gap-1">
                  <span className="shrink-0">{bk === "w" ? tx("Ancho") : tx("Alto mínimo")}</span>
                  <input type="number" min={0} aria-label={bk === "w" ? tx("Ancho") : tx("Alto mínimo")} value={len?.v ?? ""} onChange={(e) => put(e.target.value === "" ? undefined : Number(e.target.value), len?.u ?? "%")} className={field} />
                  <select aria-label={tx("Unidad")} value={len?.u ?? "%"} onChange={(e) => len?.v !== undefined && put(len.v, e.target.value)} className="h-8 rounded border border-border bg-background px-1 text-sm">
                    {BOX_UNITS.map((u) => <option key={u} value={u}>{u}</option>)}
                  </select>
                </div>
              );
            })}
          </div>
          {Object.keys(r.data ?? {}).map((k) => (
            <div key={k} className="space-y-1">
              <div className="flex items-center justify-between text-xs"><span className="font-medium">{fieldLabel(k, tx)}</span>
                <button type="button" onClick={() => { const { [k]: _x, ...rest } = r.data ?? {}; setReact(i, { data: Object.keys(rest).length ? rest : undefined }); }} className="text-primary hover:underline">{tx("Quitar")}</button></div>
              {/(url|image|img|src)$/i.test(k)
                ? <ImageUploader value={String((r.data ?? {})[k] ?? "")} onChange={(url: string) => setReact(i, { data: { ...r.data, [k]: url } })} />
                : <textarea aria-label={fieldLabel(k, tx)} rows={2} value={String((r.data ?? {})[k] ?? "")} onChange={(e) => setReact(i, { data: { ...r.data, [k]: e.target.value } })} className="w-full rounded border border-border bg-background px-1.5 py-1 text-sm" />}
            </div>
          ))}
          <select aria-label={tx("Cambiar un contenido")} value="" onChange={(e) => e.target.value && setReact(i, { data: { ...r.data, [e.target.value]: String(data[e.target.value] ?? "") } })} className={field}>
            <option value="">{tx("+ Cambiar un contenido (texto, imagen, titular…)")}</option>
            {editable.filter((k) => !(r.data && k in r.data)).map((k) => <option key={k} value={k}>{fieldLabel(k, tx)}</option>)}
          </select>
        </fieldset>
      ))}
      {react.length < IX_LIMITS.reactions && <button type="button" onClick={() => write({ ...cur, react: [...react, { key: "seleccion", is: "1" }] }, "addReact")} className="inline-flex items-center gap-1 text-sm font-medium text-primary hover:underline"><Plus className="h-4 w-4" aria-hidden />{tx("Añadir una reacción")}</button>}
      <p className="text-xs text-muted-foreground">{tx("Pestañas y acordeones: el valor es el número de la pestaña o del apartado, empezando en 0 (en los acordeones, vacío = todos cerrados).")}</p>
      <p className="text-xs text-muted-foreground">{tx("Estados reservados: la visibilidad de cada componente ({k}) y la pestaña activa (tab:id) los gestionan las acciones.", { k: visKey("id") })}</p>

      {problems.length > 0 && (
        <ul className="space-y-1" role="alert" aria-label={tx("Problemas de las interacciones")}>
          {problems.map((p, i) => <li key={i} className={cn("rounded px-2 py-1 text-xs", p.severity === "error" ? "bg-destructive/10 text-destructive" : "bg-warning/10 text-warning")}>{tx(p.message)}</li>)}
        </ul>
      )}
    </section>
  );
}
