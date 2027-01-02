/**
 * Elephant Studio — el constructor visual de la web de cada empresa (Web › Elephant Studio).
 *
 * Evoluciona el constructor de páginas por bloques: mismos datos (server/pageBuilderDb.ts), mismo saneado y el
 * mismo componente para el lienzo, la vista previa y la web publicada (PageBlocksView). Cuatro zonas:
 *   - barra superior: página, estado, deshacer y rehacer, dispositivo, modo, historial, vista previa y publicar;
 *   - panel izquierdo: biblioteca de módulos y secciones, estructura de la página y navegación del sitio;
 *   - lienzo: la propia web en un marco del ancho del dispositivo, editable directamente;
 *   - inspector: contenido y diseño del bloque seleccionado, o los ajustes de la página.
 *
 * Lo que se edita se guarda solo como BORRADOR; la web cambia únicamente al pulsar «Publicar», y cada publicación
 * queda en el historial para poder recuperarla.
 */
import { moveTargets } from "@shared/studio/moveTargets";
import { CorporateBackButton } from "@/components/CorporateBar";
import { StudioDeviceContext } from "@/components/admin/studio/DeviceDesign";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation } from "wouter";
import { toast } from "sonner";
import {
  ArrowDown, ArrowLeft, ArrowUp, BookmarkPlus, Link2, Puzzle, LayoutTemplate, Check, ChevronDown, CircleAlert, Eye, ExternalLink, History, Keyboard, Loader2, Monitor, MoreHorizontal, PanelLeft, PanelRight, Redo2, Save,
  Columns3, LifeBuoy, Layers2, Maximize2, Minimize2, ScanSearch, SlidersHorizontal, Smartphone, Tablet, Undo2, Upload, X, ZoomIn, ZoomOut,
} from "lucide-react";
import { trpc } from "@/lib/trpc";
import { useStudioWebMcp } from "@/components/admin/studio/useStudioWebMcp";
import { useAdmin2 } from "@/components/be-ui/useAdmin2";
import { useAuth } from "@/_core/hooks/useAuth";
import { AuthRequired, PanelSpinner } from "@/components/auth/AuthRequired";
import { usePanelSubscription } from "@/hooks/usePanelSubscription";
import { studioRouteAccess } from "@shared/studio/routeAccess";
import { useStudioDeniedText, useStudioPermissions } from "@/hooks/useStudioPermissions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useElementWidth } from "@/hooks/useElementWidth";
import { headerActionLabels, planHeaderTools, type HeaderToolId } from "@/lib/studioHeaderFit";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { NOT_NESTABLE, PAGE_LIMITS, PAGE_TEMPLATES, SECTION_MAX_DEPTH, blockLabel, createBlock, duplicateBlock, readBlockText, templateBlocks, type BlockType, type Device, type PageBlock, type PageTemplateKey } from "@shared/pageBlocks";
import { writeCanvasText } from "@shared/studio/canvasText";
import { SECTION_PRESETS, availableModules, moduleDef } from "@shared/studio/modules";
import { modalHref, modalTargetLabel, pageModals, withUniqueModalSlugs } from "@shared/studio/modal";
import { moveStep } from "@shared/studio/canvasNav";
import { CANVAS_STALL_MS } from "@shared/studio/panelStates";
import { collectPriceRefs, prePublishIssues, type PublishIssue } from "@shared/studio/prePublish";
import { classifyOverflow, intentionalIds, overflowMessage } from "@shared/studio/responsiveAv";
import { setOverflowOk } from "@shared/studio/responsive";
import { useActiveBreakpoints, useApplySiteBreakpoints } from "@/hooks/useSiteBreakpoints";
import { OverflowReport, useCustomWidths } from "@/components/admin/studio/OverflowReport";
import { ResponsiveTools } from "@/components/admin/studio/ResponsiveTools";
import { measureCanvasOverflow } from "@/lib/studioOverflow";
import { MeasuresButton } from "@/components/admin/studio/MeasuresPopover";
import { SpacingLayer } from "@/components/admin/studio/SpacingOverlay";
import { ComposeLayer } from "@/components/admin/studio/ComposeLayer";
import { CompositionPanel } from "@/components/admin/studio/CompositionPanel";
import { formNeeds, formStatus } from "@shared/studio/formStatus";
import { duplicateCost, duplicateMany, effectiveIds, groupMany, removeMany, setHiddenOn, type BatchAction } from "@shared/studio/batch";
import { copyLook, pasteLook, readLook } from "@shared/studio/lookClipboard";
import { aliveIds, cleanStack, duplicateGroup, isLocked, moveLockProblem, nextInStack, renameLayer, setLocked, toggleDevice } from "@shared/studio/layerOps";
import { buildComponentClip, pasteComponents, readComponentClip, COMPONENT_CLIPBOARD_KEY } from "@shared/studio/componentClipboard";
import { ReferenceButton, ReferenceLayer, EMPTY_REF, type RefState } from "@/components/admin/studio/ReferenceOverlay";
import { usePublishPriceReview } from "@/lib/priceCatalog";
import { sectionTargets } from "@shared/studio/sectionLinks";
import { asGroup, copyBlocks, groupRun, joinGroupAt, ungrouped } from "@shared/studio/groups";
import { destinationOf, type Destination } from "@shared/studio/insertion";
import { countBlocks, createSection, findBlock, insertBlocks, mapBlock, moveBlock, nestable, placeProblem, removeBlock, walk, type Place } from "@shared/studio/tree";
import { blockSummary } from "@/components/admin/pageBuilder/BlockEditors";
import { QuickInsert } from "@/components/admin/studio/QuickInsert";
import { MediaLibraryDialog } from "@/components/ImageUploader";
import { siteRelativeFileUrl } from "@shared/imageUpload";
import { SITE_TOKEN_LABELS } from "@shared/siteTokenLabels";
import type { LinkTarget } from "@/components/admin/pageBuilder/BlockEditors";
import { BlockInspector, type InspectorTab } from "@/components/admin/studio/Inspector";
import { CollectionFieldsProvider } from "@/components/admin/studio/FieldLink";
import { StudioUndoContext } from "@/lib/studio/undoContext";
import { createFieldUndo } from "@/lib/studio/fieldUndo";
import { HiddenParts, PartInspector, PartSelectionContext, SelectionPath } from "@/components/admin/studio/PartInspector";
import { EffectsPanel } from "@/components/admin/studio/EffectsPanel";
import { InteractionsEditor } from "@/components/admin/studio/InteractionsEditor";
import type { FxPlay } from "@/lib/effects/useEffectsRuntime";
import type { GroupSide } from "@/components/admin/studio/LeftPanel";
import { LeftPanel, revealLibraryGroup, type LeftTab } from "@/components/admin/studio/LeftPanel";
import { ConvertToGlobalDialog, GlobalRefInspector, useGlobalCatalog } from "@/components/admin/studio/GlobalBlocksStudio";
import { CreateComponentDialog } from "@/components/admin/studio/ComponentsStudio";
import { componentIssues } from "@shared/studio/components";
import { replaceRefWithCopy, replaceWithRef } from "@shared/studio/globalBlocks";
import { canCompose, planConversion, replaceWithComposition } from "@shared/studio/componentComposition";
import { GuideCard, markGuide, reopenGuide } from "@/components/admin/studio/Guide";
import { RealPreview } from "@/components/admin/studio/RealPreview";
import { PageSettings, type SitePage } from "@/components/admin/studio/PageSettings";
import { VersionsPanel } from "@/components/admin/studio/VersionsPanel";
import { SiteChromeEditor } from "@/components/admin/studio/SiteChromeEditor";
import { ChromePartPanel } from "@/components/admin/studio/ChromePartPanel";
import { ChromeDraftBar, draftIdentity, isStaleDraft, useChromeDraftState } from "@/components/admin/studio/ChromeDraftBar";
import { parseChromeParts, serializeChromeParts } from "@shared/studio/chrome";
import type { PartStyles } from "@shared/studio/parts";
import { fromServer, WhatsAppButtonEditor, type WhatsappDraft } from "@/components/admin/studio/WhatsAppButtonEditor";
import { normalizeWhatsapp } from "@shared/whatsappButton";
import { ItemFocusContext, type ItemFocus } from "@/components/admin/studio/itemFocus";
import { BrandIdentityEditor } from "@/components/brand/BrandIdentityEditor";
import { StyleImpactPanel } from "@/components/admin/studio/StyleImpactPanel";
import { PanelEmpty, PanelError, PanelLoading } from "@/components/admin/PanelStates";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { moduleIcon } from "@/components/admin/studio/icons";
import { STUDIO_CANVAS_PATH, isFromCanvas, parseDragPayload, type FromCanvas, type ToCanvas } from "@/components/admin/studio/protocol";
import { isConflict, limitRequest, useStudioDocument } from "@/components/admin/studio/useStudioDocument";
import { normalizeVector, type BlockVector } from "@shared/studio/vector";
import { ImportHtmlDialog } from "@/components/admin/studio/ImportHtmlDialog";
import { CatalogManager } from "@/components/admin/studio/CatalogManager";
import { onOpenCatalogManager } from "@/components/admin/studio/catalogEvents";
import { useStudioText } from "@/components/admin/studio/useStudioText";
import { useContentLocale } from "@/hooks/useContentLocale";
import { localeAutonym } from "@/hooks/useSiteLocale";
import { ContentLanguageSelect } from "@/components/admin/content/ContentLanguageSelect";
import { TranslationSettings, type PendingSettings } from "@/components/admin/content/TranslationSettings";
import { useI18n } from "@/i18n/I18nProvider";
import { PREVIEW_WIDTH_MAX, PREVIEW_WIDTH_MIN, PREVIEW_WIDTH_PRESETS, canvasWidthFor, clampPreviewWidth, deviceForWidth, widthFromDrag } from "@shared/studio/previewWidth";

const DEVICES: ReadonlyArray<{ key: Device; label: string; width: number; icon: typeof Monitor }> = [
  { key: "desktop", label: "Ordenador", width: 1280, icon: Monitor },
  { key: "tablet", label: "Tableta", width: 768, icon: Tablet },
  { key: "mobile", label: "Móvil", width: 390, icon: Smartphone },
];
const MODE_KEY = "elephant-studio-modo";
const CLIPBOARD_KEY = COMPONENT_CLIPBOARD_KEY;
const LOOK_KEY = "elephant-studio-aspecto";
/** Pasos del zoom del lienzo */
const ZOOM_STEPS = [0.5, 0.67, 0.75, 0.9, 1, 1.1, 1.25, 1.5];
const ACCENT = "var(--primary)";

function readMode(): boolean {
  try {
    return window.localStorage.getItem(MODE_KEY) === "pro";
  } catch {
    return false;
  }
}

export default function StudioPage({ slug }: { slug?: string }) {
  const { loading, isAuthenticated, user } = useAuth();
  const [location] = useLocation();
  // Admin 2.0: el editor no pasa por AdminLayout; sin esto html[data-be-admin] nunca llega a Studio y su hoja de estilos no se aplica.
  // Solo presentación (shared/admin2.ts): apagada, el editor es el de siempre; no toca el lienzo ni la web pública.
  const { data: publicSettings } = trpc.config.getPublicSettings.useQuery(undefined, { enabled: isAuthenticated, staleTime: 5 * 60 * 1000, refetchOnWindowFocus: false });
  useAdmin2(publicSettings);
  const tx = useStudioText();
  const role = (user as { role?: string } | null)?.role;
  // Quien no es administrador solo consulta los permisos corporativos; el administrador no espera nada
  const corp = trpc.cms.studioPermissions.useQuery(undefined, { enabled: isAuthenticated && !!role && role !== "admin", staleTime: 60_000, refetchOnWindowFocus: false, retry: false });
  // Mismo criterio que el servidor (settings.manage con caída a rol legacy), con el procedimiento que ya existe
  const perms = trpc.auth.myPermissions.useQuery(undefined, { enabled: isAuthenticated && !!role && role !== "admin", staleTime: 60_000, refetchOnWindowFocus: false, retry: false });
  if (loading) return <PanelSpinner />;
  if (!isAuthenticated) return <AuthRequired returnTo={location} />;
  const access = studioRouteAccess({
    role,
    corporate: corp.data,
    corporateSettled: corp.data !== undefined || corp.isError,
    permissions: perms.data,
    permissionsSettled: perms.data !== undefined || perms.isError,
    permissionsFailed: perms.isError,
  });
  if (access === "loading") return <PanelSpinner />;
  if (access === "denied") {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background p-6" data-testid="studio-sin-acceso">
        <PanelEmpty title={tx("Sin acceso a Elephant Studio")} description={tx("Tu usuario no tiene permiso para editar la web. Pide acceso a un administrador.")}>
          <Button asChild variant="outline" size="sm"><Link href="/admin">{tx("Volver al panel")}</Link></Button>
        </PanelEmpty>
      </div>
    );
  }
  return <StudioForLanguage routeSlug={slug ?? null} />;
}

function StudioForLanguage({ routeSlug }: { routeSlug: string | null }) {
  const content = useContentLocale();
  if (!content.ready) return <PanelSpinner />;
  // Un editor distinto por idioma Y por página: ningún guardado, historial, selección, copia local ni respuesta tardía pasa de una página a otra
  return <CollectionFieldsProvider slug={routeSlug}><Studio key={`${content.locale}:${routeSlug ?? ""}`} routeSlug={routeSlug} content={content} /></CollectionFieldsProvider>;
}

