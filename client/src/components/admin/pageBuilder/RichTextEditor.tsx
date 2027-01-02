/**
 * Texto con formato sencillo para los bloques de la web: negrita, cursiva, subtítulo, listas y enlaces, sin HTML a la
 * vista. Lo que se pega conserva solo el formato seguro, sin estilos de otras webs ni de procesadores de texto (Ctrl+Mayús+V:
 * sin formato). El
 * servidor sanea el resultado con su lista blanca al guardar.
 */
import { useContext, useEffect, useRef, useState } from "react";
import { handleUndoKey } from "@/lib/studio/undoKeys";
import { StudioUndoContext } from "@/lib/studio/undoContext";
import { Bold, Eraser, Heading2, Italic, Link2, List, ListOrdered, Redo2, Type, Undo2, Unlink } from "lucide-react";
import { toast } from "sonner";
import { normalizeEditorialHtml } from "@shared/studio/editorialHtml";
import { applyTitleMarks } from "@shared/studio/titleRuns";
import { applyMarksToSelection } from "@/lib/richMarksDom";
import { runClass, runStyle, RUN_TOKENS, type RunMarks, type RunMobile } from "@shared/studio/runMarks";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { badgesToTokens, tokensToBadges } from "@shared/siteTokenLabels";
import { useStudioText } from "@/components/admin/studio/useStudioText";
import { markPlainPaste, pasteKeepingFormat } from "@/lib/studio/pasteSafe";
import { applyLevel, levelBlockedBy, type TextLevel } from "@/lib/richTextLevel";

const TOOLS = [
  { cmd: "bold", label: "Negrita", icon: Bold },
  { cmd: "italic", label: "Cursiva", icon: Italic },
  { cmd: "h3", label: "Subtítulo", icon: Heading2 },
  { cmd: "insertUnorderedList", label: "Lista", icon: List },
  { cmd: "insertOrderedList", label: "Lista numerada", icon: ListOrdered },
] as const;

/** Niveles de texto que se pueden elegir: párrafo y títulos 2, 3 y 4 (el 1 es el título de la página). */
const LEVELS = [
  { tag: "p", label: "Párrafo" },
  { tag: "h2", label: "Título 2" },
  { tag: "h3", label: "Título 3" },
  { tag: "h4", label: "Título 4" },
] as const;
type Level = TextLevel;

