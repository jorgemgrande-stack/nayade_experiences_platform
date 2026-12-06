/**
 * Entradas del blog en un idioma adicional: cada entrada se traduce y se publica por su cuenta, con su propia
 * dirección (`/<idioma>/blog/<dirección>`) y su SEO. Una entrada sin traducción publicada no aparece en la web de ese
 * idioma (nada de mezclar textos). Guardar deja la traducción en borrador; publicarla la pone en la web.
 */
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { ChevronDown, ChevronRight } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { PanelEmpty, PanelError, PanelLoading } from "@/components/admin/PanelStates";
import { StatusBadge } from "@/components/admin/PanelUi";
import { localeAutonym } from "@/hooks/useSiteLocale";
import { useStudioText } from "@/components/admin/studio/useStudioText";
import { BLOG_LIMITS, BLOG_SLUG_RE, slugify } from "@shared/blog";

type Row = { id: number; slug: string; title: string; category: string | null; visibleStatus: "draft" | "scheduled" | "published" };
type Fields = Record<string, string>;
type Stored = { entityKey: string; status: string; slug?: string | null; fields: Fields };

/** Campos traducibles de una entrada y su límite (los mismos que valida el servidor). */
const TEXT_FIELDS = [
  ["title", "Título", BLOG_LIMITS.title],
  ["excerpt", "Extracto", BLOG_LIMITS.excerpt],
  ["featuredImageAlt", "Texto alternativo de la imagen", BLOG_LIMITS.imageAlt],
  ["category", "Categoría (opcional)", BLOG_LIMITS.category],
  ["metaTitle", "Título SEO", BLOG_LIMITS.metaTitle],
  ["metaDescription", "Descripción SEO", BLOG_LIMITS.metaDescription],
] as const;

