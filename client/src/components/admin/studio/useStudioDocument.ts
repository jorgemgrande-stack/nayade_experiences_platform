/**
 * Elephant Studio: el documento que se edita (los bloques de una página) con deshacer y rehacer (history.ts), y su
 * autoguardado como BORRADOR. Nada de lo que se edita llega a la web hasta que la persona pulsa «Publicar».
 */
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { trpc } from "@/lib/trpc";
import type { PageBlock } from "@shared/pageBlocks";
import { mapBlock, syncSectionColumns } from "@shared/studio/tree";
import { docReducer, initialDoc as initial } from "./history";

const AUTOSAVE_MS = 1500;

export type SaveStatus = "idle" | "pending" | "saving" | "saved" | "error";

/**
 * `locale`: idioma adicional que se edita, o null para la versión principal. Es fijo durante toda la vida del editor
 * (al cambiar de idioma se monta otro), de modo que un guardado nunca puede acabar en otra versión.
 */
export function useStudioDocument(slug: string | null, locale: string | null = null, paused = false) {
  const utils = trpc.useUtils();
  const principalEditor = trpc.cms.pageEditor.useQuery({ slug: slug ?? "" }, { enabled: !!slug && !locale, refetchOnWindowFocus: false, refetchOnMount: "always" });
  const translation = trpc.cms.translationStudio.useQuery({ slug: slug ?? "", locale: locale ?? "" }, { enabled: !!slug && !!locale, refetchOnWindowFocus: false, refetchOnMount: "always", retry: false });
  const version = translation.data?.version;
  const translationData = useMemo(() => {
    if (!translation.data) return undefined;
    if (!version) return null;
    const source: "draft" | "published" = version.state === "published" ? "published" : "draft";
    return { blocks: version.blocks, source: source as "draft" | "published" | "converted" | "empty", draftSavedAt: version.savedAt, hasDraft: version.state === "changes" || (version.state === "draft") };
  }, [translation.data, version]);
  const editor = locale
    ? { data: translationData, isFetching: translation.isFetching, error: translation.error, refetch: translation.refetch }
    : {
        data: principalEditor.data && { ...principalEditor.data, hasDraft: principalEditor.data.source === "draft" },
        isFetching: principalEditor.isFetching, error: principalEditor.error, refetch: principalEditor.refetch,
      };
  const saveDraft = trpc.cms.savePageDraft.useMutation();
  const saveTranslation = trpc.cms.saveTranslationBlocks.useMutation();
  const [state, dispatch] = useReducer(docReducer, initial);
  const [status, setStatus] = useState<SaveStatus>("idle");
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Si hay un borrador guardado sin publicar (se sabe al momento, sin esperar a que se refresque la lista de páginas)
  const [hasDraft, setHasDraft] = useState(false);
  const savedRevision = useRef(0);
  const loadedFor = useRef<string | null>(null);
  const stateRef = useRef(state);
  stateRef.current = state;
  const slugRef = useRef(slug);
  slugRef.current = slug;

  // Al abrir una página: su borrador, o lo publicado, o su contenido antiguo convertido a bloques
  useEffect(() => {
    if (!slug || !editor.data || loadedFor.current === slug || editor.isFetching) return;
    loadedFor.current = slug;
    savedRevision.current = 0;
    dispatch({ type: "load", blocks: editor.data.blocks as PageBlock[] });
    setStatus("idle");
    setError(null);
    setHasDraft(editor.data.hasDraft);
    setSavedAt(editor.data.draftSavedAt ? new Date(editor.data.draftSavedAt) : null);
  }, [slug, editor.data, editor.isFetching]);

  const dirty = state.revision !== savedRevision.current;

  // La función de guardar es estable: el autoguardado solo se programa al cambiar el documento (si un guardado falla,
  // no se reintenta en bucle; se reintenta con el siguiente cambio o con «Guardar»)
  const mutateRef = useRef<(v: { slug: string; blocks: PageBlock[] }) => Promise<unknown>>(saveDraft.mutateAsync);
  mutateRef.current = locale ? (v) => saveTranslation.mutateAsync({ ...v, locale }) : saveDraft.mutateAsync;

  const save = useCallback(async (): Promise<boolean> => {
    const s = stateRef.current;
    const target = slugRef.current;
    if (!target || loadedFor.current !== target) return false;
    if (s.revision === savedRevision.current) return true;
    setStatus("saving");
    try {
      await mutateRef.current({ slug: target, blocks: s.blocks });
      savedRevision.current = s.revision;
      setHasDraft(true);
      setSavedAt(new Date());
      setError(null);
      setStatus(stateRef.current.revision === s.revision ? "saved" : "pending");
      void utils.cms.sitePages.invalidate();
      void utils.cms.pagesOverview.invalidate();
      return true;
    } catch (e) {
      setStatus("error");
      setError((e as Error).message || "No se ha podido guardar el borrador");
      return false;
    }
  }, [utils]);

  // Autoguardado del borrador poco después del último cambio
  useEffect(() => {
    // En pausa mientras se pregunta qué hacer con los cambios pendientes
    if (paused || state.revision === savedRevision.current || loadedFor.current !== slug) return;
    setStatus((st) => (st === "saving" ? st : "pending"));
    const t = setTimeout(() => void save(), AUTOSAVE_MS);
    return () => clearTimeout(t);
  }, [state.revision, slug, save, paused]);

  /** Descarta lo que aún no se ha guardado: a partir de aquí este editor no escribe nada más. */
  const abandon = useCallback(() => {
    loadedFor.current = null;
    savedRevision.current = stateRef.current.revision;
  }, []);

  // El documento vigente se actualiza al instante (no al siguiente renderizado): un guardado que llega justo después de un
  // cambio (Ctrl+S mientras se escribe, cambio de bloque, publicar) siempre incluye ese cambio.
  const dispatchNow = useCallback((action: Parameters<typeof dispatch>[0]) => {
    stateRef.current = docReducer(stateRef.current, action);
    dispatch(action);
  }, []);
  const change = useCallback((blocks: PageBlock[], coalesceKey?: string) => dispatchNow({ type: "change", blocks, coalesceKey }), [dispatchNow]);
  /**
   * Cambia un bloque a partir de su versión VIGENTE (lo usan el inspector, el lienzo y las subidas), esté en la página
   * o dentro de una columna. Si es una sección y cambia su reparto, sus columnas se ajustan sin perder contenido.
   */
  const updateBlock = useCallback(
    (id: string, fn: (b: PageBlock) => PageBlock, coalesceKey?: string) =>
      dispatchNow({ type: "apply", fn: (blocks) => mapBlock(blocks, id, (b) => syncSectionColumns(fn(b))), coalesceKey }),
    [dispatchNow],
  );

  /** Tras publicar (sin borrador) o recuperar una versión (queda como borrador) en el servidor: lo del editor ya está guardado. */
  const markSaved = useCallback((draftRemains: boolean) => {
    savedRevision.current = stateRef.current.revision;
    setHasDraft(draftRemains);
    setStatus("idle");
    setSavedAt(new Date());
  }, []);

  /** Vuelve a cargar la página desde el servidor (al descartar el borrador). */
  const reload = useCallback(async () => {
    loadedFor.current = null;
    const target = slugRef.current ?? "";
    if (locale) await utils.cms.translationStudio.invalidate({ slug: target, locale });
    else await utils.cms.pageEditor.invalidate({ slug: target });
  }, [utils, locale]);

  return {
    editor,
    loaded: !!slug && loadedFor.current === slug && !!editor.data,
    blocks: state.blocks,
    canUndo: state.past.length > 0,
    canRedo: state.future.length > 0,
    undo: () => dispatchNow({ type: "undo" }),
    redo: () => dispatchNow({ type: "redo" }),
    change,
    updateBlock,
    dirty,
    hasDraft,
    status,
    savedAt,
    error,
    save,
    markSaved,
    reload,
    abandon,
    /** Datos de la versión de idioma (null en la principal o mientras cargan). */
    translation: locale ? translation.data ?? null : null,
  };
}
