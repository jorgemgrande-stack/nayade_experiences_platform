/**
 * Elephant Studio: el documento que se edita (los bloques de una página) con deshacer y rehacer (history.ts), y su
 * autoguardado como BORRADOR. Nada de lo que se edita llega a la web hasta que la persona pulsa «Publicar».
 */
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { trpc } from "@/lib/trpc";
import type { PageBlock } from "@shared/pageBlocks";
import { mapBlock, syncSectionColumns } from "@shared/studio/tree";
import { createSerialQueue } from "@shared/studio/serialQueue";
import { sameContent } from "@shared/studio/sameContent";
import { autosaveDelay, isRetryableSaveError, retryDelay } from "@shared/studio/autosave";
import { withTimeout } from "@shared/studio/withTimeout";
import { docReducer, initialDoc as initial } from "./history";
import { isRewinding } from "@/lib/studio/fieldUndo";

/** Si la red no responde en este tiempo, el guardado falla (botón Reintentar) en vez de quedarse en «Guardando…». */
const SAVE_TIMEOUT_MS = 20_000;
/** Tope de las peticiones de las demás operaciones de la cola: una colgada no puede dejar el guardado bloqueado. */
const REQUEST_TIMEOUT_MS = 30_000;
/**
 * Se pone en la PETICIÓN, no en la tarea entera: si vence, la tarea termina ahí y una respuesta que llegue tarde no toca
 * el editor (si el servidor sí la aplicó, el siguiente guardado avisa de que la página ha cambiado).
 */
export const limitRequest = <R,>(p: Promise<R>): Promise<R> => withTimeout(p, REQUEST_TIMEOUT_MS, "El servidor no responde: vuelve a intentarlo");

export type SaveStatus = "idle" | "pending" | "saving" | "saved" | "error";

