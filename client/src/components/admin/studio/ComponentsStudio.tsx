/**
 * Elephant Studio · ES-039: piezas del editor para los componentes personalizados (sobre los bloques globales de CAP-20).
 *   - `CreateComponentDialog`: «Crear componente» a partir de los bloques seleccionados; se marca qué se podrá editar en cada uso.
 *   - `ComponentDefPanel`: en la edición del bloque global, propiedades expuestas y variantes del componente maestro.
 *   - `ComponentInstanceInspector`: en la página, valores, variante y estado de ES-038 de ESTE uso del componente.
 * Todo con selectores y campos de texto: nunca JSON. El modelo y su saneado viven en `shared/studio/components.ts`.
 */
import { useState } from "react";
import { Loader2, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { blockLabel, type BlockOf, type PageBlock } from "@shared/pageBlocks";
import {
  COMP_LIMITS, COMP_STYLE_OPTIONS, DYNAMIC_BASE_FIELDS, buildDef, candidateFields, defOf, dynamicToken, flatBlocks, stateSources, withDef,
  type CompDef, type CompInstance, type CompOverride, type CompProp, type CompPropType, type CompRepeater, type CompVariant, type ExposeChoice,
} from "@shared/studio/components";
import { FEATURE_ICONS } from "@shared/studio/modules";
import { useStudioText, type StudioText } from "./useStudioText";

const NONE = "__none__";
const blockName = (b: PageBlock, tx: StudioText) => b.label || tx(blockLabel(b.type));
function typeLabel(t: CompPropType, tx: StudioText): string {
  return t === "text" ? tx("Texto") : t === "image" ? tx("Imagen") : t === "color" ? tx("Color") : t === "link" ? tx("Enlace") : t === "icon" ? tx("Icono") : tx("Visibilidad");
}

/** Campo dinámico: inserta un «enlace a campo» de ficha de colección; se rellena solo al pintar cada ficha. */
function DynamicPicker({ label, onPick }: { label: string; onPick: (token: string) => void }) {
  const tx = useStudioText();
  return (
    <select aria-label={label} className="h-9 rounded-md border border-input bg-background px-1.5 text-xs" value="" onChange={(e) => { if (e.target.value) onPick(e.target.value); }}>
      <option value="">{tx("Campo dinámico…")}</option>
      {DYNAMIC_BASE_FIELDS.map((f) => <option key={f.key} value={dynamicToken(f.key)}>{tx(f.label)}</option>)}
    </select>
  );
}
const STYLE_TEXT = (tx: StudioText, field: string): string => (field === "background" ? tx("Fondo") : field === "border" ? tx("Borde") : field === "radius" ? tx("Redondeo") : field === "shadow" ? tx("Sombra") : tx("Tono"));

// ─── Crear componente ─────────────────────────────────────────────────────────

export function CreateComponentDialog({ open, blocks, defaultName, onClose, onCreated }: {
  open: boolean;
  blocks: PageBlock[];
  defaultName: string;
  onClose: () => void;
  onCreated: (key: string) => void;
}) {
  const tx = useStudioText();
  const [name, setName] = useState<string | null>(null);
  const [chosen, setChosen] = useState<Record<string, string>>({});
  const utils = trpc.useUtils();
  const create = trpc.studioGlobalBlocks.create.useMutation({ onError: (e) => toast.error(e.message) });
  const flat = flatBlocks(blocks);
  const effective = name ?? defaultName;
  const close = () => { setName(null); setChosen({}); onClose(); };
  const toggle = (k: string, label: string, on: boolean) => setChosen((c) => { const n = { ...c }; if (on) n[k] = label; else delete n[k]; return n; });
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) close(); }}>
      <DialogContent className="max-h-[90vh] max-w-lg overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{tx("Crear componente")}</DialogTitle>
          <DialogDescription>{tx("El grupo pasa a ser un componente reutilizable. Marca lo que podrá cambiarse en cada uso; lo demás se edita una sola vez y se actualiza en todos los usos. Podrás añadir variantes después, en Bloques globales.")}</DialogDescription>
        </DialogHeader>
        <form
          className="space-y-3"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!effective.trim() || !blocks.length) return;
            const choices: ExposeChoice[] = [];
            for (const b of flat) {
              for (const f of candidateFields(b)) {
                const label = chosen[`${b.id}:${f.field}`];
                if (label !== undefined) choices.push({ name: label || f.field, type: f.kind, block: b.id, field: f.field, default: f.value });
              }
              const vis = chosen[`${b.id}:`];
              if (vis !== undefined) choices.push({ name: vis || blockName(b, tx), type: "visibility", block: b.id, field: "", default: "shown" });
            }
            const r = await create.mutateAsync({ name: effective.trim(), category: "other", blocks: withDef(blocks, buildDef(blocks, choices)) }).catch(() => null);
            if (!r) return;
            await utils.studioGlobalBlocks.list.invalidate();
            toast.success(tx("«{name}» creado como componente (en borrador). Publícalo en Bloques globales para que se vea en la web.", { name: effective.trim() }));
            close();
            onCreated(r.key);
          }}
        >
          <div className="space-y-1.5">
            <Label htmlFor="comp-name">{tx("Nombre del componente")}</Label>
            <Input id="comp-name" value={effective} maxLength={120} onChange={(e) => setName(e.target.value)} autoFocus />
          </div>
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">{tx("Qué se podrá editar en cada uso")}</legend>
            {flat.map((b) => {
              const fields = candidateFields(b);
              return (
                <div key={b.id} className="rounded-md border border-border p-2">
                  <p className="text-xs font-semibold">{blockName(b, tx)}</p>
                  <div className="mt-1 space-y-1.5">
                    {fields.map((f) => {
                      const k = `${b.id}:${f.field}`;
                      return (
                        <div key={k} className="flex items-center gap-2">
                          <Checkbox id={`ex-${k}`} checked={k in chosen} onCheckedChange={(v) => toggle(k, "", v === true)} />
                          <Label htmlFor={`ex-${k}`} className="flex-1 truncate text-xs font-normal"><span className="text-muted-foreground">{typeLabel(f.kind, tx)}:</span> {f.value.slice(0, 40)}</Label>
                          {k in chosen && <Input aria-label={tx("Nombre de la propiedad")} className="h-7 w-36 text-xs" placeholder={f.field} value={chosen[k]} maxLength={COMP_LIMITS.name} onChange={(e) => setChosen((c) => ({ ...c, [k]: e.target.value }))} />}
                        </div>
                      );
                    })}
                    <div className="flex items-center gap-2">
                      <Checkbox id={`ex-${b.id}-vis`} checked={`${b.id}:` in chosen} onCheckedChange={(v) => toggle(`${b.id}:`, "", v === true)} />
                      <Label htmlFor={`ex-${b.id}-vis`} className="flex-1 text-xs font-normal">{tx("Poder mostrarlo u ocultarlo")}</Label>
                      {`${b.id}:` in chosen && <Input aria-label={tx("Nombre de la propiedad")} className="h-7 w-36 text-xs" placeholder={blockName(b, tx)} value={chosen[`${b.id}:`]} maxLength={COMP_LIMITS.name} onChange={(e) => setChosen((c) => ({ ...c, [`${b.id}:`]: e.target.value }))} />}
                    </div>
                  </div>
                </div>
              );
            })}
          </fieldset>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={close}>{tx("Cancelar")}</Button>
            <Button type="submit" disabled={!effective.trim() || !blocks.length || create.isPending}>{create.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden />}{tx("Crear componente")}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ─── Instancia en la página ───────────────────────────────────────────────────