export function BlogTranslations({ locale, canWrite }: { locale: string; canWrite: boolean }) {
  const tx = useStudioText();
  const language = localeAutonym(locale);
  const posts = trpc.blog.list.useQuery(undefined, { retry: false });
  const translations = trpc.cms.contentTranslations.useQuery({ entityType: "blog", locale }, { refetchOnMount: "always" });
  const [open, setOpen] = useState<number | null>(null);

  if (posts.isLoading || translations.isLoading) return <PanelLoading label={tx("Cargando entradas…")} />;
  if (posts.isError || translations.isError) return <PanelError error={posts.error ?? translations.error} onRetry={() => { void posts.refetch(); void translations.refetch(); }} />;
  const list = (posts.data ?? []) as Row[];
  if (!list.length) return <PanelEmpty title={tx("Aún no hay entradas")} description={tx("Las entradas se escriben en la versión principal y aquí se traducen.")} />;
  const byKey = new Map(((translations.data ?? []) as Stored[]).map((t) => [t.entityKey, t]));

  return (
    <div className="space-y-2">
      <p className="text-sm text-muted-foreground">{tx("Traduce cada entrada a {language}. Solo las traducciones publicadas se ven en la web de ese idioma, con su propia dirección.", { language })}</p>
      <ul aria-label={tx("Entradas del blog")} className="space-y-2">
        {list.map((p) => {
          const stored = byKey.get(String(p.id));
          const state = !stored || !Object.keys(stored.fields).length ? "missing" : stored.status === "validated" ? "published" : "draft";
          const expanded = open === p.id;
          return (
            <li key={p.id} className="rounded-xl border border-border bg-background">
              <div className="flex flex-wrap items-center gap-2 px-4 py-2.5">
                <button
                  type="button"
                  className="flex min-w-0 flex-1 items-center gap-1.5 text-left font-medium hover:underline"
                  aria-expanded={expanded}
                  onClick={() => setOpen(expanded ? null : p.id)}
                >
                  {expanded ? <ChevronDown className="h-4 w-4 shrink-0" aria-hidden="true" /> : <ChevronRight className="h-4 w-4 shrink-0" aria-hidden="true" />}
                  <span className="min-w-0 overflow-hidden text-ellipsis whitespace-nowrap">{stored?.fields.title || p.title}</span>
                </button>
                {p.visibleStatus !== "published" && <StatusBadge tone="warning">{tx("La principal no está publicada")}</StatusBadge>}
                <StatusBadge tone={state === "published" ? "success" : state === "draft" ? "warning" : "neutral"}>
                  {state === "published" ? tx("Publicada") : state === "draft" ? tx("Borrador") : tx("Sin traducir")}
                </StatusBadge>
              </div>
              {expanded && <PostTranslation post={p} locale={locale} stored={stored} state={state} canWrite={canWrite} />}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function PostTranslation({ post, locale, stored, state, canWrite }: { post: Row; locale: string; stored?: Stored; state: "missing" | "draft" | "published"; canWrite: boolean }) {
  const tx = useStudioText();
  const utils = trpc.useUtils();
  const language = localeAutonym(locale);
  const original = trpc.blog.get.useQuery({ id: post.id }, { retry: false });
  const save = trpc.cms.saveContentTranslation.useMutation();
  const validate = trpc.cms.validateContentTranslation.useMutation();
  const unvalidate = trpc.cms.unvalidateContentTranslation.useMutation();
  const [form, setForm] = useState<Fields>(stored?.fields ?? {});
  const [slug, setSlug] = useState(stored?.slug ?? "");
  const [slugError, setSlugError] = useState("");
  const storedJson = JSON.stringify([stored?.fields ?? {}, stored?.slug ?? ""]);
  useEffect(() => {
    const [f, s] = JSON.parse(storedJson) as [Fields, string];
    setForm(f);
    setSlug(s);
  }, [storedJson]);
  const busy = save.isPending || validate.isPending || unvalidate.isPending;
  const o = (original.data ?? {}) as Partial<Record<string, string | null>>;
  const set = (k: string, v: string) => setForm((f) => ({ ...f, [k]: v }));

  const refresh = () => Promise.all([utils.cms.contentTranslations.invalidate(), utils.blog.publicList.invalidate(), utils.blog.publicGet.invalidate()]);
  const run = async (work: () => Promise<unknown>, done: string) => {
    try {
      await work();
      toast.success(done);
    } catch (e) {
      toast.error((e as Error).message);
    }
    await refresh();
  };
  const write = async () => {
    const wanted = slug.trim() || slugify(form.title ?? "");
    if (wanted && (wanted.length > BLOG_LIMITS.slug || !BLOG_SLUG_RE.test(wanted))) {
      setSlugError(tx("La dirección solo admite minúsculas, números y guiones (por ejemplo, mi-primera-entrada)."));
      throw new Error(tx("Revisa los campos marcados."));
    }
    setSlugError("");
    const fields = Object.fromEntries(Object.entries(form).filter(([, v]) => v.trim()));
    await save.mutateAsync({ entityType: "blog", entityKey: String(post.id), locale, fields, slug: wanted || null });
    return Object.keys(fields).length > 0;
  };
  const saveDraft = () => void run(async () => void (await write()), tx("Borrador guardado en {language}", { language }));
  const publish = () => void run(async () => {
    if (!(await write())) throw new Error(tx("Aún no hay traducción para publicar."));
    await validate.mutateAsync({ entityType: "blog", entityKey: String(post.id), locale });
  }, tx("Publicada en {language}", { language }));
  const withdraw = () => void run(() => unvalidate.mutateAsync({ entityType: "blog", entityKey: String(post.id), locale }), tx("Retirada de {language}", { language }));

  const id = (k: string) => `blog-${post.id}-${locale}-${k}`;
  return (
    <div className="space-y-4 border-t border-border p-4">
      <fieldset disabled={!canWrite || busy} className="space-y-4">
        <div className="grid gap-3 md:grid-cols-2">
          {TEXT_FIELDS.map(([name, label, max]) => (
            <div key={name} className={`space-y-1 ${name === "title" || name === "excerpt" || name === "metaDescription" ? "md:col-span-2" : ""}`}>
              <div className="flex items-center justify-between">
                <Label htmlFor={id(name)}>{tx(label)}</Label>
                <span className={`text-xs ${(form[name] ?? "").length > max ? "text-danger" : "text-muted-foreground"}`}>{(form[name] ?? "").length}/{max}</span>
              </div>
              {name === "excerpt" || name === "metaDescription"
                ? <Textarea id={id(name)} lang={locale} rows={2} value={form[name] ?? ""} placeholder={o[name] ?? ""} onChange={(e) => set(name, e.target.value)} />
                : <Input id={id(name)} lang={locale} value={form[name] ?? ""} placeholder={o[name] ?? ""} onChange={(e) => set(name, e.target.value)} />}
            </div>
          ))}
        </div>
        <div className="space-y-1">
          <Label htmlFor={id("slug")}>{tx("Dirección (slug)")}</Label>
          <div className="flex items-center gap-1">
            <span className="text-sm text-muted-foreground">/{locale}/blog/</span>
            <Input
              id={id("slug")}
              value={slug}
              placeholder={slugify(form.title ?? "") || post.slug}
              aria-invalid={slugError ? true : undefined}
              aria-describedby={`${id("slug")}-hint`}
              onChange={(e) => { setSlug(e.target.value); setSlugError(""); }}
            />
          </div>
          <p id={`${id("slug")}-hint`} className="text-xs text-muted-foreground">{tx("Cada idioma tiene su dirección. Si está vacía, se propone a partir del título. En {language} no hace falta redirigir desde la principal: son direcciones distintas.", { language })}</p>
          {slugError && <p role="alert" className="text-xs text-danger">{slugError}</p>}
        </div>
        <div className="space-y-1">
          <div className="flex items-center justify-between">
            <Label htmlFor={id("content")}>{tx("Texto de la entrada")}</Label>
            <span className={`text-xs ${(form.content ?? "").length > BLOG_LIMITS.content ? "text-danger" : "text-muted-foreground"}`}>{(form.content ?? "").length}/{BLOG_LIMITS.content}</span>
          </div>
          <Textarea id={id("content")} lang={locale} rows={12} value={form.content ?? ""} placeholder={o.content ?? ""} onChange={(e) => set("content", e.target.value)} className="font-mono text-sm" />
          <p className="text-xs text-muted-foreground">{tx("Admite HTML básico, igual que las páginas: títulos (<h2>), párrafos (<p>), listas, negrita, enlaces e imágenes. Los scripts y estilos se eliminan al publicar.")}</p>
        </div>
        <p className="text-xs text-muted-foreground">{tx("La imagen destacada, el autor y la fecha son los de la entrada principal.")}</p>
      </fieldset>
      {canWrite && (
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" disabled={busy} onClick={saveDraft}>{tx("Guardar borrador")}</Button>
          <Button type="button" disabled={busy} onClick={publish}>{tx("Publicar en {language}", { language })}</Button>
          {state === "published" && <Button type="button" variant="ghost" disabled={busy} onClick={withdraw}>{tx("Retirar de {language}", { language })}</Button>}
        </div>
      )}
    </div>
  );
}