// La copia local de un idioma va aparte: recuperarla nunca puede volcar sus textos en la principal
const backupKey = (slug: string, locale: string | null) => `studio-copia-local:${slug}${locale ? `@${locale}` : ""}`;
/** ¿El error del servidor es «otra sesión ha guardado antes»? */
export const isConflict = (e: unknown) => (e as { data?: { code?: string } } | null)?.data?.code === "CONFLICT";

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
    return { blocks: version.blocks, source: source as "draft" | "published" | "converted" | "empty", draftSavedAt: version.savedAt, hasDraft: version.state === "changes" || (version.state === "draft"), token: version.token };
  }, [translation.data, version]);
  const editor = locale
    ? { data: translationData, isFetching: translation.isFetching, error: translation.error, refetch: translation.refetch }
    : {
        data: principalEditor.data && { ...principalEditor.data, hasDraft: principalEditor.data.source === "draft" },
        isFetching: principalEditor.isFetching, error: principalEditor.error, refetch: principalEditor.refetch,
      };
  // Sin conexión el guardado debe FALLAR al momento (y avisar), no quedarse esperando a que vuelva la red: con el modo de
  // red por defecto de la biblioteca la petición se pausa y el indicador se queda para siempre en «Guardando…».
  const saveDraft = trpc.cms.savePageDraft.useMutation({ networkMode: "always" });
  const saveTranslation = trpc.cms.saveTranslationBlocks.useMutation({ networkMode: "always" });
  // ¿Hay conexión? Lo avisa el navegador; al volver, lo que quedó sin guardar se guarda solo
  const [offline, setOffline] = useState(() => typeof navigator !== "undefined" && navigator.onLine === false);
  const [state, dispatch] = useReducer(docReducer, initial);
  const [status, setStatus] = useState<SaveStatus>("idle");
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Si hay un borrador guardado sin publicar (se sabe al momento, sin esperar a que se refresque la lista de páginas)
  const [hasDraft, setHasDraft] = useState(false);
  // Qué versión del servidor tiene delante este editor (cambia con cada guardado, publicación o recuperación, de cualquier sesión)
  const tokenRef = useRef<string | null>(null);
  // Otra sesión ha cambiado la página: no se guarda nada más hasta que la persona decida (su trabajo local se conserva)
  const [conflict, setConflict] = useState(false);
  const conflictRef = useRef(false);
  conflictRef.current = conflict;
  const [backup, setBackup] = useState<PageBlock[] | null>(null);
  const savedRevision = useRef(0);
  // Última foto guardada en el servidor y guardado en vuelo: deshacer hasta ella no deja nada «sin guardar»
  const savedBlocks = useRef<PageBlock[] | null>(null);
  const inFlight = useRef(false);
  const loadedFor = useRef<string | null>(null);
  // Primer cambio aún sin enviar (tope de espera del autoguardado) y reintentos automáticos tras un fallo
  const pendingSince = useRef<number | null>(null);
  const retries = useRef(0);
  const retryable = useRef(false);
  const stateRef = useRef(state);
  stateRef.current = state;
  const slugRef = useRef(slug);
  slugRef.current = slug;

  // Al abrir una página: su borrador, o lo publicado, o su contenido antiguo convertido a bloques
  useEffect(() => {
    if (!slug || !editor.data || loadedFor.current === slug || editor.isFetching) return;
    loadedFor.current = slug;
    savedRevision.current = 0;
    pendingSince.current = null;
    retries.current = 0;
    savedBlocks.current = editor.data.blocks as PageBlock[];
    tokenRef.current = (editor.data as { token?: string }).token ?? null;
    setConflict(false);
    try {
      const raw = typeof window !== "undefined" ? window.localStorage.getItem(backupKey(slug, locale)) : null;
      setBackup(raw ? (JSON.parse(raw) as PageBlock[]) : null);
    } catch {
      setBackup(null);
    }
    dispatch({ type: "load", blocks: editor.data.blocks as PageBlock[] });
    setStatus("idle");
    setError(null);
    setHasDraft(editor.data.hasDraft);
    setSavedAt(editor.data.draftSavedAt ? new Date(editor.data.draftSavedAt) : null);
  }, [slug, editor.data, editor.isFetching]);

  const pendingChanges = (s: { revision: number; blocks: PageBlock[] }) =>
    s.revision !== savedRevision.current && (inFlight.current || !savedBlocks.current || !sameContent(s.blocks, savedBlocks.current));
  const dirty = pendingChanges(state);

  // La función de guardar es estable: el autoguardado solo se programa al cambiar el documento. Si un guardado falla se
  // reintenta unas pocas veces (autosave.ts), con el siguiente cambio o con «Guardar»
  const mutateRef = useRef<(v: { slug: string; blocks: PageBlock[]; baseToken?: string | null; force?: boolean }) => Promise<{ token?: string } | unknown>>(saveDraft.mutateAsync);
  mutateRef.current = locale ? (v) => saveTranslation.mutateAsync({ ...v, locale }) : saveDraft.mutateAsync;

  /** Guarda una copia del trabajo local fuera del servidor: nunca se pierde por resolver un conflicto. */
  const keepLocalCopy = useCallback((blocks: PageBlock[]) => {
    const target = slugRef.current;
    if (!target) return;
    try {
      window.localStorage.setItem(backupKey(target, locale), JSON.stringify(blocks));
    } catch { /* sin espacio: el trabajo sigue en pantalla */ }
    setBackup(blocks);
  }, [locale]);

  const raiseConflict = useCallback(() => {
    keepLocalCopy(stateRef.current.blocks);
    setConflict(true);
    setStatus("error");
    setError("Esta página ha cambiado en otra pestaña o por otra persona.");
  }, [keepLocalCopy]);

  const runSave = useCallback(async (force = false): Promise<boolean> => {
    const s = stateRef.current;
    const target = slugRef.current;
    if (!target || loadedFor.current !== target) return false;
    if (conflictRef.current && !force) return false;
    if (s.revision === savedRevision.current) return true;
    // Lo que se escriba a partir de aquí cuenta un plazo nuevo
    pendingSince.current = null;
    // Deshecho hasta lo último guardado: no hay nada que enviar
    if (!force && savedBlocks.current && sameContent(s.blocks, savedBlocks.current)) {
      savedRevision.current = s.revision;
      retries.current = 0;
      setError(null);
      setStatus("saved");
      return true;
    }
    setStatus("saving");
    inFlight.current = true;
    try {
      const r = (await withTimeout(mutateRef.current({ slug: target, blocks: s.blocks, baseToken: tokenRef.current, force }), SAVE_TIMEOUT_MS, "El servidor no responde: no se ha podido guardar el borrador")) as { token?: string; hasDraft?: boolean } | undefined;
      // La respuesta de un guardado de otra página (o de una carga anterior) no toca el estado de la página actual
      if (loadedFor.current !== target) return false;
      if (r?.token) tokenRef.current = r.token;
      if (force) setConflict(false);
      savedRevision.current = s.revision;
      savedBlocks.current = s.blocks;
      retries.current = 0;
      setHasDraft(r?.hasDraft ?? true);
      setSavedAt(new Date());
      setError(null);
      setStatus(stateRef.current.revision === s.revision ? "saved" : "pending");
      void utils.cms.sitePages.invalidate();
      void utils.cms.pagesOverview.invalidate();
      return true;
    } catch (e) {
      if (isConflict(e)) {
        raiseConflict();
        return false;
      }
      retryable.current = isRetryableSaveError(e);
      setStatus("error");
      setError((e as Error).message || "No se ha podido guardar el borrador");
      // No se sabe qué llegó al servidor: la próxima vez se envía aunque coincida con la foto anterior
      savedBlocks.current = null;
      return false;
    } finally {
      inFlight.current = false;
    }
  }, [utils, locale, raiseConflict]);

  // Los guardados se encadenan: nunca hay dos en vuelo con la misma base. Un segundo autoguardado espera al primero, lee el
  // documento VIGENTE y el token que devolvió el servidor; si ya no hay nada que guardar, no hace nada. Así un guardado
  // propio no choca con el anterior (falso aviso «esta página ha cambiado en otro sitio»).
  const saveQueue = useRef(createSerialQueue());
  const save = useCallback((force = false): Promise<boolean> => saveQueue.current(() => runSave(force)), [runSave]);
  /**
   * Publicar, importar, recuperar o descartar también cambian la versión del servidor: pasan por la MISMA cola que el
   * guardado. Dentro de la tarea se lee `snapshot()` (documento y token vigentes) y NO se llama a `save` (se bloquearía).
   */
  const exclusive = useCallback(<R,>(task: () => Promise<R>): Promise<R> => saveQueue.current(task) as Promise<R>, []);
  // Cuántas veces se ha adoptado aquí la versión de otra sesión: publicar no debe enviar algo que la persona no ha visto
  const adopted = useRef(0);
  const snapshot = useCallback(() => ({ blocks: stateRef.current.blocks, revision: stateRef.current.revision, token: tokenRef.current, adopted: adopted.current }), []);

  // Se pierde y se recupera la conexión: se avisa y, al volver, se guarda lo pendiente sin que la persona tenga que hacer nada
  const saveAgain = useRef(save);
  saveAgain.current = save;
  useEffect(() => {
    const goOffline = () => setOffline(true);
    const goOnline = () => {
      setOffline(false);
      if (!conflictRef.current && stateRef.current.revision !== savedRevision.current) void saveAgain.current();
    };
    window.addEventListener("offline", goOffline);
    window.addEventListener("online", goOnline);
    return () => {
      window.removeEventListener("offline", goOffline);
      window.removeEventListener("online", goOnline);
    };
  }, []);

  // Al volver a la pestaña: si otra sesión ha cambiado la página, se detecta ya (sin esperar a guardar)
  useEffect(() => {
    if (!slug) return;
    const check = async () => {
      if (document.visibilityState !== "visible" || loadedFor.current !== slug || conflictRef.current || tokenRef.current == null) return;
      if (navigator.onLine === false) return;
      // En la cola: con un guardado propio en vuelo, el token del servidor aún no habría llegado y parecería ajeno
      await exclusive(async () => {
      if (loadedFor.current !== slug || conflictRef.current) return;
      try {
        const token = locale
          ? (await limitRequest(utils.cms.translationStudio.fetch({ slug, locale }, { staleTime: 0 }))).version?.token
          : ((await limitRequest(utils.cms.pageEditor.fetch({ slug }, { staleTime: 0 }))) as { token?: string } | null)?.token;
        if (!token || token === tokenRef.current || loadedFor.current !== slug) return;
        if (stateRef.current.revision === savedRevision.current) {
          // Sin cambios locales pendientes: se adopta lo que hay en el servidor
          loadedFor.current = null;
          adopted.current++;
          if (locale) await utils.cms.translationStudio.invalidate({ slug, locale });
          else await utils.cms.pageEditor.invalidate({ slug });
        } else raiseConflict();
      } catch { /* sin red: se comprobará al guardar */ }
      });
    };
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", check);
    return () => {
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, [slug, locale, utils, raiseConflict, exclusive]);

  // Autoguardado del borrador poco después del último cambio
  useEffect(() => {
    // En pausa mientras se pregunta qué hacer con los cambios pendientes
    if (paused || conflict || state.revision === savedRevision.current || loadedFor.current !== slug) return;
    setStatus((st) => (st === "saving" ? st : "pending"));
    const now = Date.now();
    pendingSince.current ??= now;
    const t = setTimeout(() => void save(), autosaveDelay(now, pendingSince.current));
    return () => clearTimeout(t);
  }, [state.revision, slug, save, paused, conflict]);

  // Tras un fallo de red o del servidor se reintenta solo, unas pocas veces y cada vez más tarde
  useEffect(() => {
    if (status !== "error" || paused || conflict || offline || !retryable.current || loadedFor.current !== slug) return;
    const wait = retryDelay(retries.current);
    if (wait === null) return;
    const t = setTimeout(() => {
      retries.current++;
      void save();
    }, wait);
    return () => clearTimeout(t);
  }, [status, slug, save, paused, conflict, offline]);

  /** Descarta lo que aún no se ha guardado: a partir de aquí este editor no escribe nada más. */
  const abandon = useCallback(() => {
    loadedFor.current = null;
    savedRevision.current = stateRef.current.revision;
    savedBlocks.current = stateRef.current.blocks;
  }, []);

  // El documento vigente se actualiza al instante (no al siguiente renderizado): un guardado que llega justo después de un
  // cambio (Ctrl+S mientras se escribe, cambio de bloque, publicar) siempre incluye ese cambio.
  const dispatchNow = useCallback((action: Parameters<typeof dispatch>[0]) => {
    stateRef.current = docReducer(stateRef.current, action);
    dispatch(action);
  }, []);
  const change = useCallback((blocks: PageBlock[], coalesceKey?: string) => dispatchNow({ type: "change", blocks, coalesceKey, rewind: isRewinding() }), [dispatchNow]);
  /**
   * Cambia un bloque a partir de su versión VIGENTE (lo usan el inspector, el lienzo y las subidas), esté en la página
   * o dentro de una columna. Si es una sección y cambia su reparto, sus columnas se ajustan sin perder contenido.
   */
  const updateBlock = useCallback(
    (id: string, fn: (b: PageBlock) => PageBlock, coalesceKey?: string) =>
      dispatchNow({ type: "apply", fn: (blocks) => mapBlock(blocks, id, (b) => syncSectionColumns(fn(b))), coalesceKey, rewind: isRewinding() }),
    [dispatchNow],
  );

  /** Tras publicar (sin borrador) o recuperar una versión (queda como borrador) en el servidor: lo del editor ya está guardado. */
  const markSaved = useCallback((draftRemains: boolean, token?: string, revision = stateRef.current.revision) => {
    if (token) tokenRef.current = token;
    // `revision`: la que se envió. Lo escrito mientras tanto sigue pendiente y lo recoge el autoguardado.
    savedRevision.current = revision;
    if (stateRef.current.revision === revision) pendingSince.current = null;
    // Con cambios escritos mientras tanto no se sabe cuál era la foto enviada: manda el número de cambios
    savedBlocks.current = stateRef.current.revision === revision ? stateRef.current.blocks : null;
    setHasDraft(draftRemains);
    setStatus(stateRef.current.revision === revision ? "idle" : "pending");
    setSavedAt(new Date());
  }, []);

  /** Vuelve a cargar la página desde el servidor (al descartar el borrador). */
  const reload = useCallback(async () => {
    loadedFor.current = null;
    setConflict(false);
    const target = slugRef.current ?? "";
    if (locale) await utils.cms.translationStudio.invalidate({ slug: target, locale });
    else await utils.cms.pageEditor.invalidate({ slug: target });
  }, [utils, locale]);

  const saveNow = useCallback(() => save(false), [save]);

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
    /** El navegador dice que no hay conexión: el estado «No se ha guardado» es por eso y se resuelve solo al volver. */
    offline,
    savedAt,
    error,
    save: saveNow,
    /** Versión del servidor sobre la que se edita (para publicar o recuperar sin pisar otros cambios). */
    token: tokenRef.current,
    conflict,
    /** El servidor ha rechazado una operación porque la página cambió: se conserva el trabajo y se pregunta. */
    reportConflict: raiseConflict,
    /** Resolver: conservar lo mío (sobrescribe lo que guardó la otra sesión). */
    keepMine: () => save(true),
    /** Resolver: cargar lo último del servidor; mi trabajo queda como copia local recuperable. */
    loadTheirs: async () => {
      keepLocalCopy(stateRef.current.blocks);
      await reload();
    },
    backup,
    /** Vuelve a poner en el editor la copia local guardada (queda como cambio pendiente). */
    restoreBackup: () => {
      if (!backup) return;
      dispatch({ type: "change", blocks: backup });
      const target = slugRef.current;
      if (target) try { window.localStorage.removeItem(backupKey(target, locale)); } catch { /* nada */ }
      setBackup(null);
    },
    discardBackup: () => {
      const target = slugRef.current;
      if (target) try { window.localStorage.removeItem(backupKey(target, locale)); } catch { /* nada */ }
      setBackup(null);
    },
    markSaved,
    exclusive,
    snapshot,
    reload,
    abandon,
    /** Datos de la versión de idioma (null en la principal o mientras cargan). */
    translation: locale ? translation.data ?? null : null,
  };
}