/** Valor actual del campo enlazado en el maestro (sirve de pista cuando la instancia no lo cambia). */
function masterValue(blocks: readonly PageBlock[], prop: CompProp): string {
  const b = flatBlocks(blocks).find((x) => x.id === prop.binds[0]?.block);
  const v = b && prop.binds[0].field ? (b.data as unknown as Record<string, unknown>)[prop.binds[0].field] : "";
  return typeof v === "string" ? v : "";
}

export function ComponentInstanceInspector({ block, master, update }: {
  block: BlockOf<"global_ref">;
  /** Bloques publicados (o vigentes) del componente maestro */
  master: PageBlock[];
  update: (fn: (b: PageBlock) => PageBlock, coalesceKey?: string) => void;
}) {
  const tx = useStudioText();
  const def = defOf(master);
  if (!def) return null;
  const inst = block.comp?.inst ?? {};
  const set = (next: CompInstance) => update((b) => {
    const clean: CompInstance = {};
    if (next.values && Object.keys(next.values).length) clean.values = next.values;
    if (next.rows && Object.keys(next.rows).length) clean.rows = next.rows;
    if (next.variant) clean.variant = next.variant;
    if (next.stateKey) clean.stateKey = next.stateKey;
    const { comp: _c, ...rest } = b;
    return (Object.keys(clean).length ? { ...rest, comp: { inst: clean } } : rest) as PageBlock;
  }, `${block.id}:comp`);
  const setValue = (id: string, v: string | null) => {
    const values = { ...(inst.values ?? {}) };
    if (v === null) delete values[id];
    else values[id] = v;
    set({ ...inst, values });
  };
  const tabs = stateSources(master);
  const sk = inst.stateKey ?? "";
  const skMode = !sk ? NONE : tabs.some((t) => sk === `tab:@${t.id}`) ? sk : "custom";
  return (
    <div className="space-y-3 rounded-lg border border-border p-3" data-component-instance>
      <p className="text-sm font-semibold">{tx("Propiedades del componente")}</p>
      {!def.props.length && <p className="text-xs text-muted-foreground">{tx("Este componente no expone propiedades: se edita solo en Bloques globales.")}</p>}
      {def.props.filter((p) => !p.repeat).map((p) => (
        <div key={p.id} className="space-y-1">
          <Label htmlFor={`cp-${block.id}-${p.id}`} className="text-xs">{p.name} <span className="text-muted-foreground">· {typeLabel(p.type, tx)}</span></Label>
          {p.type === "visibility" ? (
            <Select value={inst.values?.[p.id] ?? NONE} onValueChange={(v) => setValue(p.id, v === NONE ? null : v)}>
              <SelectTrigger id={`cp-${block.id}-${p.id}`} className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE}>{tx("Como en el componente")}</SelectItem>
                <SelectItem value="shown">{tx("Mostrar")}</SelectItem>
                <SelectItem value="hidden">{tx("Ocultar")}</SelectItem>
              </SelectContent>
            </Select>
          ) : p.type === "icon" ? (
            <select id={`cp-${block.id}-${p.id}`} className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm" value={inst.values?.[p.id] ?? ""} onChange={(e) => setValue(p.id, e.target.value || null)}>
              <option value="">{tx("Como en el componente")}</option>
              {FEATURE_ICONS.map((i) => <option key={i.value} value={i.value}>{tx(i.label)}</option>)}
            </select>
          ) : (
            <div className="flex gap-1.5">
              {(p.type === "text" || p.type === "link" || p.type === "image") && <DynamicPicker label={tx("Campo dinámico de {name}", { name: p.name })} onPick={(t) => setValue(p.id, t)} />}
              <Input id={`cp-${block.id}-${p.id}`} type={p.type === "color" ? "color" : "text"} className={p.type === "color" ? "h-9 w-16 p-1" : ""} placeholder={masterValue(master, p) || p.default} maxLength={COMP_LIMITS.text} value={inst.values?.[p.id] ?? (p.type === "color" ? (masterValue(master, p).startsWith("#") ? masterValue(master, p) : "#000000") : "")} onChange={(e) => setValue(p.id, e.target.value)} />
              {inst.values && p.id in inst.values && <Button type="button" variant="ghost" size="sm" onClick={() => setValue(p.id, null)}>{tx("Restablecer")}</Button>}
            </div>
          )}
        </div>
      ))}
      {(def.repeaters ?? []).map((r) => {
        const rows = inst.rows?.[r.id];
        const props = def.props.filter((p) => p.repeat === r.id);
        const setRows = (next: Array<Record<string, string>> | null) => {
          const all = { ...(inst.rows ?? {}) };
          if (next === null) delete all[r.id]; else all[r.id] = next;
          set({ ...inst, rows: all });
        };
        return (
          <fieldset key={r.id} className="space-y-2 border-t border-border pt-3" data-component-rows={r.id}>
            <legend className="text-xs font-semibold">{r.name}</legend>
            {!rows && <p className="text-xs text-muted-foreground">{tx("Se muestra una vez, tal como está en el componente.")}</p>}
            {(rows ?? []).map((row, i) => (
              <div key={i} className="space-y-1 rounded-md border border-border p-2">
                <p className="text-xs font-medium">{tx("Elemento {n}", { n: i + 1 })}</p>
                {props.map((p) => (
                  <div key={p.id} className="space-y-0.5">
                    <Label htmlFor={`cr-${block.id}-${r.id}-${i}-${p.id}`} className="text-xs">{p.name}</Label>
                    {p.type === "visibility" ? (
                      <select id={`cr-${block.id}-${r.id}-${i}-${p.id}`} className="h-8 w-full rounded-md border border-input bg-background px-2 text-xs" value={row[p.id] ?? "shown"} onChange={(e) => setRows((rows ?? []).map((x, j) => (j === i ? { ...x, [p.id]: e.target.value } : x)))}>
                        <option value="shown">{tx("Mostrar")}</option><option value="hidden">{tx("Ocultar")}</option>
                      </select>
                    ) : p.type === "icon" ? (
                      <select id={`cr-${block.id}-${r.id}-${i}-${p.id}`} className="h-8 w-full rounded-md border border-input bg-background px-2 text-xs" value={row[p.id] ?? ""} onChange={(e) => setRows((rows ?? []).map((x, j) => (j === i ? { ...x, [p.id]: e.target.value } : x)))}>
                        <option value="">{tx("Como en el componente")}</option>
                        {FEATURE_ICONS.map((ic) => <option key={ic.value} value={ic.value}>{tx(ic.label)}</option>)}
                      </select>
                    ) : (
                      <div className="flex gap-1.5">
                        {p.type !== "color" && <DynamicPicker label={tx("Campo dinámico de {name}", { name: p.name })} onPick={(t) => setRows((rows ?? []).map((x, j) => (j === i ? { ...x, [p.id]: t } : x)))} />}
                        <Input id={`cr-${block.id}-${r.id}-${i}-${p.id}`} type={p.type === "color" ? "color" : "text"} className={p.type === "color" ? "h-8 w-16 p-1" : "h-8 text-xs"} maxLength={COMP_LIMITS.text} value={row[p.id] ?? ""} onChange={(e) => setRows((rows ?? []).map((x, j) => (j === i ? { ...x, [p.id]: e.target.value } : x)))} />
                      </div>
                    )}
                  </div>
                ))}
                <div className="flex gap-1">
                  <Button type="button" variant="ghost" size="sm" disabled={i === 0} aria-label={tx("Subir elemento {n}", { n: i + 1 })} onClick={() => { const n = [...(rows ?? [])]; [n[i - 1], n[i]] = [n[i], n[i - 1]]; setRows(n); }}>↑</Button>
                  <Button type="button" variant="ghost" size="sm" disabled={i === (rows ?? []).length - 1} aria-label={tx("Bajar elemento {n}", { n: i + 1 })} onClick={() => { const n = [...(rows ?? [])]; [n[i + 1], n[i]] = [n[i], n[i + 1]]; setRows(n); }}>↓</Button>
                  <Button type="button" variant="ghost" size="sm" aria-label={tx("Quitar elemento {n}", { n: i + 1 })} onClick={() => setRows((rows ?? []).filter((_, j) => j !== i))}><Trash2 className="h-4 w-4" aria-hidden /></Button>
                </div>
              </div>
            ))}
            <div className="flex gap-2">
              <Button type="button" size="sm" variant="outline" disabled={(rows ?? []).length >= r.max} onClick={() => setRows([...(rows ?? []), {}])}><Plus className="mr-1 h-4 w-4" aria-hidden />{tx("Añadir elemento")}</Button>
              {rows && <Button type="button" size="sm" variant="ghost" onClick={() => setRows(null)}>{tx("Volver a una sola copia")}</Button>}
            </div>
          </fieldset>
        );
      })}
      {!!def.variants.length && (
        <div className="space-y-1.5 border-t border-border pt-3">
          <Label htmlFor={`cv-${block.id}`} className="text-xs">{tx("Variante de este uso")}</Label>
          <Select value={inst.variant ?? NONE} onValueChange={(v) => set({ ...inst, variant: v === NONE ? undefined : v })}>
            <SelectTrigger id={`cv-${block.id}`} className="w-full"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value={NONE}>{tx("Aspecto base")}</SelectItem>
              {def.variants.map((v) => <SelectItem key={v.id} value={v.id}>{v.name}</SelectItem>)}
            </SelectContent>
          </Select>
          <Label htmlFor={`cs-${block.id}`} className="text-xs">{tx("Cambiar de variante según el estado de la página")}</Label>
          <Select value={skMode} onValueChange={(v) => set({ ...inst, stateKey: v === NONE ? undefined : v === "custom" ? "estado" : v })}>
            <SelectTrigger id={`cs-${block.id}`} className="w-full"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value={NONE}>{tx("No cambia (variante fija)")}</SelectItem>
              {tabs.map((t) => <SelectItem key={t.id} value={`tab:@${t.id}`}>{tx("Pestaña activa de «{name}»", { name: t.label })}</SelectItem>)}
              <SelectItem value="custom">{tx("Una clave de estado propia")}</SelectItem>
            </SelectContent>
          </Select>
          {skMode === "custom" && <Input aria-label={tx("Clave de estado")} value={sk} maxLength={40} onChange={(e) => set({ ...inst, stateKey: e.target.value.trim() })} />}
          <p className="text-xs text-muted-foreground">{tx("Cada variante se activa cuando el estado vale su «valor de estado» (en pestañas: 0 es la primera, 1 la segunda…).")}</p>
        </div>
      )}
    </div>
  );
}