/** Destino del enlace tal como se guarda (el servidor vuelve a validarlo con su lista blanca de protocolos). */
export const hrefOf = (url: string): string => (/^(https?:|mailto:|tel:|\/|#)/i.test(url) ? url : /@/.test(url) ? `mailto:${url}` : `https://${url}`);

export function RichTextEditor({ value, onChange, id, ariaLabel, headline }: { value: string; onChange: (html: string) => void; id?: string; ariaLabel: string; /** BE-05: titular. Sin niveles, listas ni enlaces; Intro es un salto de línea y todo queda dentro de un único encabezado. */ headline?: boolean }) {
  const tx = useStudioText();
  const globalUndo = useContext(StudioUndoContext);
  const ref = useRef<HTMLDivElement>(null);
  const saved = useRef<Range | null>(null);
  const [linkOpen, setLinkOpen] = useState(false);
  const [link, setLink] = useState("");
  const [level, setLevel] = useState<Level | "">("");
  const [inLink, setInLink] = useState(false);
  const [inList, setInList] = useState(false);
  const [linkError, setLinkError] = useState(false);
  // ES-043: marcas dentro del texto (color, tamaño, grosor, espaciado y «no separar» sobre la selección)
  const [runOpen, setRunOpen] = useState(!!headline);
  const [useGrad, setUseGrad] = useState(false);
  const [grad, setGrad] = useState({ a: "#7c3aed", m: "", b: "#ec4899", angle: 90 });
  const [marks, setMarks] = useState<RunMarks>({});
  const anchor = useRef<HTMLAnchorElement | null>(null);
  // Solo se devuelve contenido si la persona ha hecho algo: abrir y cerrar un texto sin tocarlo no lo reescribe.
  const dirty = useRef(false);
  const lastRange = useRef<Range | null>(null);

  // Nivel y enlace bajo el cursor, y la última posición dentro del texto (el selector de nivel le quita el foco al editor)
  useEffect(() => {
    const onSel = () => {
      const el = ref.current;
      const sel = window.getSelection();
      if (!el || !sel || !sel.rangeCount || !el.contains(sel.anchorNode)) return;
      lastRange.current = sel.getRangeAt(0).cloneRange();
      let n: Node | null = sel.anchorNode;
      let tag = "";
      let a: HTMLAnchorElement | null = null;
      while (n && n !== el) {
        if (n instanceof HTMLElement) {
          const t = n.tagName.toLowerCase();
          if (t === "a" && !a) a = n as HTMLAnchorElement;
          if (!tag && /^(p|h[1-6]|li|div)$/.test(t)) tag = t;
        }
        n = n.parentNode;
      }
      setLevel((LEVELS as readonly { tag: string }[]).some((l) => l.tag === tag) ? (tag as Level) : "");
      setInLink(!!a);
      setInList(!!levelBlockedBy(el, sel.anchorNode));
    };
    document.addEventListener("selectionchange", onSel);
    return () => document.removeEventListener("selectionchange", onSel);
  }, []);

  // El contenido solo se escribe desde fuera cuando cambia de verdad (no mientras se escribe: el cursor no salta).
  // Los datos de la empresa ({{telefono}}…) se ven como distintivos legibles y se guardan como marcadores.
  useEffect(() => {
    const el = ref.current;
    if (el && badgesToTokens(el.innerHTML) !== value && document.activeElement !== el) {
      el.innerHTML = tokensToBadges(value);
      // Lo que llega de fuera (deshacer, otro idioma) no es algo escrito aquí: al salir no se devuelve como un cambio
      dirty.current = false;
    }
  }, [value]);

  const emit = (touched = true) => {
    if (touched) dirty.current = true;
    if (ref.current && dirty.current) onChange(badgesToTokens(ref.current.innerHTML));
  };

  const restore = () => {
    ref.current?.focus();
    const sel = window.getSelection();
    if (lastRange.current && sel && !(ref.current && sel.rangeCount && ref.current.contains(sel.anchorNode))) {
      sel.removeAllRanges();
      sel.addRange(lastRange.current);
    }
  };

  /** Cambia el nivel del bloque ENTERO donde está el cursor (no lo divide: el texto, los enlaces, los saltos de línea y el formato se quedan). */
  const setBlockLevel = (tag: Level) => {
    if (tag === level || !ref.current) return;
    restore();
    if (applyLevel(ref.current, tag)) emit();
  };

  const run = (cmd: string) => {
    restore();
    if (cmd === "h3") {
      if (ref.current && applyLevel(ref.current, level === "h3" ? "p" : "h3")) emit();
      return;
    }
    document.execCommand(cmd, false);
    emit();
  };

  // «Limpiar formato»: ordena el texto que hay en este editor (párrafos vacíos, espacios y saltos repetidos, restos de
  // Word). Solo cuando la persona lo pide; se puede deshacer con Ctrl+Z. No toca ninguna otra parte de la web.
  const cleanFormat = () => {
    const el = ref.current;
    if (!el) return;
    const current = badgesToTokens(el.innerHTML);
    const clean = normalizeEditorialHtml(current);
    if (clean === current) {
      toast.message(tx("El texto ya está limpio"));
      return;
    }
    el.focus();
    document.execCommand("selectAll", false);
    document.execCommand("insertHTML", false, tokensToBadges(clean));
    emit();
    toast.success(tx("Formato limpiado. Puedes deshacerlo con Ctrl+Z."));
  };

  /** Aplica marcas de texto a la selección (dentro de un solo párrafo). Va por insertHTML para que Ctrl+Z lo deshaga. */
  const applyRun = (marks: RunMarks | null) => {
    const el = ref.current;
    restore();
    const sel = window.getSelection();
    if (!el || !sel || !sel.rangeCount || sel.isCollapsed || !el.contains(sel.anchorNode)) return toast.message(tx("Selecciona primero el texto al que quieres dar formato"));
    const box = document.createElement("div");
    box.appendChild(sel.getRangeAt(0).cloneContents());
    if (box.querySelector("p,h1,h2,h3,h4,h5,h6,li,ul,ol,blockquote,table")) return toast.message(tx("Selecciona un trozo dentro de un solo párrafo"));
    if (headline) {
      // Titular: el formato se aplica por tramo SIN anidar (un color sobre parte de un degradado lo parte; ver applyTitleMarks)
      const r = sel.getRangeAt(0);
      const pre = document.createRange();
      pre.selectNodeContents(el);
      pre.setEnd(r.startContainer, r.startOffset);
      const start = pre.toString().length;
      const end = start + r.toString().length;
      const next = applyTitleMarks(badgesToTokens(el.innerHTML), start, end, marks === null ? null : { style: runStyle(marks), mobile: runClass(marks) });
      el.focus();
      document.execCommand("selectAll", false);
      document.execCommand("insertHTML", false, tokensToBadges(next));
      emit();
      return;
    }
    // BE-15: el formato va en un span pegado al texto, dentro de su enlace (ver shared/studio/richRuns.ts); nunca saca texto de un enlace
    const style = marks === null ? "" : runStyle(marks);
    if (marks !== null && !style) return;
    if (applyMarksToSelection(el, sel.getRangeAt(0), marks === null ? null : { style, mobile: runClass(marks) })) emit();
  };

  /** Marcas que se aplican ahora: las campos y, si está activado, el degradado (2 o 3 paradas). */
  const currentMarks = (): RunMarks => ({ ...marks, gradient: useGrad ? { stops: [grad.a, ...(grad.m ? [grad.m] : []), grad.b], angle: grad.angle } : undefined });

  const openLink = () => {
    const sel = window.getSelection();
    saved.current = sel && sel.rangeCount && ref.current?.contains(sel.anchorNode) ? sel.getRangeAt(0).cloneRange() : lastRange.current;
    // Si el cursor está dentro de un enlace se edita ese enlace (también si no tiene destino); si no, se crea uno nuevo
    let n: Node | null = saved.current ? saved.current.startContainer : null;
    anchor.current = null;
    while (n && n !== ref.current) {
      if (n instanceof HTMLAnchorElement) { anchor.current = n; break; }
      n = n.parentNode;
    }
    setLink(anchor.current?.getAttribute("href") ?? "");
    setLinkError(false);
    setLinkOpen(true);
  };

  const applyLink = () => {
    const url = link.trim();
    if (!url) return setLinkError(true);
    setLinkOpen(false);
    if (anchor.current) {
      anchor.current.setAttribute("href", hrefOf(url));
      anchor.current = null;
      emit();
      return;
    }
    if (!saved.current) return;
    ref.current?.focus();
    const sel = window.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(saved.current);
    const href = hrefOf(url);
    if (saved.current.collapsed) document.execCommand("insertHTML", false, `<a href="${href.replace(/"/g, "&quot;")}">${url.replace(/[<>&]/g, "")}</a>`);
    else document.execCommand("createLink", false, href);
    emit();
  };

  return (
    <div className="rounded-md border border-input bg-background focus-within:ring-2 focus-within:ring-ring/40">
      <div className="flex flex-wrap items-center gap-0.5 border-b border-border px-1.5 py-1" role="toolbar" aria-label={tx("Formato de {v}", { v: ariaLabel.toLowerCase() })}>
        {!headline && <select
          value={level}
          disabled={inList}
          aria-label={tx("Nivel del texto")}
          title={inList ? tx("En una lista el nivel no se cambia: quita antes la lista con el botón de lista") : tx("Cambia el nivel de todo el párrafo donde está el cursor")}
          onChange={(e) => setBlockLevel(e.target.value as Level)}
          className="h-8 rounded-md border border-input bg-background px-1.5 text-sm"
        >
          {level === "" && <option value="" disabled>{tx("Nivel del texto")}</option>}
          {LEVELS.map((l) => <option key={l.tag} value={l.tag}>{tx(l.label)}</option>)}
        </select>}
        <Button type="button" variant="ghost" size="icon" className="h-8 w-8" title={tx("Deshacer")} aria-label={tx("Deshacer")} onMouseDown={(e) => e.preventDefault()} onClick={() => run("undo")}>
          <Undo2 className="h-4 w-4" />
        </Button>
        <Button type="button" variant="ghost" size="icon" className="h-8 w-8" title={tx("Rehacer")} aria-label={tx("Rehacer")} onMouseDown={(e) => e.preventDefault()} onClick={() => run("redo")}>
          <Redo2 className="h-4 w-4" />
        </Button>
        {TOOLS.filter((t) => !headline || t.cmd === "bold" || t.cmd === "italic").map((t) => (
          <Button key={t.cmd} type="button" variant="ghost" size="icon" className="h-8 w-8" title={t.label} aria-label={t.label} onMouseDown={(e) => e.preventDefault()} onClick={() => run(t.cmd)}>
            <t.icon className="h-4 w-4" />
          </Button>
        ))}
        {!headline && <Button type="button" variant="ghost" size="icon" className="h-8 w-8" title={inLink ? tx("Editar enlace") : tx("Enlace")} aria-label={inLink ? tx("Editar enlace") : tx("Enlace")} onMouseDown={(e) => e.preventDefault()} onClick={openLink}>
          <Link2 className="h-4 w-4" />
        </Button>}
        <Button type="button" variant={runOpen ? "secondary" : "ghost"} size="icon" className="h-8 w-8" title={tx("Color, tamaño y grosor del texto seleccionado")} aria-label={tx("Marcas de texto")} aria-pressed={runOpen} onMouseDown={(e) => e.preventDefault()} onClick={() => setRunOpen((o) => !o)}>
          <Type className="h-4 w-4" />
        </Button>
        <Button type="button" variant="ghost" size="icon" className="h-8 w-8" title={tx("Limpiar formato")} aria-label={tx("Limpiar formato")} onMouseDown={(e) => e.preventDefault()} onClick={cleanFormat}>
          <Eraser className="h-4 w-4" />
        </Button>
        {!headline && <Button type="button" variant="ghost" size="icon" className="h-8 w-8" title={tx("Quitar enlace")} aria-label={tx("Quitar enlace")} onMouseDown={(e) => e.preventDefault()} onClick={() => run("unlink")}>
          <Unlink className="h-4 w-4" />
        </Button>}
      </div>
      {runOpen && (
        <div className="space-y-2 border-b border-border bg-muted/40 p-2" role="group" aria-label={tx("Marcas de texto")} data-run-marks>
          <p className="text-xs text-muted-foreground">{tx("Selecciona unas palabras y aplícales color, tamaño, grosor o espaciado propios (por ejemplo, una palabra más grande o más fina dentro del titular).")}</p>
          <div className="grid grid-cols-2 gap-2 text-xs">
            <label className="flex items-center gap-1.5">{tx("Color")}
              <input type="color" value={marks.color ?? "#000000"} onChange={(e) => setMarks({ ...marks, color: e.target.value })} className="h-7 w-9 cursor-pointer rounded border border-border bg-transparent p-0.5" />
              {marks.color && <button type="button" className="text-primary hover:underline" onClick={() => setMarks({ ...marks, color: undefined })}>{tx("Sin color")}</button>}
            </label>
            <label className="flex items-center gap-1.5">{tx("Tamaño (%)")}
              <input type="number" min={50} max={300} step="0.5" value={marks.size ?? ""} placeholder="100" onChange={(e) => setMarks({ ...marks, size: e.target.value === "" ? undefined : Number(e.target.value) })} className="h-7 w-full min-w-0 rounded border border-border bg-background px-1.5" />
            </label>
            <label className="flex items-center gap-1.5">{tx("Grosor (100-900)")}
              <input type="number" min={100} max={900} step="10" value={marks.weight ?? ""} placeholder="400" onChange={(e) => setMarks({ ...marks, weight: e.target.value === "" ? undefined : Number(e.target.value) })} className="h-7 w-full min-w-0 rounded border border-border bg-background px-1.5" />
            </label>
            <label className="flex items-center gap-1.5">{tx("Espaciado entre letras (em)")}
              <input type="number" min={-0.2} max={1} step="0.01" value={marks.spacing ?? ""} placeholder="0" onChange={(e) => setMarks({ ...marks, spacing: e.target.value === "" ? undefined : Number(e.target.value) })} className="h-7 w-full min-w-0 rounded border border-border bg-background px-1.5" />
            </label>
            <label className="flex items-center gap-1.5">{tx("Color del tema")}
              <select value={marks.token ?? ""} onChange={(e) => setMarks({ ...marks, token: (e.target.value || undefined) as RunMarks["token"], color: e.target.value ? undefined : marks.color })} className="h-7 min-w-0 rounded border border-border bg-background px-1">
                <option value="">{tx("Ninguno")}</option>
                {RUN_TOKENS.map((t) => <option key={t} value={t}>{t}</option>)}
              </select>
            </label>
            <label className="flex items-center gap-1.5">{tx("En móvil")}
              <select value={marks.mobile ?? ""} onChange={(e) => setMarks({ ...marks, mobile: (e.target.value || undefined) as RunMobile | undefined })} className="h-7 min-w-0 rounded border border-border bg-background px-1">
                <option value="">{tx("Igual que en ordenador")}</option>
                <option value="nograd">{tx("Sin degradado")}</option>
                <option value="w400">{tx("Grosor normal (400)")}</option>
                <option value="w700">{tx("Grosor negrita (700)")}</option>
              </select>
            </label>
            <label className="col-span-2 flex items-center gap-1.5"><input type="checkbox" checked={useGrad} onChange={(e) => setUseGrad(e.target.checked)} />{tx("Degradado de color en este fragmento")}</label>
            {useGrad && (
              <div className="col-span-2 grid grid-cols-2 gap-2 rounded border border-border p-2">
                <label className="flex items-center gap-1.5">{tx("Desde")}<input type="color" value={grad.a} onChange={(e) => setGrad({ ...grad, a: e.target.value })} className="h-7 w-9 cursor-pointer rounded border border-border bg-transparent p-0.5" /></label>
                <label className="flex items-center gap-1.5">{tx("Hasta")}<input type="color" value={grad.b} onChange={(e) => setGrad({ ...grad, b: e.target.value })} className="h-7 w-9 cursor-pointer rounded border border-border bg-transparent p-0.5" /></label>
                <label className="flex items-center gap-1.5"><input type="checkbox" checked={!!grad.m} onChange={(e) => setGrad({ ...grad, m: e.target.checked ? "#3b82f6" : "" })} />{tx("Parada intermedia")}
                  {grad.m && <input type="color" value={grad.m} onChange={(e) => setGrad({ ...grad, m: e.target.value })} className="h-7 w-9 cursor-pointer rounded border border-border bg-transparent p-0.5" />}
                </label>
                <label className="flex items-center gap-1.5">{tx("Ángulo (grados)")}<input type="number" min={0} max={360} value={grad.angle} onChange={(e) => setGrad({ ...grad, angle: Math.min(360, Math.max(0, Number(e.target.value) || 0)) })} className="h-7 w-full min-w-0 rounded border border-border bg-background px-1.5" /></label>
                <p className="col-span-2 text-muted-foreground">{tx("El color de arriba (o la primera parada) se usa de respaldo en los navegadores que no admiten degradado en el texto.")}</p>
              </div>
            )}
            <label className="flex items-center gap-1.5"><input type="checkbox" checked={!!marks.italic} onChange={(e) => setMarks({ ...marks, italic: e.target.checked || undefined })} />{tx("Cursiva")}</label>
            <label className="flex items-center gap-1.5"><input type="checkbox" checked={!!marks.underline} onChange={(e) => setMarks({ ...marks, underline: e.target.checked || undefined })} />{tx("Subrayado")}</label>
            <label className="flex items-center gap-1.5"><input type="checkbox" checked={!!marks.strike} onChange={(e) => setMarks({ ...marks, strike: e.target.checked || undefined })} />{tx("Tachado")}</label>
            <label className="col-span-2 flex items-center gap-1.5"><input type="checkbox" checked={!!marks.noBreak} onChange={(e) => setMarks({ ...marks, noBreak: e.target.checked || undefined })} />{tx("No separar estas palabras (se quedan juntas en la misma línea)")}</label>
          </div>
          <div className="flex gap-2">
            <Button type="button" size="sm" onMouseDown={(e) => e.preventDefault()} onClick={() => applyRun(currentMarks())}>{tx("Aplicar a la selección")}</Button>
            <Button type="button" size="sm" variant="ghost" onMouseDown={(e) => e.preventDefault()} onClick={() => applyRun(null)}>{tx("Quitar marcas")}</Button>
          </div>
        </div>
      )}
      {linkOpen && (
        <div className="flex flex-col gap-2 border-b border-border bg-muted/40 p-2 sm:flex-row sm:items-center">
          <Input
            autoFocus
            value={link}
            onChange={(e) => { setLink(e.target.value); setLinkError(false); }}
            aria-invalid={linkError || undefined}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                applyLink();
              }
              if (e.key === "Escape") setLinkOpen(false);
            }}
            placeholder={tx("A dónde lleva: /contacto, www.tuweb.es o un correo")}
            aria-label={tx("A dónde lleva el enlace")}
            className="h-8"
          />
          <div className="flex gap-2">
            {linkError && <span role="alert" className="self-center text-xs text-destructive">{tx("Escribe a dónde lleva el enlace")}</span>}
            <Button type="button" size="sm" onClick={applyLink}>{anchor.current ? tx("Guardar enlace") : tx("Añadir enlace")}</Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setLinkOpen(false)}>{tx("Cancelar")}</Button>
          </div>
        </div>
      )}
      <div
        ref={ref}
        id={id}
        role="textbox"
        aria-multiline="true"
        aria-label={ariaLabel}
        contentEditable
        suppressContentEditableWarning
        onInput={() => emit()}
        onKeyDown={(e) => {
          // Deshacer y rehacer: primero lo tecleado aquí y, agotado, el historial de la página (nunca una «z» escrita)
          if (handleUndoKey(e, globalUndo)) { e.stopPropagation(); return; }
          if (!headline) return markPlainPaste(e);
          if (e.key === "Enter") { e.preventDefault(); document.execCommand("insertLineBreak"); emit(); }
        }}
        onBlur={() => emit(false)}
        onPaste={(e) => {
          // Un titular es una sola línea: siempre texto plano
          if (headline) {
            e.preventDefault();
            document.execCommand("insertText", false, e.clipboardData.getData("text/plain"));
          } else pasteKeepingFormat(e, document);
          emit();
        }}
        className={cn(
          "min-h-[120px] max-w-none break-words px-3 py-2 text-sm leading-relaxed outline-none",
          "[&_h3]:mt-3 [&_h3]:text-base [&_h3]:font-semibold [&_p]:my-2 [&_ul]:my-2 [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:my-2 [&_ol]:list-decimal [&_ol]:pl-5",
          "[&_a]:text-primary [&_a]:underline [&_a:not([href])]:decoration-dotted [&_a:not([href])]:decoration-destructive [&_h4]:mt-2 [&_h4]:text-sm [&_h4]:font-semibold [&_h1]:text-lg [&_h1]:font-bold [&_h2]:text-base [&_h2]:font-semibold [&_table]:my-2 [&_td]:border [&_td]:p-1 [&_img]:max-h-40",
        )}
      />
    </div>
  );
}
