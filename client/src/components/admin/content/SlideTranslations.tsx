/**
 * Carrusel en un idioma adicional: las mismas diapositivas de la principal, con su texto, imagen, botones y orden
 * propios. Lo que no se adapta se ve igual que en la principal. Se aplica al guardar, como el carrusel principal.
 */
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { ArrowDown, ArrowUp } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { PanelEmpty, PanelError, PanelLoading } from "@/components/admin/PanelStates";
import { StatusBadge } from "@/components/admin/PanelUi";
import { localeAutonym } from "@/hooks/useSiteLocale";
import { useStudioText } from "@/components/admin/studio/useStudioText";

const FIELDS = [
  ["imageUrl", "Imagen (URL)"], ["badge", "Etiqueta"], ["title", "Título"], ["subtitle", "Subtítulo"], ["description", "Descripción"],
  ["ctaText", "Texto del botón"], ["ctaUrl", "Enlace del botón"], ["reserveUrl", "Enlace secundario"],
] as const;
type Slide = { id: number; sortOrder: number; isActive: boolean } & Partial<Record<(typeof FIELDS)[number][0], string | null>>;

export function SlideTranslations({ locale }: { locale: string }) {
  const tx = useStudioText();
  const utils = trpc.useUtils();
  const language = localeAutonym(locale);
  const slides = trpc.cms.getSlideshowItems.useQuery();
  const translations = trpc.cms.contentTranslations.useQuery({ entityType: "slide", locale }, { refetchOnMount: "always" });
  const save = trpc.cms.saveContentTranslation.useMutation();
  const validate = trpc.cms.validateContentTranslation.useMutation();
  const unvalidate = trpc.cms.unvalidateContentTranslation.useMutation();

  if (slides.isLoading || translations.isLoading) return <PanelLoading label={tx("Cargando…")} />;
  if (slides.isError || translations.isError) return <PanelError error={slides.error ?? translations.error} onRetry={() => { void slides.refetch(); void translations.refetch(); }} />;
  const list = (slides.data ?? []) as Slide[];
  if (!list.length) return <PanelEmpty title={tx("Todavía no hay diapositivas")} description={tx("Las diapositivas se crean en la versión principal y aquí se adaptan.")} />;
  const byKey = new Map((translations.data ?? []).map((t) => [t.entityKey, t]));
  const orderOf = (s: Slide) => Number(byKey.get(String(s.id))?.fields.sortOrder ?? s.sortOrder);
  const ordered = [...list].sort((a, b) => orderOf(a) - orderOf(b) || a.id - b.id);

  const refresh = () => Promise.all([utils.cms.contentTranslations.invalidate(), utils.public.getSlideshowItems.invalidate()]);
  /** Guarda y publica en ese idioma. Sin ningún campo propio, vuelve a verse como la principal. */
  const apply = async (slide: Slide, fields: Record<string, string>) => {
    const key = String(slide.id);
    const clean = Object.fromEntries(Object.entries(fields).filter(([, v]) => v.trim()));
    await save.mutateAsync({ entityType: "slide", entityKey: key, locale, fields: clean });
    if (Object.keys(clean).length) await validate.mutateAsync({ entityType: "slide", entityKey: key, locale });
  };
  const run = async (work: () => Promise<unknown>) => {
    try {
      await work();
      toast.success(tx("Guardado en {language}", { language }));
    } catch (e) {
      toast.error((e as Error).message);
    }
    await refresh();
  };
  const move = (index: number, dir: -1 | 1) => {
    const next = [...ordered];
    const other = index + dir;
    if (other < 0 || other >= next.length) return;
    [next[index], next[other]] = [next[other]!, next[index]!];
    void run(async () => {
      for (let i = 0; i < next.length; i++) await apply(next[i]!, { ...(byKey.get(String(next[i]!.id))?.fields ?? {}), sortOrder: String((i + 1) * 10) });
    });
  };
  const busy = save.isPending || validate.isPending || unvalidate.isPending;

  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">{tx("Adapta cada diapositiva en {language}. Lo que dejes vacío se ve como en la principal. Los cambios se aplican al guardar.", { language })}</p>
      {ordered.map((s, i) => (
        <SlideCard
          key={s.id}
          slide={s}
          locale={locale}
          fields={byKey.get(String(s.id))?.fields ?? {}}
          published={byKey.get(String(s.id))?.status === "validated"}
          busy={busy}
          first={i === 0}
          last={i === ordered.length - 1}
          onMove={(dir) => move(i, dir)}
          onSave={(fields) => void run(() => apply(s, fields))}
          onReset={() => void run(() => unvalidate.mutateAsync({ entityType: "slide", entityKey: String(s.id), locale }))}
        />
      ))}
    </div>
  );
}

function SlideCard({ slide, locale, fields, published, busy, first, last, onMove, onSave, onReset }: {
  slide: Slide; locale: string; fields: Record<string, string>; published: boolean; busy: boolean; first: boolean; last: boolean;
  onMove: (dir: -1 | 1) => void; onSave: (fields: Record<string, string>) => void; onReset: () => void;
}) {
  const tx = useStudioText();
  const [form, setForm] = useState<Record<string, string>>(fields);
  const stored = JSON.stringify(fields);
  useEffect(() => setForm(JSON.parse(stored)), [stored]);
  const image = form.imageUrl || slide.imageUrl || "";
  return (
    <section className="space-y-3 rounded-xl border border-border bg-background p-4">
      <div className="flex flex-wrap items-center gap-2">
        {image && <img src={image} alt="" aria-hidden="true" className="h-12 w-20 rounded object-cover" />}
        <h3 className="min-w-0 flex-1 overflow-hidden text-ellipsis whitespace-nowrap font-medium">{form.title || slide.title || tx("Diapositiva {n}", { n: slide.id })}</h3>
        <StatusBadge tone={published ? "success" : "neutral"}>{published ? tx("Adaptada") : tx("Como la principal")}</StatusBadge>
        {!slide.isActive && <StatusBadge tone="warning">{tx("Oculta")}</StatusBadge>}
        <Button type="button" size="icon" variant="ghost" aria-label={tx("Mover arriba")} disabled={busy || first} onClick={() => onMove(-1)}><ArrowUp className="h-4 w-4" aria-hidden="true" /></Button>
        <Button type="button" size="icon" variant="ghost" aria-label={tx("Mover abajo")} disabled={busy || last} onClick={() => onMove(1)}><ArrowDown className="h-4 w-4" aria-hidden="true" /></Button>
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        {FIELDS.map(([name, label]) => {
          const id = `slide-${slide.id}-${name}`;
          const original = (slide[name] as string | null | undefined) ?? "";
          return (
            <div key={name} className="space-y-1">
              <Label htmlFor={id}>{tx(label)}</Label>
              {name === "description" || name === "subtitle"
                ? <Textarea id={id} lang={locale} rows={2} value={form[name] ?? ""} placeholder={original} onChange={(e) => setForm({ ...form, [name]: e.target.value })} />
                : <Input id={id} lang={locale} value={form[name] ?? ""} placeholder={original} onChange={(e) => setForm({ ...form, [name]: e.target.value })} />}
            </div>
          );
        })}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="button" disabled={busy} onClick={() => onSave(form)}>{tx("Guardar en {language}", { language: localeAutonym(locale) })}</Button>
        {published && <Button type="button" variant="ghost" disabled={busy} onClick={onReset}>{tx("Volver a la principal")}</Button>}
      </div>
    </section>
  );
}
