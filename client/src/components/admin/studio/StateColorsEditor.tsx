/** ES-039: editor de colores por estado (pestaña/panel × normal/ratón/activo/foco × fondo/texto/borde), por dispositivo. */
import { useState } from "react";
import { useStudioText } from "@/components/admin/studio/useStudioText";
import { TAB_STATE_DEVICES, TAB_STATE_PARTS, TAB_STATE_PROPS, TAB_STATE_STATES, parseTabStates, serializeTabStates } from "@shared/studio/tabStates";

export function StateColorsEditor({ label, hint, value, onChange }: { label: string; hint?: string; value: string; onChange: (v: string) => void }) {
  const tx = useStudioText();
  const [dev, setDev] = useState<string>("d");
  const [part, setPart] = useState<string>("s");
  const map = parseTabStates(value);
  const key = (st: string, pr: string) => `${dev}.${part}.${st}.${pr}`;
  const put = (k: string, c: string) => {
    const next = { ...map };
    if (c) next[k] = c; else delete next[k];
    onChange(serializeTabStates(next));
  };
  const count = Object.keys(map).length;
  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-medium">{tx(label)}</legend>
      <div className="flex flex-wrap gap-2">
        <select aria-label={tx("Dispositivo")} className="rounded-md border border-border bg-background px-2 py-1 text-xs" value={dev} onChange={(e) => setDev(e.target.value)}>
          {TAB_STATE_DEVICES.map((o) => <option key={o.value} value={o.value}>{tx(o.label)}</option>)}
        </select>
        <select aria-label={tx("Parte")} className="rounded-md border border-border bg-background px-2 py-1 text-xs" value={part} onChange={(e) => setPart(e.target.value)}>
          {TAB_STATE_PARTS.map((o) => <option key={o.value} value={o.value}>{tx(o.label)}</option>)}
        </select>
      </div>
      <table className="w-full text-xs">
        <thead>
          <tr>
            <th scope="col" className="text-left font-normal text-muted-foreground">{tx("Estado")}</th>
            {TAB_STATE_PROPS.map((p) => <th key={p.value} scope="col" className="font-normal text-muted-foreground">{tx(p.label)}</th>)}
          </tr>
        </thead>
        <tbody>
          {TAB_STATE_STATES.map((s) => (
            <tr key={s.value}>
              <th scope="row" className="py-1 pr-2 text-left font-normal">{tx(s.label)}</th>
              {TAB_STATE_PROPS.map((p) => {
                const k = key(s.value, p.value);
                const c = map[k] ?? "";
                return (
                  <td key={p.value} className="px-1 py-1 text-center">
                    <span className="inline-flex items-center gap-1">
                      <input type="color" aria-label={`${tx(s.label)}: ${tx(p.label)}`} className="h-6 w-8 cursor-pointer rounded border border-border bg-transparent p-0" value={c || "#ffffff"} onChange={(e) => put(k, e.target.value)} />
                      {c && <button type="button" className="rounded px-1 text-muted-foreground hover:bg-muted" aria-label={`${tx("Quitar color")}: ${tx(s.label)}, ${tx(p.label)}`} onClick={() => put(k, "")}>×</button>}
                    </span>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      {count > 0 && <button type="button" className="text-xs underline" onClick={() => onChange("")}>{tx("Quitar todos los colores por estado")}</button>}
      {hint && <p className="text-xs text-muted-foreground">{tx(hint)}</p>}
    </fieldset>
  );
}