// ─── Componente maestro: propiedades y variantes ──────────────────────────────

export function ComponentDefPanel({ blocks, onChange, readOnly }: { blocks: PageBlock[]; onChange: (next: PageBlock[]) => void; readOnly: boolean }) {
  const tx = useStudioText();
  const def: CompDef = defOf(blocks) ?? { props: [], variants: [] };
  const flat = flatBlocks(blocks);
  const [addBlock, setAddBlock] = useState("");
  const [addField, setAddField] = useState("");
  const [newVariant, setNewVariant] = useState("");
  const save = (next: CompDef) => onChange(withDef(blocks, next.props.length || next.variants.length || next.repeaters?.length ? next : undefined));
  const [newRepeater, setNewRepeater] = useState("");
  const [repeatBlock, setRepeatBlock] = useState("");
  const repeaters = def.repeaters ?? [];
  const setRepeater = (id: string, patch: Partial<CompRepeater>) => save({ ...def, repeaters: repeaters.map((r) => (r.id === id ? { ...r, ...patch } : r)) });
  const setProp = (id: string, patch: Partial<CompProp>) => save({ ...def, props: def.props.map((p) => (p.id === id ? { ...p, ...patch } : p)) });
  /** El valor por defecto de un campo es el del propio bloque del componente: al cambiarlo se escribe también en el bloque. */
  const setDefault = (p: CompProp, value: string) => {
    const bind = p.binds[0];
    const patchTree = (list: PageBlock[]): PageBlock[] => list.map((b) => {
      let n = b;
      if (b.id === bind?.block && bind.field && b.type !== "section" && b.type !== "modal") n = { ...b, data: { ...b.data, [bind.field]: value } } as PageBlock;
      if (n.type === "section" || n.type === "modal") n = { ...n, data: { ...n.data, columns: n.data.columns.map((c) => ({ blocks: patchTree(c.blocks) })) } } as PageBlock;
      return n;
    });
    const props = def.props.map((x) => (x.id === p.id ? { ...x, default: value } : x));
    onChange(withDef(patchTree(blocks), { ...def, props }));
  };
  const setVariant = (id: string, patch: Partial<CompVariant>) => save({ ...def, variants: def.variants.map((v) => (v.id === id ? { ...v, ...patch } : v)) });
  const setOverride = (vid: string, block: string, patch: Partial<CompOverride> | null) => {
    const v = def.variants.find((x) => x.id === vid);
    if (!v) return;
    const rest = v.overrides.filter((o) => o.block !== block);
    if (patch === null) return setVariant(vid, { overrides: rest });
    const cur = v.overrides.find((o) => o.block === block) ?? { block };
    setVariant(vid, { overrides: [...v.overrides.filter((o) => o.block !== block), { ...cur, ...patch }] });
  };
  const target = flat.find((b) => b.id === addBlock);
  const fieldOptions = target ? [...candidateFields(target).map((f) => ({ field: f.field, label: `${typeLabel(f.kind, tx)}: ${f.value.slice(0, 30)}`, type: f.kind as CompPropType })), { field: "", label: tx("Mostrar u ocultar el bloque"), type: "visibility" as CompPropType }] : [];
  return (
    <section aria-label={tx("Componente")} className="space-y-4 rounded-lg border border-border p-3" data-component-def>
      <div>
        <h2 className="text-sm font-semibold">{tx("Componente: propiedades y variantes")}</h2>
        <p className="text-xs text-muted-foreground">{tx("Las propiedades son lo que cada uso puede cambiar. Las variantes son aspectos alternativos (normal, seleccionado, desactivado…) que se eligen por uso o según el estado de la página. Editar este componente actualiza todos sus usos.")}</p>
      </div>
      <div className="space-y-2">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{tx("Propiedades expuestas")}</h3>
        {!def.props.length && <p className="text-xs text-muted-foreground">{tx("Ninguna todavía.")}</p>}
        {def.props.map((p) => {
          const b = flat.find((x) => x.id === p.binds[0]?.block);
          return (
            <div key={p.id} className="grid grid-cols-[1fr_1fr_auto] items-end gap-2 rounded-md border border-border p-2">
              <div className="space-y-1">
                <Label className="text-xs">{tx("Nombre")}</Label>
                <Input className="h-8 text-xs" value={p.name} maxLength={COMP_LIMITS.name} disabled={readOnly} onChange={(e) => setProp(p.id, { name: e.target.value })} />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">{tx("Valor por defecto")}</Label>
                {p.type === "visibility" ? (
                  <Select value={p.default === "hidden" ? "hidden" : "shown"} disabled={readOnly} onValueChange={(v) => setProp(p.id, { default: v })}>
                    <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                    <SelectContent><SelectItem value="shown">{tx("Mostrar")}</SelectItem><SelectItem value="hidden">{tx("Ocultar")}</SelectItem></SelectContent>
                  </Select>
                ) : (
                  <div className="flex gap-1">
                    {(p.type === "text" || p.type === "link" || p.type === "image") && <DynamicPicker label={tx("Campo dinámico de {name}", { name: p.name })} onPick={(t) => setDefault(p, t)} />}
                    <Input className="h-8 text-xs" value={p.default} maxLength={COMP_LIMITS.text} disabled={readOnly} onChange={(e) => setDefault(p, e.target.value)} />
                  </div>
                )}
              </div>
              {!!repeaters.length && (
                <div className="col-span-2 space-y-1">
                  <Label className="text-xs">{tx("Pertenece a la colección repetible")}</Label>
                  <Select value={p.repeat ?? NONE} disabled={readOnly} onValueChange={(v) => setProp(p.id, { repeat: v === NONE ? undefined : v })}>
                    <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                    <SelectContent><SelectItem value={NONE}>{tx("Ninguna (un valor por uso)")}</SelectItem>{repeaters.map((r) => <SelectItem key={r.id} value={r.id}>{r.name}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
              )}
              <Button type="button" variant="ghost" size="icon" aria-label={tx("Quitar propiedad")} disabled={readOnly} onClick={() => save({ ...def, props: def.props.filter((x) => x.id !== p.id) })}><Trash2 className="h-4 w-4" aria-hidden /></Button>
              <p className="col-span-3 text-xs text-muted-foreground">{typeLabel(p.type, tx)} · {b ? blockName(b, tx) : tx("bloque eliminado")}{p.binds[0]?.field ? ` · ${p.binds[0].field}` : ""}</p>
            </div>
          );
        })}
        <div className="flex flex-wrap items-end gap-2">
          <div className="space-y-1">
            <Label className="text-xs">{tx("Bloque")}</Label>
            <Select value={addBlock || NONE} disabled={readOnly} onValueChange={(v) => { setAddBlock(v === NONE ? "" : v); setAddField(""); }}>
              <SelectTrigger className="h-8 w-44 text-xs"><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value={NONE}>{tx("Elige un bloque")}</SelectItem>{flat.filter((b) => b.type !== "section" && b.type !== "modal").map((b) => <SelectItem key={b.id} value={b.id}>{blockName(b, tx)}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label className="text-xs">{tx("Qué exponer")}</Label>
            <Select value={addField || NONE} disabled={readOnly || !target} onValueChange={(v) => setAddField(v === NONE ? "" : v)}>
              <SelectTrigger className="h-8 w-52 text-xs"><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value={NONE}>{tx("Elige un campo")}</SelectItem>{fieldOptions.map((o) => <SelectItem key={o.field || "vis"} value={o.field || "__vis__"}>{o.label}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <Button
            type="button" size="sm" variant="outline" disabled={readOnly || !target || !addField || def.props.length >= COMP_LIMITS.props}
            onClick={() => {
              const o = fieldOptions.find((x) => (x.field || "__vis__") === addField);
              if (!target || !o) return;
              const extra = buildDef(blocks, [{ name: o.type === "visibility" ? blockName(target, tx) : o.field, type: o.type, block: target.id, field: o.field, default: o.type === "visibility" ? "shown" : ((target.data as unknown as Record<string, string>)[o.field] ?? "") }]).props;
              const taken = new Set(def.props.map((p) => p.id));
              const fresh = extra.map((p) => { let id = p.id; for (let i = 2; taken.has(id); i++) id = `${p.id}-${i}`; return { ...p, id }; });
              save({ ...def, props: [...def.props, ...fresh] });
              setAddField("");
            }}
          ><Plus className="mr-1 h-4 w-4" aria-hidden />{tx("Exponer")}</Button>
        </div>
      </div>

      <div className="space-y-2">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{tx("Colecciones repetibles")}</h3>
        <p className="text-xs text-muted-foreground">{tx("Un bloque (con lo que lleve dentro) que cada uso repite tantas veces como elementos le añadas: tarjetas, filas, ventajas… Después marca a qué colección pertenece cada propiedad.")}</p>
        {repeaters.map((r) => (
          <div key={r.id} className="flex flex-wrap items-end gap-2 rounded-md border border-border p-2">
            <div className="space-y-1">
              <Label className="text-xs">{tx("Nombre")}</Label>
              <Input className="h-8 w-40 text-xs" value={r.name} maxLength={COMP_LIMITS.name} disabled={readOnly} onChange={(e) => setRepeater(r.id, { name: e.target.value })} />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">{tx("Máximo de elementos")}</Label>
              <Input className="h-8 w-24 text-xs" type="number" min={1} max={COMP_LIMITS.rows} value={r.max} disabled={readOnly} onChange={(e) => setRepeater(r.id, { max: Math.min(COMP_LIMITS.rows, Math.max(1, Number(e.target.value) || 1)) })} />
            </div>
            <p className="pb-2 text-xs text-muted-foreground">{tx("Se repite:")} {(() => { const b = flat.find((x) => x.id === r.block); return b ? blockName(b, tx) : tx("bloque eliminado"); })()}</p>
            <Button type="button" variant="ghost" size="icon" aria-label={tx("Quitar colección repetible")} disabled={readOnly} onClick={() => save({ ...def, repeaters: repeaters.filter((x) => x.id !== r.id), props: def.props.map((p) => (p.repeat === r.id ? { ...p, repeat: undefined } : p)) })}><Trash2 className="h-4 w-4" aria-hidden /></Button>
          </div>
        ))}
        {repeaters.length < COMP_LIMITS.repeaters && (
          <div className="flex flex-wrap items-end gap-2">
            <div className="space-y-1">
              <Label className="text-xs">{tx("Bloque que se repite")}</Label>
              <Select value={repeatBlock || NONE} disabled={readOnly} onValueChange={(v) => setRepeatBlock(v === NONE ? "" : v)}>
                <SelectTrigger className="h-8 w-44 text-xs"><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value={NONE}>{tx("Elige un bloque")}</SelectItem>{flat.map((b) => <SelectItem key={b.id} value={b.id}>{blockName(b, tx)}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="nr" className="text-xs">{tx("Nombre de la colección")}</Label>
              <Input id="nr" className="h-8 w-44 text-xs" value={newRepeater} maxLength={COMP_LIMITS.name} disabled={readOnly} onChange={(e) => setNewRepeater(e.target.value)} placeholder={tx("Tarjetas")} />
            </div>
            <Button type="button" size="sm" variant="outline" disabled={readOnly || !repeatBlock || !newRepeater.trim()} onClick={() => {
              const base = newRepeater.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 28) || "coleccion";
              const taken = new Set(repeaters.map((x) => x.id));
              let id = base;
              for (let i = 2; taken.has(id); i++) id = `${base}-${i}`;
              save({ ...def, repeaters: [...repeaters, { id, name: newRepeater.trim(), block: repeatBlock, max: 12 }] });
              setNewRepeater(""); setRepeatBlock("");
            }}><Plus className="mr-1 h-4 w-4" aria-hidden />{tx("Añadir colección")}</Button>
          </div>
        )}
      </div>

      <div className="space-y-2">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{tx("Variantes")}</h3>
        {!def.variants.length && <p className="text-xs text-muted-foreground">{tx("Ninguna todavía.")}</p>}
        {def.variants.map((v) => (
          <div key={v.id} className="space-y-2 rounded-md border border-border p-2">
            <div className="flex flex-wrap items-end gap-2">
              <div className="space-y-1">
                <Label className="text-xs">{tx("Nombre de la variante")}</Label>
                <Input className="h-8 w-40 text-xs" value={v.name} maxLength={COMP_LIMITS.name} disabled={readOnly} onChange={(e) => setVariant(v.id, { name: e.target.value })} />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">{tx("Valor de estado")}</Label>
                <Input className="h-8 w-24 text-xs" value={v.value ?? v.id} maxLength={COMP_LIMITS.value} disabled={readOnly} onChange={(e) => setVariant(v.id, { value: e.target.value.trim() || undefined })} />
              </div>
              <div className="flex items-center gap-1.5 pb-1.5">
                <Checkbox id={`dv-${v.id}`} checked={def.defaultVariant === v.id} disabled={readOnly} onCheckedChange={(c) => save({ ...def, defaultVariant: c === true ? v.id : undefined })} />
                <Label htmlFor={`dv-${v.id}`} className="text-xs font-normal">{tx("Variante inicial")}</Label>
              </div>
              <Button type="button" variant="ghost" size="icon" aria-label={tx("Quitar variante")} disabled={readOnly} onClick={() => save({ ...def, variants: def.variants.filter((x) => x.id !== v.id), defaultVariant: def.defaultVariant === v.id ? undefined : def.defaultVariant })}><Trash2 className="h-4 w-4" aria-hidden /></Button>
            </div>
            {flat.filter((b) => b.type !== "section" && b.type !== "modal").map((b) => {
              const o = v.overrides.find((x) => x.block === b.id);
              const texts = candidateFields(b).filter((f) => f.kind === "text");
              return (
                <div key={b.id} className="space-y-1 border-t border-border pt-1.5">
                  <div className="flex items-center gap-2">
                    <Checkbox id={`vo-${v.id}-${b.id}`} checked={!!o} disabled={readOnly} onCheckedChange={(c) => setOverride(v.id, b.id, c === true ? { hidden: false } : null)} />
                    <Label htmlFor={`vo-${v.id}-${b.id}`} className="text-xs font-medium">{tx("Cambia en esta variante")}: {blockName(b, tx)}</Label>
                  </div>
                  {o && (
                    <div className="grid grid-cols-2 gap-2 pl-6">
                      {Object.keys(COMP_STYLE_OPTIONS).map((sf) => (
                        <div key={sf} className="space-y-0.5">
                          <Label className="text-xs">{STYLE_TEXT(tx, sf)}</Label>
                          <Select value={(o.style as unknown as Record<string, string> | undefined)?.[sf] ?? NONE} disabled={readOnly} onValueChange={(val) => {
                            const style = { ...(o.style ?? {}) } as Record<string, string>;
                            if (val === NONE) delete style[sf]; else style[sf] = val;
                            setOverride(v.id, b.id, { style: Object.keys(style).length ? (style as never) : undefined });
                          }}>
                            <SelectTrigger className="h-7 text-xs"><SelectValue /></SelectTrigger>
                            <SelectContent><SelectItem value={NONE}>{tx("Sin cambio")}</SelectItem>{COMP_STYLE_OPTIONS[sf].map((x) => <SelectItem key={x} value={x}>{x}</SelectItem>)}</SelectContent>
                          </Select>
                        </div>
                      ))}
                      {(["textColor", "bgColor"] as const).map((cf) => (
                        <div key={cf} className="space-y-0.5">
                          <Label className="text-xs">{cf === "textColor" ? tx("Color del texto") : tx("Color de fondo")}</Label>
                          <Input type="color" className="h-7 w-16 p-0.5" disabled={readOnly} value={((o.style as unknown as Record<string, string> | undefined)?.[cf]) ?? "#000000"} onChange={(e) => {
                            const style = { ...(o.style ?? {}), [cf]: e.target.value, ...(cf === "bgColor" ? { background: "color" } : {}) };
                            setOverride(v.id, b.id, { style: style as never });
                          }} />
                        </div>
                      ))}
                      {texts.map((f) => (
                        <div key={f.field} className="col-span-2 space-y-0.5">
                          <Label className="text-xs">{tx("Texto")} ({f.field})</Label>
                          <Input className="h-7 text-xs" placeholder={f.value} maxLength={COMP_LIMITS.text} disabled={readOnly} value={o.data?.[f.field] ?? ""} onChange={(e) => {
                            const data = { ...(o.data ?? {}) };
                            if (e.target.value) data[f.field] = e.target.value; else delete data[f.field];
                            setOverride(v.id, b.id, { data: Object.keys(data).length ? data : undefined });
                          }} />
                        </div>
                      ))}
                      <div className="col-span-2 flex items-center gap-2">
                        <Checkbox id={`vh-${v.id}-${b.id}`} checked={!!o.hidden} disabled={readOnly} onCheckedChange={(c) => setOverride(v.id, b.id, { hidden: c === true })} />
                        <Label htmlFor={`vh-${v.id}-${b.id}`} className="text-xs font-normal">{tx("Ocultar este bloque en la variante")}</Label>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        ))}
        <div className="flex items-end gap-2">
          <div className="space-y-1">
            <Label htmlFor="nv" className="text-xs">{tx("Nueva variante")}</Label>
            <Input id="nv" className="h-8 w-48 text-xs" value={newVariant} maxLength={COMP_LIMITS.name} disabled={readOnly} onChange={(e) => setNewVariant(e.target.value)} placeholder={tx("Seleccionado")} />
          </div>
          <Button
            type="button" size="sm" variant="outline" disabled={readOnly || !newVariant.trim() || def.variants.length >= COMP_LIMITS.variants}
            onClick={() => {
              const base = newVariant.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 28) || "variante";
              const taken = new Set(def.variants.map((x) => x.id));
              let id = base;
              for (let i = 2; taken.has(id); i++) id = `${base}-${i}`;
              save({ ...def, variants: [...def.variants, { id, name: newVariant.trim(), overrides: [] }] });
              setNewVariant("");
            }}
          ><Plus className="mr-1 h-4 w-4" aria-hidden />{tx("Añadir variante")}</Button>
        </div>
      </div>
    </section>
  );
}

/** ¿El global (por sus bloques) es un componente con definición? */
export const isComponent = (blocks: readonly PageBlock[]): boolean => !!defOf(blocks);