function Studio({ routeSlug, content }: { routeSlug: string | null; content: ReturnType<typeof useContentLocale> }) {
  const tx = useStudioText();
  // Editar y publicar son permisos distintos: sin permiso de publicación se edita y se guarda, pero no se publica ni se restaura (el servidor lo exige igualmente)
  const perms = useStudioPermissions();
  const denied = useStudioDeniedText();
  // Tipografía propia del editor; va en body para que llegue a los diálogos. El lienzo es otro documento
  useEffect(() => {
    document.body.classList.add("studio-ui");
    return () => document.body.classList.remove("studio-ui");
  }, []);
  /** Idioma adicional que se edita (null: versión principal). */
  const lang = content.translation;
  const langName = content.multilingual ? localeAutonym(content.locale) : "";
  const [switchTo, setSwitchTo] = useState<string | null>(null);
  const settingsPending = useRef<PendingSettings>(null);
  const { format } = useI18n();
  const utils = trpc.useUtils();
  useStudioWebMcp();
  const [, navigate] = useLocation();
  const pagesQ = trpc.cms.sitePages.useQuery(undefined, { refetchOnWindowFocus: false });
  const pages = (pagesQ.data ?? []) as SitePage[];
  const overview = trpc.cms.pagesOverview.useQuery(undefined, { enabled: content.multilingual, refetchOnWindowFocus: false });
  const homeSlug = pages.find((p) => p.isHome)?.slug ?? null;
  const slug = routeSlug ?? homeSlug;
  const page = pages.find((p) => p.slug === slug);
  // La página se carga por su dirección (una recién creada puede no estar aún en la lista de páginas en caché)
  const doc = useStudioDocument(slug, lang, switchTo !== null);
  const tr = doc.translation;
  const version = tr?.version ?? null;
  /** Falta la versión de esta página en el idioma elegido. */
  const missingVersion = !!lang && !!tr && !tr.version;
  /** Título editorial y estado de cada página en el idioma del contenido (listas y enlaces del editor). */
  const localized = useMemo(() => {
    if (!lang) return pages;
    const byslug = new Map((overview.data?.pages ?? []).map((p) => [p.slug, p.versions.find((v) => v.locale === lang)]));
    return pages.map((p) => {
      const v = byslug.get(p.slug);
      return { ...p, title: v?.title ?? p.title, isPublished: v?.state === "published" || v?.state === "changes", hasDraft: v?.state === "changes" };
    });
  }, [pages, overview.data, lang]);
  const pageTitle = (lang ? version?.title ?? localized.find((p) => p.slug === slug)?.title : page?.title) ?? tx("Página");
  const tokens = trpc.cms.studioTokens.useQuery(undefined, { staleTime: 60_000, refetchOnWindowFocus: false });
  // Migas de la página para el lienzo: las calcula el servidor con el título actual, esté o no publicada
  const pageCrumbs = trpc.cms.pagePreview.useQuery({ slug: slug ?? "", ...(lang ? { locale: lang } : {}) }, { enabled: !!slug, retry: false, refetchOnWindowFocus: false, select: (d) => d?.pageCrumbs ?? null }).data ?? null;
  const subscription = usePanelSubscription();
  const subReady = subscription.mode !== "loading";
  const modules = useMemo(() => (subReady ? availableModules(subscription.can) : availableModules(() => false)), [subReady, subscription.mode, subscription.data]); // eslint-disable-line react-hooks/exhaustive-deps
  const presets = useMemo(() => SECTION_PRESETS.filter((p) => !p.capability || (subReady && subscription.can(p.capability))), [subReady, subscription.mode, subscription.data]); // eslint-disable-line react-hooks/exhaustive-deps

  const [selectedId, setSelectedId] = useState<string | null>(null);
  // ES-035: selección múltiple (solo del editor, no se guarda; el primero es el bloque seleccionado), asas sobre el lienzo y proporción bloqueada
  const [group, setGroup] = useState<string[]>([]);
  const [composeOn, setComposeOn] = useState(true);
  const [keepRatio, setKeepRatio] = useState(false);
  const [itemFocus, setItemFocus] = useState<ItemFocus | null>(null);
  /** Parte del bloque seleccionado (titular, subtítulo, botón…) cuyos controles se ven en el inspector */
  const [selectedPart, setSelectedPart] = useState<{ blockId: string; key: string } | null>(null);
  // Botón flotante de WhatsApp: su panel no tapa el lienzo, que pinta lo que se está editando
  const [waOpen, setWaOpen] = useState(false);
  // Catálogo propio de la empresa: se abre desde Sitio › Catálogo y desde el selector de planes del inspector
  const [catalogOpen, setCatalogOpen] = useState(() => typeof window !== "undefined" && new URLSearchParams(window.location.search).has("catalogo"));
  useEffect(() => onOpenCatalogManager(() => setCatalogOpen(true)), []);
  const [waDraft, setWaDraft] = useState<WhatsappDraft | null>(null);
  // Lo guardado del botón (borrador o, si no hay, lo publicado) es lo que pinta el lienzo; el borrador lo publica «Publicar»
  const waSaved = trpc.whatsappButton.get.useQuery(undefined, { retry: false, refetchOnWindowFocus: false }).data;
  const waPending = !!waSaved?.pending;
  const waShown = useMemo<WhatsappDraft | null>(() => {
    if (waDraft || !waSaved) return waDraft;
    const { whatsapp, ...config } = fromServer(waSaved);
    return { config, whatsapp: normalizeWhatsapp(whatsapp) ?? "" };
  }, [waDraft, waSaved]);
  const publishWhatsapp = trpc.whatsappButton.publish.useMutation();
  // Empezar, publicar o descartar el borrador de cabecera y pie: el formulario, las partes y el lienzo se vuelven a cargar
  const onChromeDraftChanged = () => {
    setChromeSel(null);
    setChromeLoaded(false);
    setChromeEpoch((n) => n + 1);
    setCanvasReady(false);
    setCanvasKey((k) => k + 1);
  };
  const openWhatsapp = () => {
    setChromeOpen(false);
    setWaOpen(true);
    setSelectedId(null);
    if (typeof window !== "undefined" && window.innerWidth < 1024) setLeftOpenRaw(false);
  };
  const pagePath = (lang ? version?.path : page && !page.isHome ? `/${page.slug}` : "/") ?? "/";
  const waPages = useMemo(
    () =>
      localized.map((p) => {
        const versions = (overview.data?.pages ?? []).find((o) => o.slug === p.slug)?.versions ?? [];
        const paths = [p.isHome ? "/" : `/${p.slug}`, ...versions.map((v) => v.path).filter((x): x is string => !!x)];
        return { id: p.id, title: p.title, paths: Array.from(new Set(paths)) };
      }),
    [localized, overview.data],
  );
  // Página vigente: un cambio que termina tarde (una subida) no se aplica a otra página
  const slugNow = useRef(slug);
  slugNow.current = slug;
  // BE-17: la barra superior reparte su ancho REAL (no el de la ventana): qué herramientas quedan en línea y cuáles van a «Más opciones»
  const [headerRef, headerW] = useElementWidth();
  const [toolsRef, toolsW] = useElementWidth();
  const [overflowOpen, setOverflowOpen] = useState(false);
  const [referenceOpen, setReferenceOpen] = useState(false);
  const [responsiveOpen, setResponsiveOpen] = useState(false);
  // En un móvil el lienzo arranca en la vista de móvil: el de ordenador no cabría sin desbordar
  // Ancho libre del lienzo (null = el del dispositivo elegido)
  const [customWidth, setCustomWidth] = useState<number | null>(null);
  // BE-19: el editor usa los mismos cortes del sitio que el lienzo (que es otra ventana): el dispositivo que se edita es el que se ve
  useApplySiteBreakpoints();
  const breakpoints = useActiveBreakpoints();
  const [customRefWidths, setCustomRefWidths] = useCustomWidths();
  const [device, setDevice] = useState<Device>(() => (typeof window !== "undefined" && window.innerWidth < 640 ? "mobile" : "desktop"));
  const [pro, setProState] = useState(readMode);
  const wide = typeof window !== "undefined" ? window.innerWidth >= 1100 : true;
  const [leftOpen, setLeftOpenRaw] = useState(wide);
  const [rightOpen, setRightOpenRaw] = useState(wide);
  // Por debajo de 1024 px los paneles son cajones sobre el lienzo: solo uno abierto a la vez
  const narrow = () => typeof window !== "undefined" && window.innerWidth < 1024;
  const setLeftOpen = (v: boolean | ((p: boolean) => boolean)) => {
    setLeftOpenRaw((p) => {
      const next = typeof v === "function" ? v(p) : v;
      if (next && narrow()) setRightOpenRaw(false);
      return next;
    });
  };
  const setRightOpen = (v: boolean | ((p: boolean) => boolean)) => {
    setRightOpenRaw((p) => {
      const next = typeof v === "function" ? v(p) : v;
      if (next && narrow()) setLeftOpenRaw(false);
      return next;
    });
  };
  const [leftTab, setLeftTab] = useState<LeftTab>("add");
  const [inspTab, setInspTab] = useState<InspectorTab>("content");
  /** Zoom del lienzo: null = ajustar al espacio disponible */
  const [zoom, setZoom] = useState<number | null>(null);
  // «Ver como en producción»: oculta del lienzo los bloques ocultos en el dispositivo activo (se recuerda en este navegador)
  const [productionView, setProductionView] = useState<boolean>(() => { try { return window.localStorage.getItem("studio-production-view") === "1"; } catch { return false; } });
  const toggleProductionView = () => setProductionView((v) => { const n = !v; try { window.localStorage.setItem("studio-production-view", n ? "1" : "0"); } catch { /* sin almacenamiento */ } return n; });
  // «Ver historial» del listado de páginas abre el editor con el historial ya a la vista (?historial=1)
  const [versionsOpen, setVersionsOpen] = useState(() => typeof window !== "undefined" && new URLSearchParams(window.location.search).has("historial"));
  const [viewing, setViewing] = useState<{ id: number; label: string } | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const importDraft = trpc.cms.savePageDraft.useMutation({ networkMode: "always" });
  const recoverPoint = trpc.cms.recoverPoint.useMutation();
  const [confirmPublish, setConfirmPublish] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  // Lo que hay ahora en el servidor, para que la persona vea qué ha cambiado la otra sesión antes de decidir
  const serverNow = trpc.cms.pageEditor.useQuery({ slug: slug ?? "" }, { enabled: !!slug && doc.conflict, staleTime: 0, refetchOnWindowFocus: false });
  const [confirmRestore, setConfirmRestore] = useState<number | null>(null);
  const [shortcuts, setShortcuts] = useState(false);
  const [globalOpen, setGlobalOpen] = useState(false);
  const [pickImage, setPickImage] = useState<{ id: string; key: string } | null>(null);
  const [saveName, setSaveName] = useState<string | null>(null);
  const [saveIds, setSaveIds] = useState<string[]>([]);
  const [addAt, setAddAt] = useState<Place | null>(null);
  // Prueba de efectos en el lienzo
  const [fxLive, setFxLive] = useState(false);
  const [fxPlay, setFxPlay] = useState<FxPlay | null>(null);
  // ES-037: capas ocultas solo en el editor (no se guardan), orden de localizar y pila de Alt+clic
  const [editorHidden, setEditorHidden] = useState<ReadonlySet<string>>(() => new Set());
  const [locate, setLocate] = useState<{ nonce: number; id: string } | null>(null);
  const [stack, setStack] = useState<string[]>([]);

  // Bloques globales (CAP-20): vinculados por referencia; el lienzo los pinta con su contenido publicado, de solo lectura
  const globals = useGlobalCatalog();
  const [convertOpen, setConvertOpen] = useState(false);
  // ES-039: crear un componente personalizado (bloque global con propiedades y variantes) desde la selección
  const [componentOpen, setComponentOpen] = useState(false);
  // Mis diseños: bloques guardados para reutilizar en cualquier página
  const savedQ = trpc.cms.savedBlocks.useQuery(undefined, { staleTime: 60_000, refetchOnWindowFocus: false });
  const savedBlocks = savedQ.data ?? [];
  const saveBlock = trpc.cms.saveReusableBlock.useMutation({
    onSuccess: (b) => {
      void utils.cms.savedBlocks.invalidate();
      setSaveName(null);
      toast.success(tx("«{name}» guardado en Mis diseños.", { name: b.name }));
    },
    onError: (e) => toast.error(e.message),
  });
  const renameSaved = trpc.cms.renameSavedBlock.useMutation({ onSuccess: () => void utils.cms.savedBlocks.invalidate(), onError: (e) => toast.error(e.message) });
  const deleteSaved = trpc.cms.deleteSavedBlock.useMutation({ onSuccess: () => void utils.cms.savedBlocks.invalidate(), onError: (e) => toast.error(e.message) });
  const [templateKey, setTemplateKey] = useState<PageTemplateKey | null>(null);
  const [chromeOpen, setChromeOpen] = useState(false);
  // Enlace del pie pulsado en el lienzo: la hoja de «Cabecera y pie» se abre sobre él
  const [chromeFocusItem, setChromeFocusItem] = useState<number | null>(null);
  // Cabecera y pie: parte seleccionada en el lienzo y sus ajustes (de toda la web; se guardan aparte de la página)
  const [chromeSel, setChromeSel] = useState<string | null>(null);
  const themeSettings = trpc.integrations.themeGet.useQuery(undefined, { refetchOnWindowFocus: false, retry: false });
  // Con la cabecera y el pie en borrador, el editor trabaja sobre lo preparado, no sobre lo publicado
  const chromeDraftState = useChromeDraftState();
  const chromeInDraft = !!chromeDraftState.data?.active;
  const preparedParts = chromeDraftState.data?.active ? chromeDraftState.data.values.site_chrome_parts : undefined;
  const chromeSaved = useMemo(() => parseChromeParts(preparedParts ?? (themeSettings.data as Record<string, string> | undefined)?.site_chrome_parts), [themeSettings.data, preparedParts]);
  // Se vuelve a cargar el formulario de la hoja al empezar, publicar o descartar
  const [chromeEpoch, setChromeEpoch] = useState(0);
  /** El borrador (o ninguno) sobre el que se cargaron las partes: se envía al guardarlas */
  const [chromeBase, setChromeBase] = useState<string | null>(null);
  const [chromeDraft, setChromeDraft] = useState<PartStyles | undefined>(undefined);
  const [chromeLoaded, setChromeLoaded] = useState(false);
  useEffect(() => { if (themeSettings.data && !themeSettings.isFetching && chromeDraftState.isFetched && !chromeDraftState.isFetching && !chromeLoaded) { setChromeDraft(chromeSaved); setChromeBase(draftIdentity(chromeDraftState.data)); setChromeLoaded(true); } }, [themeSettings.data, themeSettings.isFetching, chromeDraftState.isFetched, chromeDraftState.isFetching, chromeSaved, chromeLoaded]);
  const chromeDirty = chromeLoaded && serializeChromeParts(chromeDraft) !== serializeChromeParts(chromeSaved);
  const chromeSave = trpc.studioChromeDraft.save.useMutation();
  // Al cambiar el estilo global se vuelve a cargar el lienzo para verlo aplicado
  const [canvasKey, setCanvasKey] = useState(0);
  const [canvasReady, setCanvasReady] = useState(false);
  const [canvasStuck, setCanvasStuck] = useState(false);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const [showSpacing, setShowSpacing] = useState(false);
  const [reference, setReference] = useState<RefState>(EMPTY_REF);

  const publish = trpc.cms.publishPage.useMutation({ networkMode: "always" });
  const [queued, setQueued] = useState<"publish" | "restore" | null>(null);
  const publishTr = trpc.cms.publishPageTranslation.useMutation({ networkMode: "always" });
  const restore = trpc.cms.restorePageVersion.useMutation({ networkMode: "always" });
  const discard = trpc.cms.discardPageDraft.useMutation({ networkMode: "always" });
  const discardTr = trpc.cms.discardPageTranslation.useMutation({ networkMode: "always" });
  const reviewed = trpc.cms.markTranslationReviewed.useMutation({
    onSuccess: () => {
      toast.success(tx("Revisión resuelta"));
      void utils.cms.translationStudio.invalidate();
      void utils.cms.pagesOverview.invalidate();
    },
    onError: (e) => toast.error(e.message),
  });
  const createVersion = trpc.cms.createPageVersion.useMutation({
    onSuccess: async () => {
      toast.success(tx("Versión creada como borrador: no se ve en tu web hasta que la publiques."));
      // El lienzo se monta ahora: empieza a contar de nuevo antes de darlo por atascado
      setCanvasStuck(false);
      setCanvasReady(false);
      setCanvasKey((k) => k + 1);
      await Promise.all([doc.reload(), utils.cms.pagesOverview.invalidate()]);
    },
    onError: (e) => toast.error(e.message),
  });
  const localeInput = lang ? { locale: lang } : {};
  const versionPreview = trpc.cms.pageVersionPreview.useQuery({ slug: slug ?? "", id: viewing?.id ?? 1, ...localeInput }, { enabled: !!viewing && !!slug });

  const setPro = (v: boolean) => {
    setProState(v);
    try {
      window.localStorage.setItem(MODE_KEY, v ? "pro" : "sencillo");
    } catch {
      /* sin almacenamiento: el modo dura lo que la sesión */
    }
  };

  // /admin/studio sin página: se abre la portada
  useEffect(() => {
    if (!routeSlug && homeSlug) navigate(`/admin/studio/${homeSlug}`, { replace: true });
  }, [routeSlug, homeSlug, navigate]);

  const blocks = doc.blocks;
  // Siempre el documento vigente: las acciones diferidas (avisos con botón) no deben aplicar una copia vieja
  // El aviso de pérdidas es de ESTA página e idioma: al cambiar, se retira
  useEffect(() => () => { toast.dismiss("convert-composition"); }, [slug, lang]);
  const blocksRef = useRef(blocks);
  blocksRef.current = blocks;
  const found = selectedId ? findBlock(blocks, selectedId) : null;
  const selected = found?.block ?? null;
  const parentSection = found?.parent ? findBlock(blocks, found.parent) : null;
  useEffect(() => {
    if (selectedId && !findBlock(blocks, selectedId)) setSelectedId(null);
  }, [blocks, selectedId]);
  useEffect(() => {
    setGroup((g) => (g.length && (g[0] !== selectedId || g.some((id) => !findBlock(blocks, id))) ? [] : g));
  }, [blocks, selectedId]);

  const targets: LinkTarget[] = useMemo(() => {
    // Los enlaces internos se guardan con la dirección principal: la web los lleva a la versión del idioma
    const list = localized.map((p) => ({ label: p.isHome ? tx("{title} (portada)", { title: p.title }) : p.title, url: p.isHome ? "/" : `/${p.slug}` }));
    if (!pages.some((p) => p.slug === "contacto")) list.push({ label: tx("Formulario de contacto"), url: "/contacto" });
    if (modules.some((m) => m.type === "products")) list.push({ label: tx("Tienda"), url: "/tienda" });
    // Las ventanas emergentes de esta página, para abrirlas desde cualquier botón, tarjeta o enlace eligiéndolas por su nombre
    for (const m of pageModals(blocks)) list.push({ label: tx("Abrir la ventana «{title}»", { title: m.title.trim() || m.slug }), url: modalHref(m.slug) });
    for (const s of sectionTargets(blocks, tx)) list.push({ label: s.label, url: s.url, section: true } as LinkTarget);
    return list;
  }, [localized, pages, modules, blocks]);

  // ── Operaciones sobre el documento ──
  // Modo concentrado (los dos paneles ocultos): seleccionar no vuelve a abrir el inspector; se recupera con «Opciones»
  const panelsRef = useRef({ leftOpen, rightOpen });
  panelsRef.current = { leftOpen, rightOpen };
  const select = useCallback((id: string | null) => {
    setSelectedId(id);
    setGroup([]);
    setSelectedPart((p) => (p && p.blockId === id ? p : null));
    if (id) setChromeSel(null);
    if (id) {
      setInspTab("content");
      if (panelsRef.current.leftOpen || panelsRef.current.rightOpen) setRightOpen(true);
    }
  }, []);
  const focusMode = !leftOpen && !rightOpen;
  const toggleFocus = () => {
    setLeftOpen(focusMode);
    setRightOpen(focusMode);
  };
  /** Abre el inspector del bloque en una pestaña (también desde el modo concentrado) */
  const openInspector = (id: string, tab: InspectorTab) => {
    setSelectedId(id);
    setInspTab(tab);
    setRightOpen(true);
  };

  const tooMany = (adding: number) => {
    if (countBlocks(blocks) + adding <= PAGE_LIMITS.blocks) return false;
    toast.error(tx("Una página admite hasta {blocks} bloques (también cuentan los de dentro de las columnas).", { blocks: PAGE_LIMITS.blocks }));
    return true;
  };

  /** Posición en la página del bloque de primer nivel que contiene a `id` (él mismo si está en la página). */
  const topIndex = (id: string): number => {
    let f = findBlock(blocks, id);
    while (f?.parent) f = findBlock(blocks, f.parent);
    return f ? f.index : blocks.length - 1;
  };

  /**
   * Sitio de lo nuevo: el indicado (al soltar), o detrás del bloque seleccionado en su misma lista; si ahí no cabe
   * (un módulo de ancho completo dentro de una columna), detrás de su sección en la página.
   */
  const placeFor = (added: PageBlock[], at?: Place): Place | null => {
    if (at) {
      const problem = placeProblem(blocks, at, added);
      if (problem) {
        toast.error(problem);
        return null;
      }
      return at;
    }
    if (!found) return { parent: null, col: 0, index: blocks.length };
    const after = clickPlace;
    return placeProblem(blocks, after, added) ? { parent: null, col: 0, index: topIndex(found.block.id) + 1 } : after;
  };

  /** Nombre de un bloque para hablar de él: su tipo y, si lo tiene, su texto. */
  const nameOf = (b: PageBlock) => {
    const text = blockSummary(b, tx);
    return text ? `${tx(blockLabel(b.type))} · ${text.length > 28 ? text.slice(0, 27) + "…" : text}` : tx(blockLabel(b.type));
  };
  /** Lo que se guardaría en «Mis diseños»: los marcados (en el orden de la página) o el bloque de dentro de una columna. */
  const saveChosen = !selected ? [] : found?.parent === null && blocks.length > 1 ? blocks.filter((b) => saveIds.includes(b.id)) : [selected];
  // Al abrir el diálogo vienen marcados el bloque o, si es de un conjunto, todas sus piezas
  const saving = saveName !== null;
  /** Lo que pasaría a ser un bloque global: el bloque de primer nivel seleccionado o, si es de un conjunto, todo el conjunto */
  const convertRun = found && found.parent === null ? groupRun(blocks, found.index) : null;
  const convertChosen = !selected || !found || found.parent !== null ? [] : convertRun ? blocks.slice(convertRun.from, convertRun.to + 1) : [selected];
  useEffect(() => {
    if (!saving || !found) return;
    const run = found.parent === null ? groupRun(blocks, found.index) : null;
    setSaveIds(run ? blocks.slice(run.from, run.to + 1).map((b) => b.id) : [found.block.id]);
  }, [saving]);
  const destinationText = (d: Destination) => {
    if (d.kind === "end") return tx("al final de la página");
    if (d.kind === "start") return tx("al principio de la página");
    if (d.kind === "after") return tx("después de «{name}»", { name: nameOf(d.block) });
    return d.after
      ? tx("dentro de «{section}», columna {col}, después de «{name}»", { section: tx(blockLabel(d.section.type)), col: d.col + 1, name: nameOf(d.after) })
      : tx("dentro de «{section}», columna {col}", { section: tx(blockLabel(d.section.type)), col: d.col + 1 });
  };
  /** Con un bloque de un conjunto seleccionado, lo nuevo va antes, dentro (tras el bloque) o después del conjunto. */
  const [groupSide, setGroupSide] = useState<GroupSide>("after");
  useEffect(() => setGroupSide("after"), [selectedId]);
  const selectedRun = found && found.parent === null ? groupRun(blocks, found.index) : null;
  /** Sitio de lo que se añade con un clic, con el bloque seleccionado de ahora. */
  const clickPlace: Place = !found
    ? { parent: null, col: 0, index: blocks.length }
    : selectedRun && groupSide !== "inside"
      ? { parent: null, col: 0, index: groupSide === "before" ? selectedRun.from : selectedRun.to + 1 }
      : { parent: found.parent, col: found.col, index: found.index + 1 };
  const clickDestination =
    selectedRun && groupSide !== "inside"
      ? tx(groupSide === "before" ? "antes del conjunto «{name}»" : "después del conjunto «{name}»", { name: selectedRun.name })
      : selectedRun
        ? tx("dentro del conjunto «{name}», después de «{block}»", { name: selectedRun.name, block: nameOf(found!.block) })
        : destinationText(destinationOf(blocks, clickPlace));

  const insert = (payload: string, at?: Place) => {
    const p = parseDragPayload(payload);
    if (!p || viewing || !doc.loaded) return;
    let added: PageBlock[] = [];
    if (p.what === "module") {
      if (!modules.some((m) => m.type === p.value)) return toast.error(tx("Ese módulo no está disponible en tu plan."));
      added = [p.value === "section" ? createSection() : createBlock(p.value as BlockType)];
    } else if (p.what === "preset") {
      const preset = presets.find((x) => x.key === p.value);
      if (!preset) return;
      added = asGroup(preset.build(), tx(preset.label));
    } else if (p.what === "saved") {
      const s = savedBlocks.find((x) => x.id === p.value);
      if (!s) return;
      // Todo lo que lleva dentro tiene que estar disponible en el plan (p. ej. productos sin tienda)
      const types = new Set<string>();
      walk(s.blocks, (f) => types.add(f.block.type));
      if (Array.from(types).some((t) => !modules.some((m) => m.type === t))) return toast.error(tx("Ese bloque usa un módulo que no está disponible en tu plan."));
      added = asGroup(copyBlocks(s.blocks, blocks), s.name);
    } else if (p.what === "global") {
      // Vinculado: la página solo guarda la referencia; el contenido es el del bloque global publicado
      const g = globals.items.find((x) => x.key === p.value);
      if (!g) return toast.error(tx("Ese bloque global ya no existe."));
      if (g.status !== "published") toast.warning(tx("«{name}» aún no está publicado: no se verá en la web y esta página no se podrá publicar con él hasta que lo publiques.", { name: g.name }));
      added = [createBlock("global_ref", { globalKey: g.key })];
    } else return;
    added = withUniqueModalSlugs(added, blocks);
    if (tooMany(countBlocks(added))) return;
    const place = placeFor(added, at);
    if (!place) return;
    // Los conjuntos son de la página: dentro de una columna las piezas van sueltas, y en medio de un conjunto se suman a él
    added = place.parent ? added.map(ungrouped) : joinGroupAt(blocks, place.index, added);
    doc.change(insertBlocks(blocks, place, added));
    select(added[0].id);
    markGuide("start");
    const where = at ? destinationText(destinationOf(blocks, place)) : clickDestination;
    toast.success(added.length > 1 ? tx("{blocksN} bloques añadidos {where}.", { blocksN: added.length, where }) : tx("«{type}» añadido {where}.", { type: tx(blockLabel(added[0].type)), where }), { id: "studio-insercion", action: { label: tx("Deshacer"), onClick: () => doc.undo() } });
  };

  /** Plantilla de página completa: sustituye el contenido o se añade al final (un solo paso de deshacer). */
  const applyTemplate = (mode: "replace" | "append") => {
    const key = templateKey;
    setTemplateKey(null);
    if (!key || viewing || !doc.loaded) return;
    const added = templateBlocks(key, pageTitle);
    if (mode === "append" ? tooMany(countBlocks(added)) : countBlocks(added) > PAGE_LIMITS.blocks) return;
    doc.change(mode === "append" ? [...blocks, ...added] : added);
    select(added[0]?.id ?? null);
    markGuide("start");
    toast(mode === "append" ? tx("Plantilla «{label}» añadida al final.", { label: tx(PAGE_TEMPLATES.find((t) => t.key === key)?.label ?? "") }) : tx("Plantilla «{label}» aplicada.", { label: tx(PAGE_TEMPLATES.find((t) => t.key === key)?.label ?? "") }), { action: { label: tx("Deshacer"), onClick: () => doc.undo() } });
  };

  /** Añade un módulo al final de una columna (desde el inspector de la sección). */
  const addToColumn = (sectionId: string, col: number, type: string) => {
    const host = findBlock(blocks, sectionId);
    if (!host || (host.block.type !== "section" && host.block.type !== "modal")) return;
    insert(`module:${type}`, { parent: sectionId, col, index: host.block.data.columns[col]?.blocks.length ?? 0 });
  };

  const moveTo = (id: string, place: Place) => {
    const f = findBlock(blocks, id);
    if (!f) return;
    const problem = (place.parent === null ? null : placeProblem(blocks, place, [f.block])) ?? moveLockProblem(blocks, id, place);
    if (problem) return toast.error(tx(problem));
    const next = moveBlock(blocks, id, place);
    if (next !== blocks) doc.change(next);
  };

  /** Mover el bloque seleccionado un puesto con los botones del inspector: mismo camino que arrastrar y el menú del bloque */
  const [liveMsg, setLiveMsg] = useState({ text: "", n: 0 });
  const moveSelected = (dir: -1 | 1) => {
    if (!selectedId) return;
    const f = findBlock(blocks, selectedId);
    const r = moveStep(blocks, selectedId, dir);
    if (!f || !r.ok) return;
    moveTo(selectedId, { parent: f.parent, col: f.col, index: dir < 0 ? f.index - 1 : f.index + 2 });
    setLiveMsg((m) => ({ text: tx("«{type}» movido a la posición {pos} de {count}.", { type: tx(blockLabel(f.block.type)), pos: r.index + 1, count: r.count }), n: m.n + 1 }));
  };

  const duplicate = (id: string) => {
    const f = findBlock(blocks, id);
    if (!f) return;
    const [copy] = withUniqueModalSlugs([duplicateBlock(f.block)], blocks);
    if (tooMany(countBlocks([copy]))) return;
    doc.change(insertBlocks(blocks, { parent: f.parent, col: f.col, index: f.index + 1 }, [copy]));
    select(copy.id);
  };

  /** ES-028: ocultar/mostrar (en el dispositivo que se edita), duplicar o eliminar varios bloques de una vez; un solo paso de «Deshacer» */
  const batch = (action: BatchAction, picked: string[]) => {
    if (!doc.loaded || viewing) return;
    const ids = effectiveIds(blocks, new Set(picked));
    if (!ids.length) return;
    if (action === "hide" || action === "show") {
      doc.change(setHiddenOn(blocks, ids, device, action === "hide"));
      return void toast.success(action === "hide" ? tx("{n} bloques ocultos en este dispositivo.", { n: ids.length }) : tx("{n} bloques visibles en este dispositivo.", { n: ids.length }));
    }
    if (action === "duplicate") {
      if (tooMany(duplicateCost(blocks, ids))) return;
      const r = duplicateMany(blocks, ids);
      doc.change(r.blocks);
      return void toast.success(tx("{n} bloques duplicados.", { n: r.copies.length }), { action: { label: tx("Deshacer"), onClick: () => doc.undo() } });
    }
    if (action === "group") {
      const lockedIds = new Set(ids.filter((id) => isLocked(blocks, id)));
      const r = groupMany(blocks, ids, tx("Conjunto"), lockedIds);
      if (!r.grouped.length) return void toast.info(tx("Marca al menos dos bloques sueltos de la página (no bloqueados ni dentro de columnas) para agruparlos."));
      doc.change(r.blocks);
      return void toast.success(tx("{n} bloques agrupados en un conjunto.", { n: r.grouped.length }), { action: { label: tx("Deshacer"), onClick: () => doc.undo() } });
    }
    const free = ids.filter((id) => !isLocked(blocks, id));
    if (free.length < ids.length) toast.info(tx("{n} bloques bloqueados no se han eliminado.", { n: ids.length - free.length }));
    if (!free.length) return;
    doc.change(removeMany(blocks, free));
    if (selectedId && free.includes(selectedId)) setSelectedId(null);
    toast(tx("{n} bloques eliminados.", { n: free.length }), { action: { label: tx("Deshacer"), onClick: () => doc.undo() } });
  };

  const remove = (id: string) => {
    const f = findBlock(blocks, id);
    if (!f) return;
    if (isLocked(blocks, id)) return void toast.error(tx("Este bloque está bloqueado: desbloquéalo en Estructura para eliminarlo."));
    const host = f.parent ? findBlock(blocks, f.parent) : null;
    const siblings = host?.block.type === "section" || host?.block.type === "modal" ? host.block.data.columns[f.col].blocks : blocks;
    doc.change(removeBlock(blocks, id));
    if (selectedId === id) setSelectedId(siblings[f.index + 1]?.id ?? siblings[f.index - 1]?.id ?? f.parent ?? null);
    toast(tx("«{type}» eliminado", { type: tx(blockLabel(f.block.type)) }), { action: { label: tx("Deshacer"), onClick: () => doc.undo() } });
  };

  /** ES-026: copia el aspecto (fondo, cajas, espacios, efectos, partes) del bloque seleccionado; no su contenido ni su visibilidad. */
  const copyBlockLook = () => {
    if (!selected) return toast.info(tx("Selecciona un bloque para copiar su estilo."));
    try {
      window.localStorage.setItem(LOOK_KEY, JSON.stringify(copyLook(selected)));
      toast.success(tx("Estilo de «{type}» copiado. Pégalo con Ctrl+Mayús+V en otro bloque.", { type: tx(blockLabel(selected.type)) }));
    } catch {
      toast.error(tx("No se ha podido copiar el estilo en este navegador."));
    }
  };
  const pasteBlockLook = () => {
    if (!doc.loaded || viewing || !selectedId) return toast.info(tx("Selecciona el bloque al que quieres aplicar el estilo."));
    let look = null;
    try { look = readLook(JSON.parse(window.localStorage.getItem(LOOK_KEY) ?? "null")); } catch { look = null; }
    if (!look) return toast.info(tx("No hay ningún estilo copiado. Selecciona un bloque y pulsa Ctrl+Mayús+C."));
    doc.updateBlock(selectedId, (b) => pasteLook(b, look!));
    toast.success(tx("Estilo aplicado."), { action: { label: tx("Deshacer"), onClick: () => doc.undo() } });
  };

  /** Pega el bloque copiado (Ctrl+C), con otro identificador, detrás del seleccionado. */
  const pasteBlock = () => {
    if (!doc.loaded || viewing) return;
    let clip = null;
    try {
      clip = readComponentClip(JSON.parse(window.localStorage.getItem(CLIPBOARD_KEY) ?? "null"));
    } catch {
      clip = null;
    }
    if (!clip) return toast.info(tx("No hay ningún bloque copiado. Selecciona uno y pulsa Ctrl+C."));
    const usable = clip.blocks.filter((b) => !!moduleDef(b.type) && modules.some((m) => m.type === b.type));
    if (!usable.length) return toast.error(tx("Ese módulo no está disponible en tu plan."));
    const skipped = clip.blocks.length - usable.length;
    const copies = pasteComponents({ ...clip, blocks: usable }, blocks).map((c) => (c.locked ? (({ locked: _l, ...rest }) => rest as PageBlock)(c) : c));
    if (tooMany(countBlocks(copies))) return;
    const place = placeFor(copies);
    if (!place) return;
    doc.change(insertBlocks(blocks, place, copies));
    select(copies[0].id);
    toast.success(copies.length > 1 ? tx("{n} bloques pegados.", { n: copies.length }) : tx("«{type}» pegado.", { type: tx(blockLabel(copies[0].type)) }));
    if (skipped) toast.info(tx("{n} bloques no se han pegado: su módulo no está en tu plan.", { n: skipped }));
  };

  /** ES-037: copia varios bloques (o un conjunto entero) al portapapeles de componentes, que sobrevive al cambio de página. */
  const copyComponents = (ids: string[]) => {
    const clip = buildComponentClip(blocks, ids, slug ?? undefined);
    if (!clip) return;
    try {
      window.localStorage.setItem(CLIPBOARD_KEY, JSON.stringify(clip));
      toast.success(clip.blocks.length > 1 ? tx("{n} bloques copiados. Pégalos con Ctrl+V, también en otra página.", { n: clip.blocks.length }) : tx("«{type}» copiado. Pégalo con Ctrl+V, también en otra página.", { type: tx(blockLabel(clip.blocks[0].type)) }));
    } catch {
      toast.error(tx("No se ha podido copiar el bloque en este navegador."));
    }
  };
  const canPasteComponents = (): boolean => {
    try { return !!readComponentClip(JSON.parse(window.localStorage.getItem(CLIPBOARD_KEY) ?? "null")); } catch { return false; }
  };
  const lockBlocks = (ids: string[], locked: boolean) => {
    if (!doc.loaded || viewing) return;
    const eff = ids.filter((id) => !!findBlock(blocks, id));
    if (!eff.length) return;
    doc.change(setLocked(blocks, eff, locked));
    toast.success(locked ? tx("{n} bloques bloqueados.", { n: eff.length }) : tx("{n} bloques desbloqueados.", { n: eff.length }), { action: { label: tx("Deshacer"), onClick: () => doc.undo() } });
  };
  const toggleEditorHidden = (ids: string[]) => setEditorHidden((cur) => {
    const n = new Set(cur);
    const allHidden = ids.every((id) => n.has(id));
    ids.forEach((id) => (allHidden ? n.delete(id) : n.add(id)));
    return n;
  });
  const duplicateRun = (groupId: string) => {
    if (!doc.loaded || viewing) return;
    const members = blocks.filter((b) => b.group?.id === groupId);
    if (tooMany(members.reduce((n, b) => n + countBlocks([b]), 0))) return;
    const r = duplicateGroup(blocks, groupId, tx("copia"));
    if (!r) return;
    doc.change(r.blocks);
    select(r.copies[0]);
    toast.success(tx("{n} bloques duplicados.", { n: r.copies.length }), { action: { label: tx("Deshacer"), onClick: () => doc.undo() } });
  };
  const copyLookOf = (id: string) => {
    const f = findBlock(blocks, id);
    if (!f) return;
    try {
      window.localStorage.setItem(LOOK_KEY, JSON.stringify(copyLook(f.block)));
      toast.success(tx("Estilo de «{type}» copiado. Pégalo con Ctrl+Mayús+V en otro bloque.", { type: tx(blockLabel(f.block.type)) }));
    } catch {
      toast.error(tx("No se ha podido copiar el estilo en este navegador."));
    }
  };
  const pasteLookOn = (ids: string[]) => {
    if (!doc.loaded || viewing) return;
    let look = null;
    try { look = readLook(JSON.parse(window.localStorage.getItem(LOOK_KEY) ?? "null")); } catch { look = null; }
    if (!look) return void toast.info(tx("No hay ningún estilo copiado. Selecciona un bloque y pulsa Ctrl+Mayús+C."));
    let next = blocks;
    for (const id of ids) next = mapBlock(next, id, (b) => pasteLook(b, look!));
    if (next !== blocks) doc.change(next);
    toast.success(tx("Estilo aplicado."), { action: { label: tx("Deshacer"), onClick: () => doc.undo() } });
  };

  // Texto que se está escribiendo sobre la página y aún no se ha confirmado (el lienzo lo avisa)
  const typingPending = useRef(false);
  // ES-040: gráficos vectoriales editados directamente sobre el lienzo (misma propiedad `vec` que el inspector)
  const setVec = (id: string, vec: BlockVector) => {
    if (isLocked(blocks, id)) return;
    doc.updateBlock(id, (b) => {
      const { vec: _old, ...rest } = b as PageBlock & { vec?: unknown };
      return (normalizeVector(vec, { isColor: () => true }) ? { ...rest, vec } : rest) as PageBlock;
    }, `${id}:vec:canvas`);
  };
  const setText = (id: string, key: string, value: string) => {
    if (isLocked(blocks, id)) return;
    doc.updateBlock(id, (b) => ({ ...b, data: writeCanvasText(b.type, b.data, key, value) }) as PageBlock, `${id}:${key}`);
    markGuide("customize");
  };

  const openPage = async (target: string) => {
    if (target === slug) return;
    await doc.save();
    setSelectedId(null);
    setViewing(null);
    navigate(`/admin/studio/${target}`);
  };

  const onKey = (key: string, ctrl: boolean, shift: boolean) => {
    // Nada se edita hasta que la página está cargada (si no, la carga lo pisaría)
    if (!doc.loaded) return;
    if (ctrl && key === "z") return shift ? doc.redo() : doc.undo();
    if (ctrl && key === "y") return doc.redo();
    if (ctrl && key === ".") return toggleFocus();
    if (ctrl && key === "s") return void doc.save().then((ok) => ok && toast.success(tx("Borrador guardado. Tu web no cambia hasta que publiques.")));
    if (viewing) return;
    if (ctrl && key === "d" && selectedId) return duplicate(selectedId);
    if (ctrl && shift && key === "c") return copyBlockLook();
    if (ctrl && shift && key === "v") return pasteBlockLook();
    if (ctrl && key === "c" && selected) return copyComponents([selected.id]);
    if (ctrl && key === "v") return pasteBlock();
    if ((key === "delete" || key === "backspace") && selectedId) return remove(selectedId);
    // Esc: de un módulo dentro de una sección, a la sección; si no, nada seleccionado
    if (key === "escape" && group.length > 1) return setGroup([]);
    if (key === "escape") setSelectedId(selectedId ? (findBlock(blocks, selectedId)?.parent ?? null) : null);
  };

  // ── Mensajes del lienzo (la versión más reciente de cada operación, sin cierres antiguos) ──
  // Si el lienzo no avisa «listo» a tiempo (iframe bloqueado, red caída), se ofrece reintentar en vez de «Cargando» sin fin
  useEffect(() => {
    setCanvasStuck(false);
    if (canvasReady) return;
    const timer = window.setTimeout(() => setCanvasStuck(true), CANVAS_STALL_MS);
    return () => window.clearTimeout(timer);
  }, [canvasKey, canvasReady]);
  const retryCanvas = () => {
    setCanvasReady(false);
    setCanvasKey((k) => k + 1);
    void doc.editor.refetch();
  };

  const handlerRef = useRef<(m: FromCanvas) => void>(() => {});
  handlerRef.current = (m: FromCanvas) => {
    switch (m.kind) {
      case "ready":
        setCanvasReady(true);
        break;
      case "select":
        if (m.id) setWaOpen(false);
        if (!viewing) select(m.id);
        break;
      case "text":
        if (!viewing) setText(m.id, m.key, m.value);
        break;
      case "typing":
        typingPending.current = m.pending;
        break;
      case "vec":
        if (!viewing) setVec(m.id, m.vec);
        break;
      case "whatsapp":
        openWhatsapp();
        break;
      case "item":
        if (!viewing) {
          setSelectedId(m.id);
          setItemFocus({ blockId: m.id, index: m.index });
        }
        break;
      case "chromePart":
        if (!viewing && m.menuItem) {
          setWaOpen(false);
          setSelectedId(null);
          setSelectedPart(null);
          setChromeFocusItem(m.menuItem);
          setChromeOpen(true);
        } else if (!viewing && chromeLoaded) {
          setWaOpen(false);
          setSelectedId(null);
          setSelectedPart(null);
          setChromeSel(m.key);
          if (panelsRef.current.leftOpen || panelsRef.current.rightOpen) setRightOpen(true);
        }
        break;
      case "part":
        if (!viewing) {
          setWaOpen(false);
          setSelectedId(m.id);
          setSelectedPart({ blockId: m.id, key: m.key });
          const idx = /^[a-zA-Z0-9]+\.(\d+)\./.exec(m.key);
          if (idx) setItemFocus({ blockId: m.id, index: Number(idx[1]) });
          if (panelsRef.current.leftOpen || panelsRef.current.rightOpen) setRightOpen(true);
        }
        break;
      case "pickImage":
        if (!viewing && doc.loaded) setPickImage({ id: m.id, key: m.key });
        break;
      case "action":
        if (viewing) break;
        if (m.action === "delete") remove(m.id);
        else if (m.action === "duplicate") duplicate(m.id);
        else if (m.action === "edit" || m.action === "design") openInspector(m.id, m.action === "edit" ? "content" : "design");
        else if (m.action === "save") {
          const f = findBlock(blocks, m.id);
          if (f) {
            setSelectedId(m.id);
            setSaveName(tx(blockLabel(f.block.type)));
          }
        } else {
          const f = findBlock(blocks, m.id);
          if (f) moveTo(m.id, { parent: f.parent, col: f.col, index: m.action === "up" ? f.index - 1 : f.index + 2 });
        }
        break;
      case "drop":
        insert(m.payload, { parent: m.parent ?? null, col: m.col ?? 0, index: m.index });
        break;
      case "move":
        if (!viewing) moveTo(m.id, { parent: m.parent ?? null, col: m.col ?? 0, index: m.index });
        break;
      case "multi": {
        if (viewing || !doc.loaded) break;
        const base = group.length > 1 ? group : selectedId ? [selectedId] : [];
        const next = base.includes(m.id) ? base.filter((x) => x !== m.id) : [...base, m.id];
        setGroup(next.length > 1 ? next : []);
        setSelectedId(next[0] ?? null);
        break;
      }
      case "stack": {
        const ids = cleanStack(blocks, m.ids);
        setStack(ids);
        const to = nextInStack(ids, selectedId);
        if (to) select(to);
        break;
      }
      case "addAt":
        if (!viewing && doc.loaded) setAddAt({ index: m.index, parent: m.parent ?? null, col: m.col ?? 0 });
        break;
      case "navigate": {
        const href = (m.href.split(/[?#]/)[0] ?? "").replace(/\/+$/, "") || "/";
        // Dirección de la versión localizada: la URL pública (o el borrador) de cada idioma identifica su página principal
        const norm = (v: string | null | undefined) => (v ? v.replace(/\/+$/, "") || "/" : null);
        const byVersion = (overview.data?.pages ?? []).find((p) => p.versions.some((v) => norm(v.publicPath) === href || norm(v.path) === href));
        const bare = lang && (href === `/${lang}` || href.startsWith(`/${lang}/`)) ? href.slice(lang.length + 1) || "/" : href;
        const target = byVersion?.slug ?? (bare === "/" ? homeSlug : pages.find((p) => `/${p.slug}` === bare)?.slug);
        if (target) void openPage(target);
        else if (href) toast.info(tx("Ese enlace lleva a una parte de tu web que no se edita en Elephant Studio."));
        break;
      }
      case "key":
        onKey(m.key, m.ctrl, m.shift);
        break;
    }
  };

  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.origin !== window.location.origin || e.source !== iframeRef.current?.contentWindow || !isFromCanvas(e.data)) return;
      handlerRef.current(e.data);
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);

  // Atajos de teclado cuando el foco está en el editor (no en un campo)
  const keyRef = useRef(onKey);
  keyRef.current = onKey;
  // Los editores de texto del panel pasan aquí Ctrl+Z / rehacer cuando ya no les queda nada propio que deshacer
  const panelUndo = useCallback((redo: boolean) => keyRef.current("z", true, redo), []);
  useEffect(() => {
    // Campos de texto del panel: primero lo tecleado; agotado, el historial de la página (lib/studio/fieldUndo.ts)
    const fieldUndo = createFieldUndo(panelUndo);
    const onFocusIn = (e: FocusEvent) => fieldUndo.focus(e.target);
    const onInput = (e: Event) => fieldUndo.input(e.target, (e as InputEvent).inputType);
    const onKeyDown = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      // Ctrl+S guarda también mientras se escribe en un campo (si no, el navegador abre «Guardar página como»)
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        keyRef.current("s", true, e.shiftKey);
        return;
      }
      if (fieldUndo.keydown(e)) return;
      if (t?.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t?.tagName ?? "") || t?.closest("[role=dialog]")) return;
      const ctrl = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      if (["delete", "backspace", "escape"].includes(k) || (ctrl && ["z", "y", "s", "d", "c", "v", "."].includes(k) && !(k === "c" && window.getSelection()?.toString()))) {
        e.preventDefault();
        keyRef.current(k, ctrl, e.shiftKey);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("focusin", onFocusIn);
    window.addEventListener("input", onInput, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("focusin", onFocusIn);
      window.removeEventListener("input", onInput, true);
    };
  }, [panelUndo]);

  // El documento al lienzo
  const shownBlocks = viewing ? ((versionPreview.data?.blocks ?? []) as PageBlock[]) : blocks;
  const canvasBlocks = useMemo(() => globals.forCanvas(shownBlocks), [globals.forCanvas, shownBlocks]);
  useEffect(() => {
    const win = iframeRef.current?.contentWindow;
    if (!canvasReady || !win || !doc.loaded) return;
    const msg: ToCanvas & { studio: 1 } = {
      studio: 1,
      kind: "state",
      blocks: globals.forCanvas(shownBlocks),
      selectedId: viewing ? null : selectedId,
      device,
      tokens: (tokens.data ?? {}) as ToCanvas["tokens"],
      pageTitle,
      readOnly: !!viewing,
      productionView,
      itemFocus: viewing ? null : itemFocus,
      selectedPart: viewing || selectedPart?.blockId !== selectedId ? null : selectedPart,
      chromeParts: chromeDraft ?? null,
      chromeSelected: viewing ? null : chromeSel,
      pagePath,
      pageCrumbs,
      whatsapp: waShown,
      fx: fxLive || fxPlay ? { live: fxLive, play: fxPlay } : undefined,
      editorHidden: editorHidden.size ? aliveIds(blocks, editorHidden) : undefined,
      locate,
    };
    win.postMessage(msg, window.location.origin);
  }, [canvasReady, doc.loaded, shownBlocks, globals.forCanvas, selectedId, device, tokens.data, pageTitle, viewing, itemFocus, selectedPart, chromeDraft, chromeSel, pagePath, pageCrumbs, waShown, fxLive, fxPlay, productionView, editorHidden, locate]);

  // Cambios sin guardar al cerrar la pestaña; al salir de Studio por el panel, se guardan
  const saveRef = useRef(doc.save);
  saveRef.current = doc.save;
  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      // También si se está escribiendo sobre la página un texto que aún no se ha confirmado
      if (!doc.dirty && !typingPending.current) return;
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [doc.dirty]);
  useEffect(() => () => void saveRef.current(), []);

  // ── Publicación e historial ──
  // El estado de los planes enlazados al catálogo se pregunta al abrir la revisión; mientras no se sabe, no se avisa
  const priceRefs = useMemo(() => (confirmPublish ? collectPriceRefs(blocks) : []), [confirmPublish, blocks]);
  const priceReview = usePublishPriceReview(priceRefs, confirmPublish && priceRefs.length > 0);
  // Claves del antirrobots: se preguntan al abrir la revisión solo si algún formulario lo activa; mientras no se sabe, no se avisa
  const needsCaptcha = useMemo(() => confirmPublish && JSON.stringify(blocks).includes("\"captcha\":\"on\""), [confirmPublish, blocks]);
  const captchaKey = trpc.public.studioFormCaptcha.useQuery(undefined, { enabled: needsCaptcha, staleTime: 60_000, retry: false });
  const captchaReady = needsCaptcha && captchaKey.data ? !!captchaKey.data.siteKey : undefined;
  // Alta de la prueba gratuita: solo se pregunta al abrir la revisión si la página lleva el formulario de alta
  const needsTrial = useMemo(() => confirmPublish && JSON.stringify(blocks).includes("\"type\":\"trial_signup\""), [confirmPublish, blocks]);
  const trialCfg = trpc.public.studioTrialConfig.useQuery(undefined, { enabled: needsTrial, staleTime: 60_000, retry: false });
  const trialOpen = needsTrial && trialCfg.data ? !!trialCfg.data.endpoint : undefined;
  // Tamaño del resumen publicado: lo mide el servidor al abrir la revisión (las traducciones no tienen ese tope)
  const { mutate: measureSummary, reset: resetSummary, data: summarySize } = trpc.cms.pageSummarySize.useMutation();
  useEffect(() => {
    resetSummary();
    if (confirmPublish && !lang) measureSummary({ blocks });
  }, [confirmPublish, blocks, lang, measureSummary, resetSummary]);
  const publishIssues = useMemo((): PublishIssue[] => {
    if (!confirmPublish) return [];
    const compIssues: PublishIssue[] = !globals.loaded ? [] : componentIssues(blocks, (k) => { const e = globals.lookup(k); return e ? { key: e.key, name: e.name, status: e.status, published: e.published } : undefined; }).map((i) => ({ blockId: i.blockId, block: blockLabel("global_ref"), message: i.message, params: i.params, ...(i.blocking ? { blocking: true } : {}) }));
    const base = [...prePublishIssues(blocks, priceReview, captchaReady, trialOpen, pagesQ.data ? pages.map((p) => ({ slug: p.slug, isPublished: p.isPublished })) : undefined, summarySize?.bytes), ...compIssues];
    // ES-021: desbordes medidos en el lienzo de la vista activa (solo avisan)
    const m = measureCanvasOverflow();
    if (!m) return base;
    const vdev = deviceForWidth(m.viewport);
    const dev = `${vdev === "mobile" ? tx("móvil") : vdev === "tablet" ? tx("tableta") : tx("escritorio")} · ${m.viewport} px`;
    // ES-047: solo avisan los desbordes que son errores; los intencionados (desplazamiento propio o marcados) no
    const extra: PublishIssue[] = classifyOverflow(m.samples, m.viewport, m.pageScrollWidth, intentionalIds(blocks)).filter((o) => o.intent === "error").map((o) => {
      const b = o.blockId ? findBlock(blocks, o.blockId)?.block : undefined;
      const message = overflowMessage(o.kind, o.cause);
      return { blockId: o.blockId, block: b ? blockLabel(b.type) : "Página", message, params: { n: o.by, device: dev } };
    });
    return [...base, ...extra];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [confirmPublish, blocks, priceReview, captchaReady, trialOpen, device, pagesQ.data, pages, globals.loaded, globals.lookup, summarySize]);
  // ES-008: estado del formulario seleccionado en la web publicada (solo se pregunta si el bloque lo necesita)
  const selForm = formNeeds(selected);
  const selTrial = trpc.public.studioTrialConfig.useQuery(undefined, { enabled: selForm.trial, staleTime: 60_000, retry: false });
  const selCaptcha = trpc.public.studioFormCaptcha.useQuery(undefined, { enabled: selForm.captcha, staleTime: 60_000, retry: false });
  const selFormStatus = formStatus(selected, selForm.trial && selTrial.data ? !!selTrial.data.endpoint : undefined, selForm.captcha && selCaptcha.data ? !!selCaptcha.data.siteKey : undefined);
  const doPublish = async () => {
    // Nunca se publica con el documento sin cargar: los bloques en pantalla podrían ser los de otra página
    if (!slug || !doc.loaded) return;
    if (settingsPending.current) {
      setConfirmPublish(false);
      return void toast.error(tx("Guarda antes los ajustes de la página que has cambiado."));
    }
    if (waDraft) {
      setConfirmPublish(false);
      return void toast.error(tx("Guarda o descarta antes los cambios del botón de WhatsApp."));
    }
    const seen = doc.snapshot().adopted;
    setQueued("publish");
    try {
      if (pagePending) {
        await doc.exclusive(async () => {
          const sent = doc.snapshot();
          if (sent.adopted !== seen) throw new Error(tx("La página se ha actualizado desde otra sesión: revísala y vuelve a publicar."));
          if (lang) {
            const r = await limitRequest(publishTr.mutateAsync({ slug, locale: lang, blocks: sent.blocks, baseToken: sent.token }));
            doc.markSaved(false, (r as { token?: string }).token, sent.revision);
          } else doc.markSaved(false, (await limitRequest(publish.mutateAsync({ slug, blocks: sent.blocks, baseToken: sent.token }))).token, sent.revision);
        });
      }
      if (waPending) {
        utils.whatsappButton.get.setData(undefined, await publishWhatsapp.mutateAsync());
        await utils.public.getTheme.invalidate();
      }
      setConfirmPublish(false);
      markGuide("publish");
      let url: string | null = page?.isHome ? "/" : `/${slug}`;
      if (lang) url = (await utils.cms.translationStudio.fetch({ slug, locale: lang }, { staleTime: 0 })).version?.publicPath ?? null;
      if (url) toast.success(tx("Publicado. Ya se ve en tu web."), { action: { label: tx("Ver"), onClick: () => window.open(url!, "_blank", "noopener") } });
      else toast.success(tx("Publicado. Se verá cuando publiques el idioma en Web › Idiomas."));
      // El editor no se recarga (ya tiene lo publicado): solo se actualiza el origen de lo que muestra
      await Promise.all([utils.cms.sitePages.invalidate(), utils.cms.pagesOverview.invalidate(), utils.cms.pageVersions.invalidate(), lang ? utils.cms.translationStudio.invalidate({ slug, locale: lang }) : utils.cms.pageEditor.invalidate({ slug })]);
    } catch (e) {
      if (isConflict(e)) {
        setConfirmPublish(false);
        return doc.reportConflict();
      }
      toast.error((e as Error).message || tx("No se ha podido publicar la página"));
    } finally {
      setQueued(null);
    }
  };

  const doRestore = async (id: number) => {
    if (!slug) return;
    setQueued("restore");
    try {
      await doc.exclusive(async () => {
        const r = await limitRequest(restore.mutateAsync({ slug, id, ...localeInput, baseToken: doc.snapshot().token }));
        doc.change(r.blocks as PageBlock[]);
        doc.markSaved(true, (r as { token?: string }).token);
      });
      setViewing(null);
      setVersionsOpen(false);
      setConfirmRestore(null);
      setSelectedId(null);
      toast.success(tx("Versión recuperada como borrador. Publica para que se vea en tu web."));
      void utils.cms.sitePages.invalidate();
    } catch (e) {
      if (isConflict(e)) {
        setConfirmRestore(null);
        return doc.reportConflict();
      }
      toast.error((e as Error).message || tx("No se ha podido recuperar la versión"));
    } finally {
      setQueued(null);
    }
  };

  const doDiscard = async () => {
    if (!slug) return;
    try {
      await doc.exclusive(async () => {
        if (lang) await limitRequest(discardTr.mutateAsync({ slug, locale: lang }));
        else await limitRequest(discard.mutateAsync({ slug }));
        // Un autoguardado que estuviera esperando ya no debe volver a crear el borrador descartado
        doc.abandon();
      });
    } catch (e) {
      return void toast.error((e as Error).message);
    }
    setConfirmDiscard(false);
    setSelectedId(null);
    await doc.reload();
    void utils.cms.sitePages.invalidate();
    void utils.cms.pagesOverview.invalidate();
    toast.success(tx("Cambios descartados: vuelves a ver lo que está publicado."));
  };

  const openPreview = async () => {
    if (!slug) return;
    if (!(await doc.save())) return toast.error(tx("Guarda el borrador antes de abrir la vista previa."));
    window.open(`/admin/cms/paginas/vista-previa/${slug}${lang ? `?locale=${lang}` : ""}`, "_blank", "noopener");
  };

  /** Cambiar de idioma: con cambios sin guardar, la persona decide; nunca se guardan en otra versión. */
  const requestLanguage = (next: string) => {
    if (next === content.locale) return;
    if (doc.dirty || settingsPending.current) setSwitchTo(next);
    else content.setLocale(next);
  };
  const saveAndSwitch = async () => {
    const next = switchTo;
    if (!next) return;
    if (doc.dirty && !(await doc.save())) return void toast.error(tx("No se ha podido guardar: sigues en la misma versión."));
    if (settingsPending.current && !(await settingsPending.current.save())) return;
    content.setLocale(next);
  };
  const discardAndSwitch = () => {
    if (!switchTo) return;
    doc.abandon();
    content.setLocale(switchTo);
  };
  const publicUrl = lang ? version?.publicPath ?? null : page?.isPublished ? (page.isHome ? "/" : `/${page.slug}`) : null;
  const canDiscard = lang ? !!version?.hasPublished && doc.hasDraft : !!page?.isPublished && doc.hasDraft;

  // ── Estado de la página ──
  const source = doc.editor.data?.source;
  const isPublished = lang ? !!version?.hasPublished && version.state !== "draft" : !!page?.isPublished;
  // Mientras el documento no esté cargado (cambio de página) no se edita, ni se publica, ni se muestra la estructura anterior
  const editable = !!page && !missingVersion && doc.loaded;
  const pagePending = editable && (doc.dirty || doc.hasDraft || !isPublished || source === "converted");
  // El botón de WhatsApp es de todo el sitio: su borrador se publica aunque la página no haya cambiado
  const pendingPublish = pagePending || (editable && waPending);
  const status = !editable
    ? null
    : doc.status === "saving"
      ? { label: tx("Guardando…"), tone: "muted" as const, icon: Loader2 }
      : doc.status === "error"
        ? { label: doc.offline ? tx("Sin conexión: se guardará al volver") : tx("No se ha guardado"), tone: "error" as const, icon: CircleAlert }
        : doc.dirty
          ? { label: tx("Cambios sin guardar"), tone: "muted" as const, icon: null }
          : doc.hasDraft
            ? { label: isPublished ? tx("Cambios sin publicar") : tx("Borrador guardado"), tone: "draft" as const, icon: null }
            : isPublished
              ? { label: tx("Publicada"), tone: "ok" as const, icon: Check }
              : { label: tx("Sin publicar"), tone: "muted" as const, icon: null };

  // Datos de la empresa ({{telefono}}…) que usa la página y aún están vacíos
  const missingTokens = useMemo(() => {
    if (!tokens.data) return [];
    const data = tokens.data as Record<string, string | null | undefined>;
    const used = new Set(Array.from(JSON.stringify(blocks).matchAll(/\{\{\s*([a-z_]+)\s*\}\}/g), (m) => m[1]));
    return Array.from(used).filter((k) => k in SITE_TOKEN_LABELS && !String(data[k] ?? "").trim()).map((k) => tx(SITE_TOKEN_LABELS[k]));
  }, [blocks, tokens.data]);

  // ── Lienzo: el marco del ancho del dispositivo, reducido si no cabe ──
  const areaRef = useRef<HTMLDivElement>(null);
  const [area, setArea] = useState({ w: 1000, h: 700 });
  useEffect(() => {
    const el = areaRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => setArea({ w: entry.contentRect.width, h: entry.contentRect.height }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const baseDev = DEVICES.find((d) => d.key === device)!;
  const dev = { ...baseDev, width: customWidth ?? canvasWidthFor(device, baseDev.width, breakpoints) };
  /** Aplica un ancho libre y edita la configuración del dispositivo que le corresponde en la web */
  const applyWidth = (raw: unknown) => {
    const w = clampPreviewWidth(raw);
    if (w == null) return;
    setCustomWidth(w);
    setDevice(deviceForWidth(w));
    setZoom(null);
  };
  /** ES-020: arrastrar el borde derecho del lienzo cambia su ancho; el zoom se fija mientras dura para que no salte */
  const dragWidth = (e: React.PointerEvent<HTMLElement>) => {
    e.preventDefault();
    const startX = e.clientX, startW = dev.width, startScale = scale, centered = !overflowX;
    setZoom(startScale);
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => {
      const w = widthFromDrag(startW, ev.clientX - startX, startScale, centered);
      setCustomWidth(w);
      setDevice(deviceForWidth(w));
    };
    const up = () => { el.removeEventListener("pointermove", move); el.removeEventListener("pointerup", up); el.removeEventListener("pointercancel", up); };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
  };
  const pad = area.w < 500 ? 12 : device === "desktop" ? 20 : 28;
  const fitScale = Math.min(1, Math.max(0.3, (area.w - pad * 2) / dev.width));
  const scale = zoom ?? fitScale;
  const overflowX = dev.width * scale > area.w - pad * 2 + 1;
  const stepZoom = (dir: 1 | -1) => {
    const cur = zoom ?? fitScale;
    const next = dir > 0 ? ZOOM_STEPS.find((z) => z > cur + 0.001) : [...ZOOM_STEPS].reverse().find((z) => z < cur - 0.001);
    if (next) setZoom(next);
  };
  // Franja de controles flotantes (modo concentrado y «Opciones») cuando el inspector está oculto: no tapan la página
  const floatBar = !rightOpen && !viewing;
  const frameH = Math.max(320, area.h - pad * 2 - (viewing ? 52 : 0) - (floatBar ? 40 : 0));

  if (pagesQ.error) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background p-4">
        <div className="w-full max-w-md space-y-3">
          {pagesQ.error.data?.code === "FORBIDDEN" ? (
            <PanelEmpty title={tx("No puedes abrir Elephant Studio")} description={tx("Tu cuenta no tiene permiso para editar la web de la empresa.")} />
          ) : (
            <PanelError title={tx("No puedes abrir Elephant Studio")} error={pagesQ.error} onRetry={() => void pagesQ.refetch()} />
          )}
          <div className="text-center">
            <Button variant="outline" asChild>
              <Link href="/admin">{tx("Volver al panel")}</Link>
            </Button>
          </div>
        </div>
      </div>
    );
  }

  const notFound = !!pagesQ.data && !pagesQ.isFetching && !!routeSlug && !page && doc.editor.data === null;
  const hl = headerActionLabels(headerW || 1280);
  const plan = planHeaderTools(toolsW - 8);
  const inl = (id: HeaderToolId) => plan.inline.includes(id);
  const lab = (id: HeaderToolId) => plan.labeled.includes(id);
  const inMenu = (id: HeaderToolId) => plan.menu.includes(id);
  const ModuleIcon = selected ? moduleIcon(moduleDef(selected.type)?.icon) : null;

  return (
    <StudioUndoContext.Provider value={panelUndo}>
    <div className="fixed inset-0 z-40 flex flex-col bg-background text-foreground" data-studio-fields="">
      {/* ── Barra superior ── */}
      <header ref={headerRef} className="flex min-h-14 w-full min-w-0 shrink-0 flex-wrap items-center gap-x-1.5 gap-y-1 border-b border-border bg-background px-2 py-1 sm:gap-x-2 md:px-3 lg:h-14 lg:flex-nowrap lg:py-0">
        {/* El editor no tiene título visible propio (el nombre de la página va en el selector): un único h1 solo para lectores de pantalla */}
        <h1 className="sr-only">{langName ? `${pageTitle} · ${langName}` : pageTitle}</h1>
        <Button variant="ghost" size="icon" className="h-9 w-9 shrink-0" asChild title={tx("Volver a las páginas")}>
          <Link href="/admin/cms/paginas" aria-label={tx("Volver a las páginas")}>
            <ArrowLeft className="h-4 w-4" />
          </Link>
        </Button>
        <CorporateBackButton />
        <div className="hidden shrink-0 items-center gap-2 pr-1 lg:flex">
          <span className="flex h-7 w-7 items-center justify-center rounded-lg text-[13px] font-bold text-primary-foreground" style={{ background: `linear-gradient(135deg, ${ACCENT}, color-mix(in oklab, ${ACCENT} 60%, white))` }} aria-hidden>S</span>
          {hl.studioName && <span className="text-sm font-semibold tracking-tight">{tx("Elephant Studio")}</span>}
        </div>
        <span className="hidden h-6 w-px bg-border lg:block" aria-hidden />
        <Button variant="ghost" size="icon" className={cn("h-9 w-9 shrink-0", leftOpen && "bg-muted")} onClick={() => setLeftOpen((v) => !v)} aria-label={leftOpen ? tx("Ocultar panel izquierdo") : tx("Mostrar panel izquierdo")} title={tx("Panel izquierdo")}>
          <PanelLeft className="h-4 w-4" />
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" className="h-9 min-w-0 max-w-[112px] shrink gap-1.5 px-2 sm:max-w-[150px] sm:px-2.5 lg:max-w-[220px]">
              <span className="min-w-0 overflow-hidden text-ellipsis whitespace-nowrap text-sm font-medium">{langName ? `${pageTitle} · ${langName}` : pageTitle}</span>
              <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="max-h-[70vh] w-64 overflow-y-auto">
            <DropdownMenuLabel>{tx("Páginas de tu web")}</DropdownMenuLabel>
            {localized.map((p) => (
              <DropdownMenuItem key={p.slug} onSelect={() => void openPage(p.slug)} className="gap-2">
                <span className={cn("h-2 w-2 shrink-0 rounded-full", !p.isPublished ? "bg-muted-foreground/40" : p.hasDraft ? "bg-warning" : "bg-success")} aria-hidden />
                <span className="min-w-0 flex-1 overflow-hidden text-ellipsis whitespace-nowrap">{p.title}</span>
                {p.isHome && <span className="text-xs text-muted-foreground">{tx("Portada")}</span>}
                {p.slug === slug && <Check className="h-3.5 w-3.5" />}
              </DropdownMenuItem>
            ))}
            <DropdownMenuSeparator />
            <DropdownMenuItem asChild>
              <Link href="/admin/cms/paginas">{tx("Gestionar páginas")}</Link>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <ContentLanguageSelect compact className={hl.studioName || headerW >= 1500 ? "lg:[&_select]:max-w-[13rem]" : "lg:[&_select]:max-w-[8rem]"} languages={content.languages} value={content.locale} onChange={requestLanguage} />
        {status && (
          <span
            className={cn(
              "inline-flex shrink-0 items-center gap-1.5 rounded-full border border-transparent px-2 py-1 text-xs font-medium md:px-2.5",
              status.tone === "ok" && "border-success/30 bg-success/10 text-success",
              status.tone === "draft" && "border-warning/30 bg-warning/10 text-warning",
              status.tone === "error" && "border-danger/30 bg-danger/10 text-danger",
              status.tone === "muted" && "bg-muted text-muted-foreground",
            )}
            title={doc.error ?? (doc.savedAt ? tx("Borrador guardado a las {time}", { time: format.time(doc.savedAt) }) : undefined)}
            role={status.tone === "error" ? "alert" : "status"}
          >
            {status.icon ? <status.icon className={cn("h-3 w-3", status.icon === Loader2 && "animate-spin")} /> : !hl.status && <span className="h-2 w-2 rounded-full bg-current" aria-hidden />}
            <span className={hl.status ? "whitespace-nowrap" : "sr-only"}>{status.label}</span>
          </span>
        )}
        {doc.status === "error" && (
          <Button variant="outline" size="sm" className="h-7 shrink-0 px-2 text-xs" onClick={() => void doc.save().then((ok) => ok && toast.success(tx("Borrador guardado")))} title={doc.error ?? undefined}>{tx("Reintentar")}</Button>
        )}

        <div ref={toolsRef} className="order-last flex min-w-0 basis-full items-center justify-center gap-1 overflow-hidden px-1 py-1 lg:order-none lg:min-w-[216px] lg:flex-1 lg:basis-[216px]">
          <Button variant="ghost" size="icon" className="h-9 w-9" onClick={doc.undo} disabled={!doc.loaded || !doc.canUndo || !!viewing} aria-label={tx("Deshacer")} title={tx("Deshacer (Ctrl+Z)")}>
            <Undo2 className="h-4 w-4" />
          </Button>
          <Button variant="ghost" size="icon" className="h-9 w-9" onClick={doc.redo} disabled={!doc.loaded || !doc.canRedo || !!viewing} aria-label={tx("Rehacer")} title={tx("Rehacer (Ctrl+Mayús+Z)")}>
            <Redo2 className="h-4 w-4" />
          </Button>
          <span className="mx-1 h-6 w-px bg-border" aria-hidden />
          <div className="flex shrink-0 rounded-lg bg-muted p-0.5" role="radiogroup" aria-label={tx("Dispositivo")}>
            {DEVICES.map((d) => (
              <button
                key={d.key}
                type="button"
                role="radio"
                aria-checked={device === d.key}
                aria-label={tx(d.label)}
                title={tx("{label} ({width} px)", { label: tx(d.label), width: canvasWidthFor(d.key, d.width, breakpoints) })}
                onClick={() => {
                  setCustomWidth(null);
                  setDevice(d.key);
                  if (d.key === "mobile") markGuide("mobile");
                }}
                className={cn("rounded-md px-2.5 py-1.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", device === d.key ? "bg-primary/20 text-foreground shadow-sm ring-1 ring-inset ring-primary/50" : "text-muted-foreground hover:text-foreground")}
              >
                <d.icon className="h-4 w-4" />
              </button>
            ))}
          </div>

          {inl("width") && (
          <label className="flex shrink-0 items-center gap-1 rounded-lg bg-muted px-2 py-1 text-xs text-muted-foreground">
              <span className="sr-only">{tx("Ancho del lienzo en píxeles")}</span>
              <input
                key={dev.width}
                type="number"
                inputMode="numeric"
                list="studio-preview-widths"
                min={PREVIEW_WIDTH_MIN}
                max={PREVIEW_WIDTH_MAX}
                defaultValue={dev.width}
                onBlur={(e) => { if (clampPreviewWidth(e.target.value) !== dev.width) applyWidth(e.target.value); }}
                onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }}
                title={tx("Ancho del lienzo en píxeles: escribe uno o elige una referencia (320, 390, 768, 1024, 1366, 1440, 1920…)")}
                className="h-6 w-16 rounded border border-border bg-background px-1 text-center text-xs text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
              <span aria-hidden>px</span>
              <datalist id="studio-preview-widths">{[...PREVIEW_WIDTH_PRESETS, ...customRefWidths].map((w) => <option key={w} value={w} />)}</datalist>
            </label>
          )}
          <OverflowReport
            blocks={blocks}
            nameOf={(id) => { const f = findBlock(blocks, id); return f ? nameOf(f.block) : tx("Página"); }}
            customWidths={customRefWidths}
            onCustomWidths={setCustomRefWidths}
            onWidth={applyWidth}
            onSelect={(id) => select(id)}
            onMarkIntentional={(id, on) => doc.updateBlock(id, (b) => setOverflowOk(b, on), `${id}:overflowOk`)}
            onRestore={(() => { const w = customWidth, d = device, z = zoom; return () => { setCustomWidth(w); setDevice(d); setZoom(z); }; })()}
            showLabel={lab("overflow")}
            hideTrigger={!inl("overflow")}
            externalOpen={overflowOpen}
            onExternalOpen={setOverflowOpen}
          />
          <ResponsiveTools
            blocks={blocks}
            canvasBlocks={canvasBlocks}
            tokens={(tokens.data ?? {}) as ToCanvas["tokens"]}
            pageTitle={pageTitle}
            pagePath={pagePath}
            pageCrumbs={pageCrumbs}
            lang={lang ?? undefined}
            device={device}
            customWidths={customRefWidths}
            onBlocks={(next) => doc.change(next)}
            onBreakpointsSaved={retryCanvas}
            showLabel={lab("responsive")}
            hideTrigger={!inl("responsive")}
            externalOpen={responsiveOpen}
            onExternalOpen={setResponsiveOpen}
          />
          {inl("production") && (
            <button
              type="button"
              onClick={toggleProductionView}
              aria-pressed={productionView}
              aria-label={lab("production") ? undefined : tx("Como en producción")}
              title={tx("Ver como en producción: oculta del lienzo los bloques que están ocultos en este tamaño")}
              className={cn("inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 py-1.5 text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", productionView ? "bg-primary/20 text-foreground" : "bg-muted text-muted-foreground hover:text-foreground")}
            >
              <Eye className="h-4 w-4" aria-hidden />{lab("production") && <span>{tx("Como en producción")}</span>}
            </button>
          )}
          {inl("compose") && (
            <button
              type="button"
              onClick={() => setComposeOn((v) => !v)}
              aria-pressed={composeOn}
              aria-label={lab("compose") ? undefined : tx("Mover y redimensionar")}
              title={tx("Mover y redimensionar en el lienzo: asas, guías de ajuste y selección múltiple")}
              className={cn("inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 py-1.5 text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", composeOn ? "bg-primary/20 text-foreground" : "bg-muted text-muted-foreground hover:text-foreground")}
            >
              {lab("compose") ? <span>{tx("Mover y redimensionar")}</span> : <span aria-hidden>✥</span>}
            </button>
          )}
          {inl("spacing") && (
            <button
              type="button"
              onClick={() => setShowSpacing((v) => !v)}
              aria-pressed={showSpacing}
              aria-label={lab("spacing") ? undefined : tx("Espacios")}
              title={tx("Ver los espacios del bloque seleccionado: márgenes en naranja y rellenos en verde")}
              className={cn("inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 py-1.5 text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", showSpacing ? "bg-primary/20 text-foreground" : "bg-muted text-muted-foreground hover:text-foreground")}
            >
              {lab("spacing") ? <span>{tx("Espacios")}</span> : <span aria-hidden>▭</span>}
            </button>
          )}
          <ReferenceButton value={reference} onChange={setReference} selectedBlock={selectedId && !viewing ? (findBlock(blocks, selectedId)?.block ?? null) : null} onUpdateBlock={selectedId && !viewing ? (fn) => doc.updateBlock(selectedId, fn) : undefined} showLabel={lab("reference")} hideTrigger={!inl("reference")} externalOpen={referenceOpen} onExternalOpen={setReferenceOpen} />
          {inl("zoom") && (
          <div className="flex shrink-0 items-center rounded-lg bg-muted p-0.5" role="group" aria-label={tx("Zoom del lienzo")}>
              <button type="button" onClick={() => stepZoom(-1)} disabled={scale <= ZOOM_STEPS[0] + 0.001} className="rounded-md px-1.5 py-1.5 text-muted-foreground hover:text-foreground disabled:opacity-40" aria-label={tx("Alejar")} title={tx("Alejar")}>
                <ZoomOut className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => setZoom(null)}
                className={cn("min-w-[52px] rounded-md px-1.5 py-1 text-xs font-medium tabular-nums", zoom === null ? "bg-primary/20 text-foreground shadow-sm ring-1 ring-inset ring-primary/50" : "text-muted-foreground hover:text-foreground")}
                title={tx("Ajustar al espacio disponible")}
                aria-label={tx("Zoom {v} %. Pulsa para ajustar", { v: Math.round(scale * 100) })}
              >
                {zoom === null ? tx("Ajustar") : tx("{v} %", { v: Math.round(scale * 100) })}
              </button>
              <button type="button" onClick={() => stepZoom(1)} disabled={scale >= ZOOM_STEPS[ZOOM_STEPS.length - 1] - 0.001} className="rounded-md px-1.5 py-1.5 text-muted-foreground hover:text-foreground disabled:opacity-40" aria-label={tx("Acercar")} title={tx("Acercar")}>
                <ZoomIn className="h-4 w-4" />
              </button>
            </div>
          )}
          {inl("focus") && (
            <Button
              variant="ghost"
              size="icon"
              className="h-9 w-9 shrink-0"
              onClick={toggleFocus}
              aria-pressed={focusMode}
              aria-label={focusMode ? tx("Salir del modo concentrado y mostrar los paneles (Ctrl + .)") : tx("Modo concentrado: ampliar el lienzo ocultando los paneles (Ctrl + .)")}
              title={focusMode ? tx("Mostrar los paneles (Ctrl + .)") : tx("Modo concentrado: solo la página (Ctrl + .)")}
            >
              {focusMode ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
            </Button>
          )}
          {inl("mode") && (
          <div className="flex shrink-0 items-center rounded-lg bg-muted p-0.5" role="radiogroup" aria-label={tx("Modo de edición")}>
            {[
              { v: false, label: tx("Sencillo") },
              { v: true, label: tx("Profesional") },
            ].map((m) => (
              <button
                key={m.label}
                type="button"
                role="radio"
                aria-checked={pro === m.v}
                title={m.v ? tx("Diseño avanzado, móvil, animaciones, anclas y opciones avanzadas de cada módulo") : tx("Lo esencial: textos, imágenes, botones y diseño básico")}
                onClick={() => {
                  if (pro === m.v) return;
                  setPro(m.v);
                  toast(m.v ? tx("Modo profesional: diseño avanzado y pestaña «Avanzado» en el inspector.") : tx("Modo sencillo: lo esencial para editar el contenido de tu web."));
                }}
                className={cn("rounded-md px-2.5 py-1 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", pro === m.v ? "bg-primary/20 text-foreground shadow-sm ring-1 ring-inset ring-primary/50" : "text-muted-foreground hover:text-foreground")}
              >
                {m.label}
              </button>
            ))}
          </div>
          )}
        </div>

        <span className="max-lg:flex-1 lg:hidden" aria-hidden />
        {/* BE-17: grupo de acciones principales reservado (shrink-0): nunca se corta ni se oculta */}
        <div className="flex shrink-0 items-center gap-x-1.5 sm:gap-x-2" data-studio-header-actions>
        <Button variant="ghost" size="icon" className="hidden h-9 w-9 shrink-0 lg:inline-flex" onClick={() => setVersionsOpen(true)} aria-label={tx("Historial de versiones")} title={tx("Historial de versiones")}>
          <History className="h-4 w-4" />
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon" className="h-9 w-9 shrink-0" aria-label={tx("Más opciones")}>
              <MoreHorizontal className="h-4 w-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="max-h-[80vh] w-64 overflow-y-auto">
            {plan.menu.length > 0 && (
              <>
                <DropdownMenuLabel>{tx("Herramientas del lienzo")}</DropdownMenuLabel>
                {inMenu("compose") && <DropdownMenuCheckboxItem checked={composeOn} onCheckedChange={(v) => setComposeOn(!!v)}>{tx("Mover y redimensionar")}</DropdownMenuCheckboxItem>}
                {inMenu("production") && <DropdownMenuCheckboxItem checked={productionView} onCheckedChange={() => toggleProductionView()}>{tx("Como en producción")}</DropdownMenuCheckboxItem>}
                {inMenu("spacing") && <DropdownMenuCheckboxItem checked={showSpacing} onCheckedChange={(v) => setShowSpacing(!!v)}>{tx("Espacios")}</DropdownMenuCheckboxItem>}
                {inMenu("zoom") && (
                  <>
                    <DropdownMenuItem disabled={scale <= ZOOM_STEPS[0] + 0.001} onSelect={() => stepZoom(-1)}><ZoomOut className="mr-2 h-4 w-4" />{" "}{tx("Alejar")}</DropdownMenuItem>
                    <DropdownMenuItem disabled={scale >= ZOOM_STEPS[ZOOM_STEPS.length - 1] - 0.001} onSelect={() => stepZoom(1)}><ZoomIn className="mr-2 h-4 w-4" />{" "}{tx("Acercar")}</DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => setZoom(null)}>{tx("Ajustar")}{zoom === null ? "" : ` (${Math.round(scale * 100)} %)`}</DropdownMenuItem>
                  </>
                )}
                {inMenu("width") && (
                  <DropdownMenuSub>
                    <DropdownMenuSubTrigger>{tx("Ancho del lienzo")}</DropdownMenuSubTrigger>
                    <DropdownMenuSubContent className="max-h-[60vh] overflow-y-auto">
                      {[...PREVIEW_WIDTH_PRESETS, ...customRefWidths].map((w) => (
                        <DropdownMenuItem key={w} onSelect={() => applyWidth(w)}>
                          {w} px{w === dev.width && <Check className="ml-auto h-3.5 w-3.5" aria-hidden />}
                        </DropdownMenuItem>
                      ))}
                    </DropdownMenuSubContent>
                  </DropdownMenuSub>
                )}
                {inMenu("overflow") && <DropdownMenuItem onSelect={() => setOverflowOpen(true)}><ScanSearch className="mr-2 h-4 w-4" />{" "}{tx("Desbordes")}</DropdownMenuItem>}
                {inMenu("responsive") && <DropdownMenuItem onSelect={() => setResponsiveOpen(true)}><Columns3 className="mr-2 h-4 w-4" />{" "}{tx("Responsive")}</DropdownMenuItem>}
                {inMenu("reference") && <DropdownMenuItem onSelect={() => setReferenceOpen(true)}><Layers2 className="mr-2 h-4 w-4" />{" "}{tx("Referencia")}</DropdownMenuItem>}
                {inMenu("focus") && (
                  <DropdownMenuItem onSelect={toggleFocus}>
                    {focusMode ? <Minimize2 className="mr-2 h-4 w-4" /> : <Maximize2 className="mr-2 h-4 w-4" />}{" "}{tx("Modo concentrado")}
                  </DropdownMenuItem>
                )}
                {inMenu("mode") && (
                  <DropdownMenuItem onSelect={() => setPro(!pro)}>
                    {pro ? tx("Pasar al modo sencillo") : tx("Pasar al modo profesional")}
                  </DropdownMenuItem>
                )}
                <DropdownMenuSeparator />
              </>
            )}
            <DropdownMenuItem className="sm:hidden" disabled={!page || !!viewing || !doc.dirty} onSelect={() => void doc.save().then((ok) => ok && toast.success(tx("Borrador guardado. Tu web no cambia hasta que publiques.")))}>
              <Save className="mr-2 h-4 w-4" />{" "}{tx("Guardar el borrador")}</DropdownMenuItem>
            <DropdownMenuItem className="sm:hidden" disabled={!page} onSelect={openPreview}>
              <Eye className="mr-2 h-4 w-4" />{" "}{tx("Vista previa del borrador")}</DropdownMenuItem>
            <DropdownMenuItem className="lg:hidden" onSelect={() => setVersionsOpen(true)}>
              <History className="mr-2 h-4 w-4" />{" "}{tx("Historial de versiones")}</DropdownMenuItem>
            {publicUrl && (
              <DropdownMenuItem onSelect={() => window.open(publicUrl, "_blank", "noopener")}>
                <ExternalLink className="mr-2 h-4 w-4" />{" "}{tx("Ver la página publicada")}</DropdownMenuItem>
            )}
            <DropdownMenuItem
              onSelect={() => {
                reopenGuide();
                setLeftOpen(true);
                setLeftTab("add");
              }}
            >
              <LifeBuoy className="mr-2 h-4 w-4" />{" "}{tx("Ayuda: primeros pasos")}</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => setShortcuts(true)}>
              <Keyboard className="mr-2 h-4 w-4" />{" "}{tx("Atajos de teclado")}</DropdownMenuItem>
            {/* ES-049: gestión humana de las conexiones de asistentes de IA (sin entrada en el menú lateral) */}
            <DropdownMenuItem asChild>
              <Link href="/admin/studio-conexiones-ia">{tx("Conexiones de IA")}</Link>
            </DropdownMenuItem>
            {canDiscard && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem className="text-destructive focus:text-destructive" onSelect={() => setConfirmDiscard(true)}>{tx("Descartar los cambios sin publicar")}</DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
        <span className="mx-0.5 hidden h-5 w-px bg-border sm:block" aria-hidden="true" />
        <Button variant="ghost" size="sm" className="hidden h-9 shrink-0 sm:inline-flex" onClick={() => void doc.save().then((ok) => ok && toast.success(tx("Borrador guardado. Tu web no cambia hasta que publiques.")))} disabled={!editable || !!viewing || !doc.dirty || doc.status === "saving"} aria-label={tx("Guardar")} title={tx("Guardar el borrador")}>
          <Save className={cn("h-4 w-4", hl.saveAndPreview && "mr-1.5")} />{hl.saveAndPreview && <span>{tx("Guardar")}</span>}
        </Button>
        <Button variant="outline" size="sm" className="hidden h-9 shrink-0 sm:inline-flex" onClick={openPreview} disabled={!editable} aria-label={tx("Vista previa")} title={tx("Vista previa del borrador")}>
          <Eye className={cn("h-4 w-4", hl.saveAndPreview && "mr-1.5")} />{hl.saveAndPreview && <span>{tx("Vista previa")}</span>}
        </Button>
        <Button
          size="sm"
          className="h-9 shrink-0 whitespace-nowrap text-primary-foreground hover:opacity-90"
          style={{ background: ACCENT }}
          onClick={() => setConfirmPublish(true)}
          disabled={!perms.canPublish || !editable || !!viewing || !pendingPublish || queued !== null || publish.isPending || publishTr.isPending || publishWhatsapp.isPending}
          title={!perms.canPublish ? denied("publish") : viewing ? tx("Vuelve a tu borrador para publicar") : !pendingPublish ? tx("No hay cambios pendientes: tu web ya muestra esta versión") : isPublished ? tx("Publicar de nuevo los cambios en tu web") : tx("Publicar los cambios en tu web")}
          aria-label={isPublished ? tx("Volver a publicar") : tx("Publicar")}
        >
          <Upload className={cn("h-4 w-4", hl.publish && "mr-1.5")} />{hl.publish && <span>{isPublished ? tx("Volver a publicar") : tx("Publicar")}</span>}</Button>
        <Button variant="ghost" size="icon" className={cn("h-9 w-9 shrink-0", rightOpen && "bg-muted")} onClick={() => setRightOpen((v) => !v)} aria-label={rightOpen ? tx("Ocultar inspector") : tx("Mostrar inspector")} title={tx("Inspector")}>
          <PanelRight className="h-4 w-4" />
        </Button>
        </div>
      </header>
      {chromeInDraft && (
        <div className="shrink-0 border-b border-border px-2 py-1 md:px-3">
          <ChromeDraftBar onChanged={onChromeDraftChanged} onPreview={slug ? () => window.open(`/admin/cms/paginas/vista-previa/${slug}${lang ? `?locale=${lang}` : ""}`, "_blank", "noopener") : undefined} />
        </div>
      )}

      <div className="relative flex min-h-0 w-full min-w-0 flex-1">
        {/* Por debajo de 1024 px los paneles son cajones: un toque fuera los cierra */}
        {(leftOpen || rightOpen) && (
          <button type="button" tabIndex={-1} aria-hidden className="absolute inset-0 z-20 cursor-default bg-black/30 lg:hidden" onClick={() => { setLeftOpenRaw(false); setRightOpenRaw(false); }} />
        )}
        {/* ── Panel izquierdo ── */}
        {leftOpen && (
          <aside className="absolute inset-y-0 left-0 z-30 w-[min(88vw,300px)] shrink-0 overflow-hidden border-r border-border bg-background shadow-md duration-200 animate-in fade-in slide-in-from-left-3 motion-reduce:animate-none lg:static lg:w-[244px] lg:shadow-none xl:w-[264px] 2xl:w-[280px]" aria-label={tx("Biblioteca y estructura")}>
            <PartSelectionContext.Provider value={{ part: selectedPart, select: (blockId, key) => handlerRef.current({ kind: "part", id: blockId, key }) }}>
            <LeftPanel
              tab={leftTab}
              onTab={setLeftTab}
              modules={modules}
              presets={presets}
              onInsert={(p) => insert(p)}
              destination={tx("Se añadirá {where}.", { where: clickDestination })}
              groupSide={selectedRun ? { value: groupSide, onChange: setGroupSide } : undefined}
              onBatch={batch}
              layers={viewing ? undefined : {
                editorHidden,
                stack,
                onClearStack: () => setStack([]),
                onLock: lockBlocks,
                onRename: (id, name) => doc.change(renameLayer(blocks, id, name)),
                onToggleDevice: (id, d) => doc.change(toggleDevice(blocks, id, d)),
                onToggleEditorHidden: toggleEditorHidden,
                onLocate: (id) => { select(id); setLocate((l) => ({ nonce: (l?.nonce ?? 0) + 1, id })); },
                onDuplicateGroup: duplicateRun,
                onCopy: copyComponents,
                onPaste: pasteBlock,
                canPaste: canPasteComponents,
                onCopyLook: copyLookOf,
                onPasteLook: pasteLookOn,
              }}
              onUngroup={(groupId) => doc.change(blocks.map((b) => (b.group?.id === groupId ? ungrouped(b) : b)))}
              onAtEnd={found && !(found.parent === null && found.index === blocks.length - 1) ? () => setSelectedId(null) : undefined}
              savedBlocks={savedBlocks}
              globals={globals}
              onDeleteSaved={(id) => deleteSaved.mutate({ id })}
              onRenameSaved={(id, name) => renameSaved.mutate({ id, name })}
              onTemplate={(key) => setTemplateKey(key)}
              blocks={doc.loaded ? blocks : []}
              selectedId={selectedId}
              device={device}
              onSelect={(id) => select(id)}
              onMove={(id, index) => moveTo(id, { parent: null, col: 0, index })}
              onMoveTo={moveTo}
              onDuplicate={duplicate}
              onDelete={remove}
              pages={localized}
              currentSlug={slug ?? ""}
              onOpenPage={(s) => void openPage(s)}
              onGlobalStyle={() => setGlobalOpen(true)}
              onWhatsapp={openWhatsapp}
              onCatalog={() => setCatalogOpen(true)}
              onImportHtml={!viewing && !lang && doc.loaded ? () => setImportOpen(true) : undefined}
              onSiteChrome={() => setChromeOpen(true)}
              guide={
                !viewing && (
                  <GuideCard
                    onTemplates={() => revealLibraryGroup("templates")}
                    onBlank={() => setAddAt({ index: blocks.length, parent: null, col: 0 })}
                    onColors={() => setGlobalOpen(true)}
                    onMobile={() => {
                      setDevice("mobile");
                      markGuide("mobile");
                    }}
                  />
                )
              }
            />
            </PartSelectionContext.Provider>
          </aside>
        )}

        {/* ── Lienzo ── */}
        <main
          ref={areaRef}
          className="relative min-w-0 flex-1 overflow-hidden"
          style={{ backgroundColor: "var(--muted)", backgroundImage: "radial-gradient(rgba(100,116,139,0.18) 1px, transparent 1px)", backgroundSize: "18px 18px" }}
          aria-label={tx("Lienzo")}
        >
          {viewing && (
            <div className="absolute inset-x-0 top-0 z-10 flex h-[52px] items-center justify-between gap-3 border-b border-primary/30 bg-primary/10 px-4 text-sm backdrop-blur">
              <span className="min-w-0">{tx("Estás viendo la")}{" "}<strong>{viewing.label}</strong>{tx(". No se puede editar; recupérala para seguir trabajando con ella.")}</span>
              <span className="flex shrink-0 gap-2">
                <Button size="sm" variant="outline" className="h-8 bg-background" onClick={() => setViewing(null)}>
                  <X className="mr-1 h-3.5 w-3.5" />{" "}{tx("Volver a mi borrador")}</Button>
                <Button size="sm" className="h-8 text-primary-foreground" style={{ background: ACCENT }} onClick={() => setConfirmRestore(viewing.id)}>{tx("Recuperar esta versión")}</Button>
              </span>
            </div>
          )}
          {version?.review && !viewing && (
            <div role="note" className="absolute inset-x-3 bottom-3 z-20 flex flex-wrap items-center justify-center gap-2 rounded-xl border border-warning/50 bg-background px-3 py-2 text-xs shadow-md">
              <span><strong>{tx("Revisar traducción")}.</strong>{" "}{tx("La versión principal ha cambiado desde que se creó o se revisó esta.")}</span>
              <Button size="sm" variant="outline" className="h-7" disabled={reviewed.isPending} onClick={() => slug && lang && reviewed.mutate({ slug, locale: lang })}>{tx("Marcar como revisada")}</Button>
            </div>
          )}
          {doc.editor.error && lang && !tr ? (
            <div className="flex h-full items-center justify-center p-4">
              <PanelError className="max-w-sm" error={doc.editor.error} title={tx("No se ha podido cargar la página")} onRetry={() => void doc.editor.refetch()} />
            </div>
          ) : missingVersion ? (
            <div className="flex h-full items-center justify-center p-4">
              <PanelEmpty className="max-w-md" title={tx("Esta página aún no tiene versión en {language}", { language: langName })} description={tx("Créala como borrador. No cambia la versión principal ni se ve en tu web hasta que la publiques.")}>
                <div className="flex flex-wrap justify-center gap-2">
                  <Button disabled={createVersion.isPending} onClick={() => slug && lang && createVersion.mutate({ slug, locale: lang, mode: "copy" })}>{tx("Crear versión en {language} a partir de la principal", { language: langName })}</Button>
                  <Button variant="outline" disabled={createVersion.isPending} onClick={() => slug && lang && createVersion.mutate({ slug, locale: lang, mode: "blank" })}>{tx("Empezar en blanco")}</Button>
                </div>
              </PanelEmpty>
            </div>
          ) : notFound ? (
            <div className="flex h-full items-center justify-center p-4">
              <PanelEmpty className="max-w-sm" title={tx("No se ha encontrado la página")}>
                <Button variant="outline" asChild>
                  <Link href="/admin/studio">{tx("Abrir la portada")}</Link>
                </Button>
              </PanelEmpty>
            </div>
          ) : (
            <div className={cn("absolute inset-0 flex overflow-auto", overflowX ? "justify-start" : "justify-center")} style={{ paddingTop: pad + (viewing ? 52 : 0) + (floatBar ? 40 : 0), paddingLeft: pad, paddingRight: pad, paddingBottom: zoom ? pad : 0 }}>
              <div
                className={cn("relative shrink-0 overflow-hidden bg-white shadow-[0_8px_40px_rgba(15,23,42,0.18)]", device === "desktop" ? "rounded-lg" : "rounded-[28px] ring-8 ring-slate-900/90")}
                style={{ width: dev.width * scale, height: frameH }}
              >
                <iframe
                  key={canvasKey}
                  ref={iframeRef}
                  src={lang ? `${STUDIO_CANVAS_PATH}?locale=${lang}` : STUDIO_CANVAS_PATH}
                  title={tx("Lienzo de {title}", { title: pageTitle })}
                  className="absolute left-0 top-0 border-0 bg-white"
                  style={{ width: dev.width, height: frameH / scale, transform: `scale(${scale})`, transformOrigin: "top left" }}
                />
                {showSpacing && <SpacingLayer blockId={selectedId} scale={scale} />}
                {composeOn && !viewing && doc.loaded && canvasReady && selectedId && (
                  <ComposeLayer ids={group.length > 1 ? group : [selectedId]} scale={scale} device={device} blocks={blocks} keepRatio={keepRatio} onChange={(next, key) => slugNow.current === slug && doc.change(next, key)} />
                )}
                <span role="separator" aria-orientation="vertical" aria-label={tx("Arrastra para cambiar el ancho del lienzo")} title={tx("Arrastra para cambiar el ancho del lienzo")} onPointerDown={dragWidth} className="absolute inset-y-0 right-0 z-20 w-2 cursor-ew-resize bg-primary/0 transition-colors hover:bg-primary/40 active:bg-primary/60" style={{ touchAction: "none" }} />
                <ReferenceLayer value={reference} canvasWidth={dev.width} scale={scale} />
                {(!doc.loaded || !canvasReady) && (
                  <div className="absolute inset-0 flex items-center justify-center bg-background">
                    {doc.editor.error ? (
                      <PanelError className="m-4 max-w-sm" error={doc.editor.error} title={tx("No se ha podido cargar la página")} onRetry={() => void doc.editor.refetch()} />
                    ) : canvasStuck ? (
                      <PanelError className="m-4 max-w-sm" title={tx("El lienzo no responde")} error={null} onRetry={retryCanvas} />
                    ) : (
                      <PanelLoading label={tx("Cargando la página")} />
                    )}
                  </div>
                )}
              </div>
            </div>
          )}
          {floatBar && (
            <div className="pointer-events-none absolute inset-x-3 top-2.5 z-20 flex items-start justify-between gap-2">
              {focusMode ? (
                <div className="pointer-events-auto hidden items-center gap-1 rounded-full border border-border bg-background py-1 pl-3 pr-1 text-xs shadow-md duration-200 animate-in fade-in lg:flex">
                  <span className="font-medium">{tx("Modo concentrado")}</span>
                  <Button size="sm" variant="ghost" className="h-7 rounded-full px-2.5 text-xs" onClick={toggleFocus} title="Ctrl + .">
                    <Minimize2 className="mr-1 h-3.5 w-3.5" />{" "}{tx("Mostrar los paneles")}</Button>
                </div>
              ) : (
                <span />
              )}
              {selected && selFormStatus && (
                <span role="status" className={cn("pointer-events-auto max-w-[min(60vw,420px)] rounded-full border px-3 py-1.5 text-xs shadow-md", selFormStatus.tone === "ok" ? "border-success/40 bg-success/10 text-foreground" : "border-warning/50 bg-warning/10 text-foreground")}>{tx(selFormStatus.message)}</span>
              )}
              {selected && (
                <span className="pointer-events-auto ml-auto flex gap-1">
                  <MeasuresButton blockId={selected.id} />
                  <Button size="sm" variant="outline" className="h-9 rounded-full bg-background shadow-md" onClick={copyBlockLook} title="Ctrl + Mayús + C">{tx("Copiar estilo")}</Button>
                  <Button size="sm" variant="outline" className="h-9 rounded-full bg-background shadow-md" onClick={pasteBlockLook} title="Ctrl + Mayús + V">{tx("Pegar estilo")}</Button>
                </span>
              )}
              {selected && !rightOpen && (
                <Button size="sm" variant="outline" className="pointer-events-auto h-9 rounded-full bg-background shadow-md duration-200 animate-in fade-in" onClick={() => openInspector(selected.id, inspTab)}>
                  <SlidersHorizontal className="mr-1.5 h-3.5 w-3.5" style={{ color: ACCENT }} />{" "}{tx("Opciones de «{label}»", { label: tx(blockLabel(selected.type)) })}
                </Button>
              )}
            </div>
          )}
          {doc.loaded && source === "converted" && !viewing && (
            <p role="note" className="absolute bottom-3 left-1/2 z-10 max-w-[90%] -translate-x-1/2 rounded-full border border-info/40 bg-info/10 px-4 py-1.5 text-center text-xs text-foreground shadow-sm">{tx("Hemos preparado esta página en bloques con todo su contenido. Tu web sigue mostrando la versión actual hasta que publiques.")}</p>
          )}
        </main>

        {/* ── Inspector ── */}
        {waOpen && (
          <aside className="absolute inset-y-0 right-0 z-30 flex w-[min(92vw,340px)] shrink-0 flex-col border-l border-border bg-background shadow-md duration-200 animate-in fade-in slide-in-from-right-3 motion-reduce:animate-none lg:static lg:w-[300px] lg:shadow-none 2xl:w-[340px]" aria-label={tx("Botón flotante de WhatsApp")}>
            <div className="flex shrink-0 items-start gap-2 border-b border-border px-4 py-2">
              <div className="min-w-0 flex-1">
                <h2 className="text-sm font-semibold">{tx("Botón flotante de WhatsApp")}</h2>
                <p className="text-xs text-muted-foreground">{tx("Uno para toda la web. El visitante decide si envía el mensaje.")}</p>
              </div>
              <Button type="button" variant="ghost" size="icon" className="h-9 w-9 shrink-0" onClick={() => setWaOpen(false)} aria-label={tx("Cerrar el panel de WhatsApp")}>
                <X className="h-4 w-4" />
              </Button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto px-4 pt-3">
              <WhatsAppButtonEditor pages={waPages} onDraft={setWaDraft} pro={pro} />
            </div>
          </aside>
        )}
        {rightOpen && !waOpen && (
          <aside className="absolute inset-y-0 right-0 z-30 flex w-[min(92vw,340px)] shrink-0 flex-col border-l border-border bg-background shadow-md duration-200 animate-in fade-in slide-in-from-right-3 motion-reduce:animate-none lg:static lg:w-[272px] lg:shadow-none xl:w-[296px] 2xl:w-[320px]" aria-label={tx("Inspector")} data-studio-inspector={selected ? "" : undefined}>
            <div className="flex min-h-12 shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-b border-border px-4 py-2">
              {selected && ModuleIcon ? (
                <>
                  <ModuleIcon className="h-4 w-4 shrink-0" style={{ color: ACCENT }} />
                  <nav className="flex min-w-0 flex-1 items-center gap-1 text-sm" aria-label={tx("Dónde estás")}>
                    <button type="button" className="min-w-0 max-w-[45%] overflow-hidden text-ellipsis whitespace-nowrap text-muted-foreground hover:text-foreground hover:underline" title={pageTitle} onClick={() => setSelectedId(null)}>
                      {pageTitle}
                    </button>
                    <span className="text-muted-foreground">›</span>
                    <span className="min-w-0 overflow-hidden text-ellipsis whitespace-nowrap font-medium">{tx(blockLabel(selected.type))}</span>
                  </nav>
                  <span className="ml-auto flex shrink-0 items-center">
                    {([-1, 1] as const).map((dir) => {
                      const can = moveStep(blocks, selected.id, dir).ok;
                      const Icon = dir < 0 ? ArrowUp : ArrowDown;
                      return (
                        <button
                          key={dir}
                          type="button"
                          onClick={() => moveSelected(dir)}
                          disabled={!!viewing || !can}
                          className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40"
                          title={dir < 0 ? tx("Mover arriba") : tx("Mover abajo")}
                          aria-label={dir < 0 ? tx("Mover arriba") : tx("Mover abajo")}
                        >
                          <Icon className="h-4 w-4" aria-hidden />
                        </button>
                      );
                    })}
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <button
                          type="button"
                          disabled={!!viewing}
                          className="rounded p-1 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40"
                          aria-label={tx("Mover a…")}
                        >
                          {tx("Mover a…")}
                        </button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" className="max-h-72 overflow-y-auto">
                        {moveTargets(blocks, selected.id).map((t, i) => (
                          <DropdownMenuItem
                            key={i}
                            onSelect={() => {
                              moveTo(selected.id, t.place);
                              setLiveMsg((m) => ({ text: tx("«{type}» movido: {where}.", { type: tx(blockLabel(selected.type)), where: tx(t.label, t.params && Object.fromEntries(Object.entries(t.params).map(([k, v]) => [k, k === "type" ? tx(String(v)) : v]))) }), n: m.n + 1 }));
                            }}
                          >
                            {tx(t.label, t.params && Object.fromEntries(Object.entries(t.params).map(([k, v]) => [k, k === "type" ? tx(String(v)) : v])))}
                          </DropdownMenuItem>
                        ))}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </span>
                  <button
                    type="button"
                    onClick={() => setSaveName(tx(blockLabel(selected.type)))}
                    disabled={!!viewing}
                    className="shrink-0 rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-40"
                    title={tx("Guardar en Mis diseños para reutilizarlo en otras páginas")}
                    aria-label={tx("Guardar en Mis diseños")}
                  >
                    <BookmarkPlus className="h-4 w-4" />
                  </button>
                  {selected.type !== "global_ref" && (
                    <button
                      type="button"
                      onClick={() => setConvertOpen(true)}
                      disabled={!!viewing || found?.parent !== null}
                      className="shrink-0 rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-40"
                      title={found?.parent !== null ? tx("Solo se pueden convertir en global los bloques de primer nivel: selecciona la sección entera") : tx("Convertir en bloque global vinculado: se edita una vez y cambia en todas las páginas que lo usen")}
                      aria-label={tx("Convertir en bloque global")}
                    >
                      <Link2 className="h-4 w-4" />
                    </button>
                  )}
                  {canCompose(selected) && (
                    <button
                      type="button"
                      onClick={() => {
                        // Comprobación previa: límite de bloques y pérdidas, antes de tocar nada (BE-26/BE-32)
                        const check = planConversion(blocks, selected.id);
                        if (!check) return;
                        if (!check.ok) {
                          const r = check.reason;
                          toast.error(
                            r.code === "depth" ? tx("No se ha convertido: la composición necesita secciones dentro de secciones y este módulo ya está dentro de una columna o ventana; la página no se podría guardar. Sácalo primero a primer nivel.")
                            : r.code === "empty" ? tx("No se ha convertido: el módulo no tiene elementos.")
                            : r.code === "limit" ? tx("No se ha convertido: la composición necesita {after} bloques y la página pasaría de {current} a {total}, por encima del límite de {limit}. No se ha cambiado nada.", { after: r.after ?? 0, current: r.current ?? 0, total: r.total ?? 0, limit: r.limit ?? 0 })
                            : tx("No se ha convertido: este tipo de bloque no se puede convertir en composición."),
                          );
                          return;
                        }
                        const sig = JSON.stringify(check.losses);
                        const convertId = selected.id;
                        // Al confirmar se recalcula sobre el documento ACTUAL (otra edición o una recarga por conflicto pueden haberlo cambiado)
                        const apply = () => {
                          const now = planConversion(blocksRef.current, convertId);
                          if (!now || !now.ok || JSON.stringify(now.losses) !== sig) { toast.error(tx("La página ha cambiado desde que se avisó de las pérdidas: revisa el aviso y vuelve a convertir. No se ha cambiado nada.")); return; }
                          const r = replaceWithComposition(blocksRef.current, convertId);
                          if (!r) return;
                          doc.change(r.blocks);
                          select(r.created[0] ?? null);
                          toast.success(tx("Convertido en una composición ({n} bloques). Puedes deshacerlo.", { n: check.blocks.length }) + (check.notes.some((x) => x.code === "rows") ? " " + tx("Se ha repartido en varias filas (una sección por fila).") : ""), { action: { label: tx("Deshacer"), onClick: () => doc.undo() } });
                        };
                        if (!check.losses.length) return apply();
                        // El campo se nombra como en el inspector del módulo, no con su clave interna
                        const defs = (moduleDef(selected.type)?.fields ?? []).flatMap((f) => (f.kind === "list" ? [f, ...f.fields] : [f]));
                        const fieldName = (key: string) => { const f = defs.find((x) => x.key === key); return f ? tx(f.label) : key; };
                        const lines = check.losses.map((l) =>
                          l.code === "hiddenParts" ? tx("Las partes que has quitado no se vuelven a publicar: su texto guardado no pasa a la composición.")
                          : l.code === "overlayUnseen" ? tx("Tarjeta {n}: la etiqueta, los datos y el precio no se ven con «Texto sobre la foto» y no se incluyen.", { n: l.n ?? 0 })
                          : l.code === "headerLook" ? tx("El título y la introducción quedan fuera del fondo y la caja del módulo.")
                          : l.code === "innerMeasure" ? tx("La medida interior «{field}» del módulo no se conserva.", { field: l.field ?? "" })
                          : l.code === "deviceCols" ? tx("Las columnas en tableta o móvil se aplican fila a fila: pueden quedar huecos.")
                          : l.code === "flipUnseen" ? tx("Tarjeta {n}: la etiqueta, los datos y el precio no se ven con «Anverso y reverso» y no se incluyen.", { n: l.n ?? 0 })
                          : l.code === "blockField" ? tx("El ajuste «{field}» del módulo no tiene equivalente.", { field: fieldName(l.field ?? "") })
                          : l.code === "itemField" ? tx("Elemento {n}: el campo «{field}» no tiene un bloque equivalente.", { n: l.n ?? 0, field: fieldName(l.field ?? "") })
                          : l.code === "tabBadge" ? tx("Pestaña {n}: la etiqueta pasa como texto destacado, sin su recuadro redondeado.", { n: l.n ?? 0 })
                          : l.code === "badgeState" ? tx("Tarjeta {n}: la insignia de estado no tiene un bloque equivalente.", { n: l.n ?? 0 })
                          : l.code === "rowsLook" ? tx("El fondo y el aspecto del módulo se aplican a la primera fila; el resto de filas llevan solo el espaciado lateral y el ancho.")
                          : l.code === "overlayIcon" ? tx("Tarjeta {n}: el icono pasa a la columna de la tarjeta, sin su posición sobre la foto; si es un archivo de imagen, revisa su tamaño.", { n: l.n ?? 0 })
                          : l.code === "componentInst" ? tx("Los valores, filas y variante de la instancia del componente no se trasladan a los bloques libres.")
                          : l.code === "parts" ? tx("Ajustes de las partes interiores del bloque (tipografía y estilo por parte): no se trasladan a los bloques nuevos.")
                          : tx("El bloque es la definición de un componente: conviértelo antes en bloques libres si no necesitas el componente."));
                        toast.warning(tx("Convertir hará que se pierda esto:") + " " + lines.join(" · "), { id: "convert-composition", duration: 20000, action: { label: tx("Convertir igualmente"), onClick: apply } });
                      }}
                      disabled={!!viewing}
                      className="shrink-0 rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-40"
                      title={tx("Convertir en composición personalizable: sustituye la estructura de serie por secciones, textos, imágenes y botones libres")}
                      aria-label={tx("Convertir en composición")}
                    >
                      <LayoutTemplate className="h-4 w-4" />
                    </button>
                  )}
                  {selected.type !== "global_ref" && (
                    <button
                      type="button"
                      onClick={() => setComponentOpen(true)}
                      disabled={!!viewing || found?.parent !== null}
                      className="shrink-0 rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-40"
                      title={found?.parent !== null ? tx("Solo se pueden convertir en componente los bloques de primer nivel: selecciona la sección entera") : tx("Crear componente: un bloque global con propiedades editables y variantes")}
                      aria-label={tx("Crear componente")}
                    >
                      <Puzzle className="h-4 w-4" />
                    </button>
                  )}
                  <span className="shrink-0 text-xs text-muted-foreground">{tx("{v} de {parentSectionN}", { v: found ? found.index + 1 : 0, parentSectionN: parentSection?.block.type === "section" || parentSection?.block.type === "modal" ? (parentSection.block.data.columns[found!.col]?.blocks.length ?? 0) : blocks.length })}</span>
                </>
              ) : (
                <span className="text-sm font-semibold">{tx("Ajustes de la página")}</span>
              )}
            </div>
            <div data-studio-inspector-scroll className="min-h-0 min-w-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain p-4 [overflow-wrap:anywhere] [&_fieldset]:min-w-0 [&_:is(img,video,iframe,select,textarea)]:max-w-full [&_[data-slot=select-trigger]]:max-w-full [&_[data-slot=select-value]]:min-w-0">
              {chromeSel && !selected && !viewing ? (
                <StudioDeviceContext.Provider value={device}>
                <ChromePartPanel
                  partKey={chromeSel}
                  inDraft={chromeInDraft}
                  parts={chromeDraft}
                  dirty={chromeDirty}
                  saving={chromeSave.isPending}
                  onChange={setChromeDraft}
                  onDiscard={() => setChromeDraft(chromeSaved)}
                  onClose={() => setChromeSel(null)}
                  onSave={async () => {
                    try {
                      const r = await chromeSave.mutateAsync({ values: { site_chrome_parts: serializeChromeParts(chromeDraft) }, expectedDraft: chromeBase });
                      await utils.studioChromeDraft.invalidate();
                      await utils.integrations.themeGet.invalidate();
                      await utils.public.getTheme.invalidate();
                      toast.success(r.draft ? tx("Guardado en el borrador: la web no cambia hasta que lo publiques.") : tx("Ajustes de la cabecera y el pie guardados: ya se ven en toda tu web."));
                    } catch (e) {
                      toast.error((e as Error).message || tx("No se ha podido guardar"));
                      if (isStaleDraft(e)) {
                        await Promise.all([utils.studioChromeDraft.invalidate(), utils.integrations.themeGet.invalidate()]);
                        onChromeDraftChanged();
                      }
                    }
                  }}
                />
                </StudioDeviceContext.Provider>
              ) : viewing ? (
                <p className="text-sm text-muted-foreground">{tx("Mientras ves una versión anterior no se puede editar.")}</p>
              ) : selected ? (
                <>
                {lang && selected.type === "form" && tr?.sharedFormIds.includes(selected.id) && (
                  <p role="note" className="mb-3 rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-xs text-foreground">{tx("Los campos, sus reglas y el destino de este formulario son comunes a todos los idiomas: se cambian en la versión principal. Aquí solo cambian los textos.")}</p>
                )}
                {selected.type === "products" && content.multilingual && (
                  <p role="note" className="mb-3 rounded-lg border border-border bg-muted px-3 py-2 text-xs text-foreground">{tx("Precio, inventario y reserva pertenecen al producto y son los mismos en todos los idiomas.")}</p>
                )}
                {(selected.type === "products" || selected.type === "upcoming_dates") && (
                  <div role="note" data-testid="origen-catalogo" className="mb-3 rounded-lg border border-border bg-muted px-3 py-2 text-xs text-foreground">
                    <p>{tx("Este contenido procede del catálogo de productos: las tarjetas (foto, texto, precio) y las fechas se editan allí. Aquí solo cambias el título, la introducción y qué productos se muestran.")}</p>
                    <p className="mt-2 flex flex-wrap gap-2">
                      <a href="/admin/productos" target="_blank" rel="noopener noreferrer" className="inline-flex min-h-9 items-center gap-1 rounded-md border border-border bg-background px-2.5 font-medium underline-offset-2 hover:underline">{tx("Editar productos")}<ExternalLink className="h-3 w-3" aria-hidden /></a>
                      <a href="/admin/productos?vista=convocatorias" target="_blank" rel="noopener noreferrer" className="inline-flex min-h-9 items-center gap-1 rounded-md border border-border bg-background px-2.5 font-medium underline-offset-2 hover:underline">{tx("Gestionar convocatorias")}<ExternalLink className="h-3 w-3" aria-hidden /></a>
                    </p>
                  </div>
                )}
                <ItemFocusContext.Provider value={{ focus: itemFocus, setFocus: setItemFocus }}>
                <StudioDeviceContext.Provider value={device}>
                <SelectionPath
                  block={selected}
                  partKey={selectedPart?.blockId === selected.id ? selectedPart.key : null}
                  onHome={() => select(null)}
                  onBlock={() => setSelectedPart(null)}
                  onItem={(index) => setItemFocus({ blockId: selected.id, index })}
                />
                {selectedPart?.blockId === selected.id ? (
                <div className="mt-4">
                <PartInspector
                  key={`${selected.id}:${selectedPart.key}`}
                  block={selected}
                  partKey={selectedPart.key}
                  targets={targets}
                  update={(fn, k) => slugNow.current === slug && doc.updateBlock(selected.id, fn, k)}
                  onBlock={() => setSelectedPart(null)}
                />
                </div>
                ) : (
                <div className="mt-4 space-y-4">
                {selected.type === "global_ref" ? (
                  <GlobalRefInspector
                    block={selected}
                    catalog={globals}
                    update={(fn, k) => slugNow.current === slug && doc.updateBlock(selected.id, fn, k)}
                    onUnlinked={(copy) => { doc.change(replaceRefWithCopy(blocks, selected.id, copy)); select(copy[0]?.id ?? null); }}
                  />
                ) : (<>
                <HiddenParts block={selected} update={(fn, k) => slugNow.current === slug && doc.updateBlock(selected.id, fn, k)} />
                {(inspTab === "design" || group.length > 1) && !selectedPart && (
                  <CompositionPanel blocks={blocks} selectedId={selected.id} group={group} keepRatio={keepRatio} onKeepRatio={setKeepRatio} onGroup={setGroup} onChange={(next, key) => slugNow.current === slug && doc.change(next, key)} onDuplicate={(ids) => batch("duplicate", ids)} onLock={lockBlocks} />
                )}
                <BlockInspector
                  key={selected.id}
                  block={selected}
                  pageBlocks={blocks}
                  update={(fn, k) => slugNow.current === slug && doc.updateBlock(selected.id, fn, k)}
                  targets={targets}
                  pro={pro}
                  tab={inspTab}
                  onTab={setInspTab}
                  effects={
                    <>
                    <EffectsPanel
                      block={selected}
                      blocks={blocks}
                      live={fxLive}
                      onLive={setFxLive}
                      onPlay={(p) => setFxPlay({ ...p, nonce: Date.now() })}
                      onChange={(effects) => slugNow.current === slug && doc.updateBlock(selected.id, (b) => { const { effects: _old, ...rest } = b; return (effects.length ? { ...rest, effects } : rest) as PageBlock; })}
                    />
                    <InteractionsEditor block={selected} blocks={blocks} targets={targets} update={(fn, k) => slugNow.current === slug && doc.updateBlock(selected.id, fn, k)} />
                    </>
                  }
                  columnModules={modules.filter((m) => nestable(m.type) && (m.type !== "section" || (found?.depth ?? 0) < SECTION_MAX_DEPTH - 1))}
                  onAddToColumn={(col, type) => addToColumn(selected.id, col, type)}
                  onSelectBlock={select}
                  inside={parentSection && found ? { id: parentSection.block.id, col: found.col, modal: parentSection.block.type === "modal" } : null}
                />
                </>)}
                </div>
                )}
                </StudioDeviceContext.Provider>
                </ItemFocusContext.Provider>
                </>
              ) : page && !missingVersion ? (
                <div className="space-y-5">
                  <div className="space-y-3 rounded-xl border border-dashed border-border p-4">
                    <p className="text-sm font-medium">{tx("No hay nada seleccionado")}</p>
                    <ul className="space-y-1.5 text-xs leading-relaxed text-muted-foreground">
                      <li><span className="font-medium text-foreground">{tx("Clic")}</span>{" "}{tx("en un bloque para ver sus opciones aquí.")}</li>
                      <li><span className="font-medium text-foreground">{tx("Doble clic")}</span>{" "}{tx("en un texto para escribir sobre la página.")}</li>
                      <li><span className="font-medium text-foreground">{tx("Arrastra")}</span>{" "}{tx("módulos desde la biblioteca, o pulsa «+» bajo cualquier bloque.")}</li>
                    </ul>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        size="sm"
                        className="bg-primary text-primary-foreground hover:bg-primary/90"
                        onClick={() => setAddAt({ parent: null, col: 0, index: blocks.length })}
                      >{tx("Añadir un bloque")}</Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setLeftOpen(true);
                          setLeftTab("site");
                        }}
                      >{tx("Páginas y ajustes")}</Button>
                    </div>
                  </div>
                  <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">{langName ? tx("Ajustes de esta página en {language}", { language: langName }) : tx("Ajustes de esta página")}</p>
                  {missingTokens.length > 0 && (
                    <p role="note" className="rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-xs leading-relaxed text-foreground">{tx("Esta página usa datos de tu empresa que aún no has rellenado (")}{missingTokens.join(", ").toLowerCase()}{tx("). Si falta alguno, esa línea no se muestra en tu web hasta que lo completes en")}{" "}
                      <Link href="/admin/configuracion/sitio"className="font-medium underline underline-offset-2">{tx("Datos de la empresa")}</Link>
                      .
                    </p>
                  )}
                  {lang && version && slug ? (
                    <>
                      <TranslationSettings pageSlug={slug} locale={lang} value={version} isHome={!!tr?.isHome} pendingRef={settingsPending} />
                      <p role="note" className="rounded-lg border border-border bg-muted px-3 py-2 text-xs text-foreground">{tx("El menú, la portada, la visibilidad de la página y el estilo de la web son comunes a todos los idiomas: se cambian en la versión principal.")}</p>
                      {tr && !tr.languagePublic && <p role="note" className="rounded-lg border border-info/40 bg-info/10 px-3 py-2 text-xs text-foreground">{tx("{language} está en preparación: lo que publiques aquí no se verá hasta publicar el idioma en Web › Idiomas.", { language: langName })}</p>}
                      {tr && !tr.principalPublished && <p role="note" className="rounded-lg border border-info/40 bg-info/10 px-3 py-2 text-xs text-foreground">{tx("La página principal no está publicada: ninguna de sus versiones se ve en la web.")}</p>}
                    </>
                  ) : (
                    <>
                      {content.multilingual && <p role="note" className="rounded-lg border border-border bg-muted px-3 py-2 text-xs text-foreground">{tx("El menú, la portada y la visibilidad de la página afectan a todos los idiomas.")}</p>}
                      <PageSettings page={page} pages={pages} pendingRef={settingsPending} beforeSave={doc.save} onSaved={(s) => (s !== slug ? navigate(`/admin/studio/${s}`) : void utils.cms.sitePages.invalidate())} />
                    </>
                  )}
                </div>
              ) : null}
            </div>
          </aside>
        )}
      </div>

      {slug && (
        <VersionsPanel
          slug={slug}
          locale={lang ?? undefined}
          open={versionsOpen}
          onOpenChange={setVersionsOpen}
          viewingId={viewing?.id ?? null}
          onView={(id, label) => {
            setViewing({ id, label });
            setSelectedId(null);
            setVersionsOpen(false);
          }}
          onRestore={(id) => (perms.canPublish ? setConfirmRestore(id) : void toast.error(denied("publish")))}
          restoring={restore.isPending}
          onRestorePoint={(id) => {
            if (!slug || viewing || !doc.loaded) return;
            // Primero se guarda lo que hay en pantalla y el servidor lo conserva como punto propio; solo entonces se sustituye
            void (async () => {
              if (!(await doc.save())) return toast.error(tx("Guarda el borrador antes de recuperar otro."));
              const p = await recoverPoint.mutateAsync({ slug, id });
              if (countBlocks(p.blocks as PageBlock[]) > PAGE_LIMITS.blocks) return toast.error(tx("Ese borrador tiene demasiados bloques para esta página."));
              doc.change(p.blocks as PageBlock[]);
              setVersionsOpen(false);
              toast(tx("Borrador recuperado. Con Ctrl+Z vuelves a lo que tenías."));
            })().catch((e: Error) => toast.error(e.message));
          }}
        />
      )}

      <AlertDialog open={!!templateKey} onOpenChange={(o) => !o && setTemplateKey(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{tx("Usar la plantilla «{label}»", { label: tx(PAGE_TEMPLATES.find((t) => t.key === templateKey)?.label ?? "") })}</AlertDialogTitle>
            <AlertDialogDescription>
              {blocks.length
                ? tx("Puedes sustituir lo que tiene esta página o añadir la plantilla al final. Se guarda como borrador: tu web no cambia hasta que publiques, y puedes deshacerlo.")
                : tx("Se añade a la página como borrador: tu web no cambia hasta que publiques.")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {templateKey && (
            <div className="overflow-hidden rounded-lg border border-border">
              <RealPreview blocks={templateBlocks(templateKey, page?.title ?? "")} width={462} maxHeight={300} />
            </div>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel>{tx("Cancelar")}</AlertDialogCancel>
            {blocks.length > 0 && (
              <Button variant="outline" onClick={() => applyTemplate("append")}>{tx("Añadir al final")}</Button>
            )}
            <AlertDialogAction onClick={() => applyTemplate("replace")}>{blocks.length ? tx("Sustituir la página") : tx("Usar la plantilla")}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={confirmPublish} onOpenChange={setConfirmPublish}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{tx("¿Publicar «{title}»?", { title: langName ? `${pageTitle} · ${langName}` : pageTitle })}</AlertDialogTitle>
            <AlertDialogDescription>
              {tx("Los cambios se verán en tu web en cuanto publiques. Guardamos esta publicación en el historial para que puedas volver a cualquier versión anterior.")}
              {content.multilingual ? ` ${tx("Solo se publica la versión en {language}; las demás no cambian.", { language: langName })}` : ""}
              {waPending ? ` ${tx("También se publica el botón de WhatsApp, en todo el sitio.")}` : ""}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {confirmPublish && page && (
            <section aria-label={tx("Dónde aparecerá")} className="space-y-1 rounded-lg border border-border bg-muted/40 px-3 py-2 text-sm">
              <p className="font-medium">{tx("Dónde aparecerá")}</p>
              <ul className="list-disc space-y-0.5 pl-5 text-muted-foreground">
                <li>{tx("Dirección: {path}", { path: pagePath })}</li>
                <li>{page.isHome ? tx("Es la portada de tu web.") : tx("Menú de la cabecera: {estado}", { estado: page.inHeader ? tx("sí") : tx("no") })}</li>
                <li>{tx("Pie de página: {estado}", { estado: page.inFooter ? tx("sí") : tx("no") })}</li>
                <li>{waPending ? tx("También cambia el botón de WhatsApp de todo el sitio.") : tx("No cambia el menú ni el resto de la web.")}</li>
              </ul>
            </section>
          )}
          {confirmPublish && publishIssues.length > 0 && (
            <section className="space-y-1.5" aria-label={tx("Cosas que conviene revisar")}>
              <p className="text-sm font-medium">{publishIssues.some((i) => i.blocking) ? tx("Hay errores que impiden publicar. Corrígelos y vuelve a intentarlo.") : tx("Conviene revisar ({n}). Puedes publicar igualmente.", { n: publishIssues.length })}</p>
              <ul className="max-h-56 space-y-1 overflow-y-auto">
                {publishIssues.map((i, n) => (
                  <li key={n}>
                    <button type="button" className="w-full rounded-lg border border-border px-2.5 py-1.5 text-left text-sm hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" onClick={() => { setConfirmPublish(false); openInspector(i.blockId, "content"); }}>
                      <span className="block text-xs font-semibold text-muted-foreground">{tx(i.block)}</span>
                      {tx(i.message, i.params)}
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel>{tx("Seguir editando")}</AlertDialogCancel>
            <AlertDialogAction
              disabled={queued !== null || publish.isPending || publishWhatsapp.isPending || publishIssues.some((i) => i.blocking)}
              className="text-primary-foreground"
              style={{ background: ACCENT }}
              onClick={(e) => {
                e.preventDefault();
                void doPublish();
              }}
            >
              {publish.isPending ? tx("Publicando…") : tx("Publicar ahora")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={confirmRestore !== null} onOpenChange={(v) => !v && setConfirmRestore(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{tx("¿Recuperar esta versión?")}</AlertDialogTitle>
            <AlertDialogDescription>{tx("Sustituye a lo que tienes ahora en el editor y se guarda como borrador. Tu web no cambia hasta que publiques. Si te arrepientes, pulsa «Deshacer».")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{tx("Cancelar")}</AlertDialogCancel>
            <AlertDialogAction
              disabled={queued !== null || restore.isPending}
              onClick={(e) => {
                e.preventDefault();
                if (confirmRestore !== null) void doRestore(confirmRestore);
              }}
            >{tx("Recuperar como borrador")}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={doc.conflict} onOpenChange={() => undefined}>
        <AlertDialogContent role="alertdialog" data-testid="studio-conflicto">
          <AlertDialogHeader>
            <AlertDialogTitle>{tx("Esta página ha cambiado en otro sitio")}</AlertDialogTitle>
            <AlertDialogDescription>
              {tx("Otra pestaña, otro navegador u otra persona ha guardado esta página mientras tú la editabas. Para que no se pierda nada, no hemos guardado tus cambios y conservamos una copia de ellos en este navegador.")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="space-y-1 rounded-lg border border-border bg-muted/40 p-3 text-sm">
            <p>{tx("Tu versión: {n} bloques", { n: blocks.length })}</p>
            <p>
              {serverNow.data
                ? tx("Versión guardada por la otra sesión: {n} bloques{time}", { n: (serverNow.data.blocks as unknown[]).length, time: serverNow.data.draftSavedAt ? tx(" (a las {t})", { t: format.time(new Date(serverNow.data.draftSavedAt)) }) : "" })
                : tx("Consultando la otra versión…")}
            </p>
          </div>
          <AlertDialogFooter className="gap-2 sm:flex-col sm:items-stretch">
            <Button type="button" variant="outline" onClick={() => void doc.loadTheirs().then(() => toast.success(tx("Ya ves la última versión. Tu trabajo está guardado como copia: puedes recuperarlo desde el aviso de arriba.")))}>
              {tx("Cargar la última versión (guardar mi trabajo como copia)")}
            </Button>
            <Button type="button" variant="destructive" onClick={() => void doc.keepMine().then((ok) => ok && toast.success(tx("Se ha guardado tu versión sobre la otra.")))}>
              {tx("Conservar mi versión (sustituye a la otra)")}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {doc.backup && !doc.conflict && (
        <div role="status" className="fixed bottom-4 left-1/2 z-50 flex max-w-[92vw] -translate-x-1/2 flex-wrap items-center justify-center gap-2 rounded-xl border border-info/40 bg-background px-4 py-2 text-sm shadow-lg" data-testid="studio-copia-local">
          <span>{tx("Tienes una copia de tu trabajo anterior guardada en este navegador.")}</span>
          <Button type="button" size="sm" variant="outline" onClick={doc.restoreBackup}>{tx("Recuperar mi copia")}</Button>
          <Button type="button" size="sm" variant="ghost" onClick={doc.discardBackup}>{tx("Descartar copia")}</Button>
        </div>
      )}

      <AlertDialog open={confirmDiscard} onOpenChange={setConfirmDiscard}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{tx("¿Descartar los cambios sin publicar?")}</AlertDialogTitle>
            <AlertDialogDescription>{tx("Se borra el borrador y vuelves a ver lo que está publicado en tu web. Las versiones del historial no se tocan.")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{tx("Cancelar")}</AlertDialogCancel>
            <AlertDialogAction className="bg-destructive text-white hover:bg-destructive/90" onClick={() => void doDiscard()}>{tx("Descartar cambios")}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={switchTo !== null} onOpenChange={(v) => !v && setSwitchTo(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{tx("Tienes cambios sin guardar en {language}", { language: langName })}</AlertDialogTitle>
            <AlertDialogDescription>{tx("Decide qué hacer con ellos antes de cambiar de idioma. Se guardan o se descartan solo en la versión en {language}.", { language: langName })}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{tx("Seguir editando")}</AlertDialogCancel>
            <Button variant="outline" onClick={discardAndSwitch}>{tx("Descartar y cambiar")}</Button>
            <Button onClick={() => void saveAndSwitch()}>{tx("Guardar y cambiar")}</Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <Sheet open={globalOpen} onOpenChange={setGlobalOpen}>
        <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-3xl">
          <SheetHeader>
            <SheetTitle>{tx("Estilo global de tu web")}</SheetTitle>
            <SheetDescription>{tx("Colores, tipografía, bordes y logotipo de toda tu web. Cada bloque puede tener además su propio fondo en «Diseño».")}</SheetDescription>
          </SheetHeader>
          <p role="note" className="mx-4 rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-sm text-foreground">{tx("Atención: este estilo es común a todas las páginas. Al pulsar «Guardar» se aplica al momento en toda tu web publicada y en la pantalla de acceso de tu equipo; no espera a «Publicar».")}</p>
          <StyleImpactPanel />
          <div className="px-4 pb-6">
            <BrandIdentityEditor
              variant="full"
              onSaved={() => {
                setCanvasReady(false);
                setCanvasKey((k) => k + 1);
                toast.success(tx("Estilo global guardado: ya se ve en toda tu web."));
              }}
            />
          </div>
        </SheetContent>
      </Sheet>

      <Sheet open={chromeOpen} onOpenChange={(o) => { setChromeOpen(o); if (!o) setChromeFocusItem(null); }}>
        <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-xl">
          <SheetHeader>
            <SheetTitle>{tx("Cabecera y pie de tu web")}</SheetTitle>
            <SheetDescription>{tx("El botón destacado, los menús y el pie que se ven en todas las páginas.")}</SheetDescription>
          </SheetHeader>
          <p role="note" className="mx-4 shrink-0 break-words rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-sm text-foreground">{chromeInDraft ? tx("Estás preparando un borrador: «Guardar» y los menús no cambian tu web hasta pulsar «Publicar cabecera y pie». Las traducciones del pie, el estilo global y el botón de WhatsApp no forman parte de este borrador.") : tx("Atención: la cabecera y el pie son comunes a todas las páginas. Los cambios se aplican al momento en tu web publicada; no esperan a «Publicar».")}</p>
          <div className="shrink-0 px-4"><ChromeDraftBar offerStart onChanged={onChromeDraftChanged} /></div>
          <div className="px-4">
            <SiteChromeEditor
              key={chromeEpoch}
              focusMenuItem={chromeFocusItem}
              targets={targets}
              onOpenGlobalStyle={() => setGlobalOpen(true)}
              onChanged={() => {
                setCanvasReady(false);
                setCanvasKey((k) => k + 1);
              }}
            />
            <div className="border-t border-border py-4">
              <p className="mb-2 text-sm font-semibold">{tx("Botón de WhatsApp")}</p>
              <p className="mb-2 text-xs text-muted-foreground">{tx("Destino, modelo, color, posición y en qué páginas se ve.")}</p>
              <Button type="button" variant="outline" size="sm" onClick={openWhatsapp}>{tx("Configurar el botón de WhatsApp")}</Button>
            </div>
          </div>
        </SheetContent>
      </Sheet>

      <CatalogManager open={catalogOpen} onOpenChange={setCatalogOpen} />
      <ImportHtmlDialog
        open={importOpen}
        mode="section"
        positions={[
          ...(found && found.parent === null ? [{ value: `after:${found.index}`, label: tx("Después del bloque seleccionado") }] : []),
          { value: "end", label: tx("Al final de la página") },
          { value: "start", label: tx("Al principio de la página") },
        ]}
        onClose={() => setImportOpen(false)}
        onConfirm={async ({ blocks: added, position }) => {
          // Primero se guarda en el servidor: si falla, ni el borrador ni el editor cambian y se puede reintentar sin duplicar
          // Con el token vigente del editor y adoptando el nuevo: si no, el siguiente autoguardado se tomaría por un cambio ajeno
          await doc.exclusive(async () => {
            const current = doc.snapshot().blocks;
            const at = position === "start" ? 0 : position.startsWith("after:") ? Math.min(current.length, Number(position.slice(6)) + 1) : current.length;
            const merged = [...current.slice(0, at), ...added, ...current.slice(at)];
            const saved = (await limitRequest(importDraft.mutateAsync({ slug: slug ?? "", blocks: merged, baseToken: doc.snapshot().token }))) as { token?: string };
            doc.change(merged);
            doc.markSaved(true, saved.token);
          });
          setImportOpen(false);
          setSelectedId(added[0]?.id ?? null);
          toast.success(tx("Sección importada. Revisa lo señalado y edítala con el inspector."));
        }}
      />

      <QuickInsert
        open={!!addAt}
        where={addAt ? destinationText(destinationOf(blocks, addAt)) : ""}
        modules={addAt?.parent ? modules.filter((m) => !NOT_NESTABLE.includes(m.type) && (m.type !== "section" || (findBlock(blocks, addAt.parent!)?.depth ?? 0) < SECTION_MAX_DEPTH - 1)) : modules}
        saved={savedBlocks}
        onClose={() => setAddAt(null)}
        onPick={(payload) => {
          const at = addAt;
          setAddAt(null);
          if (at) insert(payload, at);
        }}
      />

      <ConvertToGlobalDialog
        open={convertOpen && !!selected && found?.parent === null}
        blocks={convertChosen}
        defaultName={selected ? tx(blockLabel(selected.type)) : ""}
        onClose={() => setConvertOpen(false)}
        onConverted={(key) => {
          setConvertOpen(false);
          const ref = createBlock("global_ref", { globalKey: key });
          doc.change(replaceWithRef(blocks, convertChosen.map((b) => b.id), key, ref.id));
          select(ref.id);
        }}
      />

      <CreateComponentDialog
        open={componentOpen && !!selected && found?.parent === null}
        blocks={convertChosen}
        defaultName={selected ? tx(blockLabel(selected.type)) : ""}
        onClose={() => setComponentOpen(false)}
        onCreated={(key) => {
          setComponentOpen(false);
          const ref = createBlock("global_ref", { globalKey: key });
          doc.change(replaceWithRef(blocks, convertChosen.map((b) => b.id), key, ref.id));
          select(ref.id);
        }}
      />

      <Dialog open={saveName !== null} onOpenChange={(o) => !o && setSaveName(null)}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>{tx("Guardar en Mis diseños")}</DialogTitle>
            <DialogDescription>{tx("Lo encontrarás en la biblioteca para añadir una copia, con su diseño, en cualquier página.")}</DialogDescription>
          </DialogHeader>
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (!selected || !saveName?.trim() || !saveChosen.length) return;
              saveBlock.mutate({ name: saveName.trim(), blocks: saveChosen });
            }}
          >
            <Input value={saveName ?? ""} maxLength={60} onChange={(e) => setSaveName(e.target.value)} aria-label={tx("Nombre del bloque")} autoFocus />
            {found?.parent === null && blocks.length > 1 && (
              <fieldset className="space-y-1">
                <legend className="text-sm font-medium">{tx("Bloques que incluye este diseño")}</legend>
                <div className="max-h-48 space-y-0.5 overflow-y-auto rounded-lg border border-border p-1.5">
                  {blocks.map((b) => (
                    <label key={b.id} className="flex cursor-pointer items-center gap-2 rounded px-1.5 py-1 text-sm hover:bg-muted">
                      <input type="checkbox" checked={saveIds.includes(b.id)} onChange={(e) => setSaveIds((ids) => (e.target.checked ? [...ids, b.id] : ids.filter((id) => id !== b.id)))} />
                      <span className="min-w-0 overflow-hidden text-ellipsis whitespace-nowrap">{nameOf(b)}</span>
                    </label>
                  ))}
                </div>
              </fieldset>
            )}
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" onClick={() => setSaveName(null)}>{tx("Cancelar")}</Button>
              <Button type="submit" disabled={!saveName?.trim() || !saveChosen.length || saveBlock.isPending}>
                {saveBlock.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{" "}{tx("Guardar")}</Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <MediaLibraryDialog
        open={!!pickImage}
        current={pickImage ? (readBlockText(findBlock(blocks, pickImage.id)?.block.data, pickImage.key) ?? "") : ""}
        onClose={() => setPickImage(null)}
        onConfirm={(url) => {
          if (pickImage) setText(pickImage.id, pickImage.key, siteRelativeFileUrl(url));
          setPickImage(null);
        }}
      />

      <div role="status" aria-live="polite" aria-atomic="true" className="sr-only">
        {liveMsg.text}
        {liveMsg.n % 2 ? " " : ""}
      </div>

      <Dialog open={shortcuts} onOpenChange={setShortcuts}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>{tx("Atajos de teclado")}</DialogTitle>
            <DialogDescription>{tx("Funcionan cuando no estás escribiendo en un campo.")}</DialogDescription>
          </DialogHeader>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
            {[
              ["Ctrl + Z", "Deshacer"],
              ["Ctrl + Mayús + Z", "Rehacer"],
              ["Ctrl + S", "Guardar el borrador"],
              ["Ctrl + D", "Duplicar el bloque"],
              ["Ctrl + C / Ctrl + V", "Copiar y pegar un bloque (también entre páginas)"],
              ["Supr", "Eliminar el bloque"],
              ["Ctrl + .", "Modo concentrado: ocultar o mostrar los paneles"],
              ["Esc", "Quitar la selección"],
              ["Flechas", "Recorrer los bloques de la página (→ entra en una sección, ← sale)"],
              ["Inicio / Fin", "Ir al primer o al último bloque de la lista"],
              ["Intro o Espacio", "Seleccionar el bloque con el foco"],
              ["Alt + ↑ / ↓", "Subir o bajar el bloque con el foco entre sus hermanos"],
            ].map(([k, v]) => (
              <div key={k} className="contents">
                <dt>
                  <kbd className="rounded border border-border bg-muted px-1.5 py-0.5 font-mono text-xs">{tx(k)}</kbd>
                </dt>
                <dd className="text-muted-foreground">{tx(v)}</dd>
              </div>
            ))}
          </dl>
        </DialogContent>
      </Dialog>
    </div>
    </StudioUndoContext.Provider>
  );
}
