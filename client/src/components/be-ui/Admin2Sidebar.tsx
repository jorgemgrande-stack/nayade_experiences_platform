import { Fragment, useEffect, useLayoutEffect, useRef, useState, type ComponentType, type RefObject } from "react";
import { Link } from "wouter";
import {
  ArrowDown, ArrowUp, ArrowUpRight, BookOpen, Blocks, Building2, ChevronDown, Eye, FolderKanban, Headset, Landmark, LayoutDashboard, LifeBuoy, ListChecks, Megaphone,
  GraduationCap, MessageCircle, PanelsTopLeft, Phone, ReceiptEuro, Settings, Settings2, ShoppingBag, Sparkles, Star, Users, UsersRound, FileText, X, Layers,
} from "lucide-react";
import { useI18n } from "@/i18n/I18nProvider";
import type { ResolvedItem } from "@shared/adminNav";
import type { FavoriteEntry } from "@shared/adminFavorites";
import type { RefEntry, RefEntryIcon, RefNav } from "@shared/adminNavGroups";

/**
 * Barra lateral de la referencia visual definitiva (Admin 2.0): marca, bloque de empresa, grupos con rótulo y zona inferior.
 * Solo presentación: recibe el menú YA resuelto y agrupado (shared/adminNavGroups.ts) y no decide permisos ni rutas.
 * El plegado (74 px) y el menú móvil (≤ 1000 px) los resuelve la hoja de Admin 2.0 con los atributos del contenedor; aquí las etiquetas
 * siguen en el árbol de accesibilidad (se ocultan visualmente, no con display:none).
 */

type IconCmp = ComponentType<{ className?: string; size?: number; strokeWidth?: number; "aria-hidden"?: boolean | "true" | "false" }>;
const REF_ICONS: Record<string, IconCmp> = {
  home: LayoutDashboard, pending: ListChecks, clients: Users, quotes: FileText, billing: ReceiptEuro, voice: Phone, whatsapp: MessageCircle,
  reception: Headset, web: PanelsTopLeft, knowledge: BookOpen, copilot: Sparkles, connect: Blocks, settings: Settings, help: LifeBuoy,
  catalog: ShoppingBag, sales: FolderKanban, marketing: Megaphone, management: Landmark, module: Layers, academy: GraduationCap, people: UsersRound,
};

export interface Admin2SidebarProps {
  nav: RefNav;
  /** Favoritos ya filtrados por el menú autorizado. */
  favorites?: { items: FavoriteEntry[]; onMove: (href: string, delta: -1 | 1) => void; onRemove: (href: string) => void };
  /** Iconos del menú de siempre, para las entradas que conservan el suyo. */
  navIcons: Record<string, IconCmp>;
  brand: { name: string; logoUrl: string | null; homeHref: string; homeLabel: string };
  /** Texto de la segunda línea del bloque de empresa (el rol de la persona; no hay cambio de empresa). */
  companyNote: string;
  isActive: (href: string) => boolean;
  isChildActive: (href: string) => boolean;
  badgeFor: (item: ResolvedItem) => { n: number; tone: "red" | "amber"; label: string } | null;
  isNewExtension: (item: ResolvedItem) => boolean;
  /** Suma de avisos reales disponibles para «Pendientes»; null = sin fuente. */
  pendingTotal: number | null;
  panelReadOnly: boolean;
  folded: boolean;
  mobileOpen: boolean;
  closeRef: RefObject<HTMLButtonElement | null>;
  onClose: () => void;
  onExpandFolded: () => void;
  /** Enlace de «Ampliar» (solo administración, empresas no corporativas). */
  upgrade: { href: string; external: boolean; label: string } | null;
  loading: boolean;
  error: { retry: () => void } | null;
  signature: boolean;
  /** Persona a la que pertenece el estado del menú (carpetas abiertas y desplazamiento) en esta pestaña. */
  persistKey?: string;
}

const labelOf = (e: RefEntry, t: (k: string) => string) => e.label ?? (e.labelKey ? t(`be.nav.${e.labelKey}`) : e.item?.label ?? "");

function readState(key: string): { open: string[]; top: number } {
  try {
    const v = JSON.parse(window.sessionStorage.getItem(key) ?? "{}") as { open?: unknown; top?: unknown };
    return { open: Array.isArray(v.open) ? v.open.filter((x): x is string => typeof x === "string") : [], top: Number(v.top) || 0 };
  } catch {
    return { open: [], top: 0 };
  }
}
function writeState(key: string, patch: { open?: string[]; top?: number }) {
  try {
    window.sessionStorage.setItem(key, JSON.stringify({ ...readState(key), ...patch }));
  } catch {
    /* sin almacenamiento */
  }
}

export function Admin2Sidebar(p: Admin2SidebarProps) {
  const { t } = useI18n();
  // Cada pantalla monta su propio marco: sin esto, al navegar se cerrarían las carpetas y el menú volvería arriba. Se guarda por
  // persona y pestaña (sessionStorage, por origen = por empresa); solo presentación, el menú sigue saliendo del servidor
  const storeKey = `be.nav.${p.persistKey ?? ""}`;
  const navRef = useRef<HTMLElement>(null);
  const [open, setOpen] = useState<string[]>(() => readState(storeKey).open);
  useEffect(() => { writeState(storeKey, { open }); }, [storeKey, open]);
  useLayoutEffect(() => {
    const nav = navRef.current;
    if (!nav || p.loading) return;
    nav.scrollTop = readState(storeKey).top;
    const save = () => writeState(storeKey, { top: nav.scrollTop });
    nav.addEventListener("scroll", save, { passive: true });
    return () => nav.removeEventListener("scroll", save);
  }, [storeKey, p.loading]);
  const toggle = (id: string) => setOpen((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));

  const itemActive = (item: ResolvedItem) => (item.href.includes("?") ? p.isChildActive(item.href) : p.isActive(item.href));
  const entryHasActive = (e: RefEntry): boolean => {
    if (e.item) {
      if (e.item.children) return p.isActive(e.item.href) || e.item.children.some((c) => p.isChildActive(c.href));
      return itemActive(e.item);
    }
    return (e.entries ?? []).some(entryHasActive);
  };
  const entryBadge = (e: RefEntry): number => {
    if (e.item) return p.badgeFor(e.item)?.n ?? 0;
    return (e.entries ?? []).reduce((s, c) => s + entryBadge(c), 0);
  };

  const iconOf = (e: RefEntry) => {
    const Cmp = REF_ICONS[e.icon as string] ?? p.navIcons[e.icon as string] ?? LayoutDashboard;
    return <Cmp className="be-nav-ico" size={18} strokeWidth={1.85} aria-hidden="true" />;
  };
  const countEl = (n: number, label: string) => (
    <em>
      <span aria-hidden="true">{n > 99 ? "99+" : n}</span>
      <span className="sr-only">{label}</span>
    </em>
  );

  // Estado secundario de una entrada. En los submenús se marca con un icono (con su texto accesible) y el texto visible aparece una sola
  // vez al principio de la carpeta, para no repetir la misma frase fila tras fila ni comprimir los nombres.
  const STATE = {
    pending: { Icon: Settings2, key: "panelStates.module.menuPending" },
    readOnly: { Icon: Eye, key: "shell.menu.readOnly" },
  } as const;
  type StateKind = keyof typeof STATE;
  const readOnlyShown = (ro?: boolean) => !!ro && !p.panelReadOnly;
  const statesIn = (e: RefEntry): StateKind[] => {
    const found = new Set<StateKind>();
    const walk = (x: RefEntry) => {
      if (x.item?.pendingSetup) found.add("pending");
      else if (x.item && !x.item.children && readOnlyShown(x.item.readOnly)) found.add("readOnly");
      if (x.item?.children?.some((c) => readOnlyShown(c.readOnly))) found.add("readOnly");
      x.entries?.forEach(walk);
    };
    walk(e);
    return (Object.keys(STATE) as StateKind[]).filter((k) => found.has(k));
  };
  const stateMark = (kind: StateKind) => {
    const { Icon, key } = STATE[kind];
    return (
      <i className="be-state" title={t(key)}>
        <Icon size={14} aria-hidden="true" />
        <span className="sr-only">{t(key)}</span>
      </i>
    );
  };
  const stateLine = (label: string, kind: StateKind) => {
    const { Icon, key } = STATE[kind];
    return (
      <span>
        <span className="be-nav-main">{label}</span>
        <small className="be-nav-sub"><Icon size={12} aria-hidden="true" />{t(key)}</small>
      </span>
    );
  };

  const renderEntry = (e: RefEntry, depth: number): React.ReactNode => {
    const label = labelOf(e, t);
    const hasActive = entryHasActive(e);
    // «Pendientes»: entrada nueva, sin entrada equivalente en el menú anterior
    if (e.href) {
      const active = p.isActive(e.href);
      const n = p.pendingTotal ?? 0;
      return (
        <li key={e.id}>
          <Link href={e.href} className="be-nav" aria-current={active ? "page" : undefined} title={label} data-be-nav={e.id}>
            {iconOf(e)}
            <span>{label}</span>
            {n > 0 && countEl(n, t("be.nav.pendingAria", { count: n }))}
          </Link>
        </li>
      );
    }
    const children = e.item?.children;
    const isFolder = !!e.entries || !!children;
    if (!isFolder && e.item) {
      const item = e.item;
      const active = itemActive(item);
      const badge = p.badgeFor(item);
      const isNew = p.isNewExtension(item);
      const readOnly = readOnlyShown(item.readOnly);
      if (item.pendingSetup) {
        return (
          <li key={e.id}>
            <Link href={item.href} className="be-nav" aria-current={active ? "page" : undefined} title={`${label} · ${t("panelStates.module.menuPending")}`} data-testid="nav-pending-setup" data-be-nav={e.id}>
              {iconOf(e)}
              {depth === 0 ? stateLine(label, "pending") : <><span>{label}</span>{stateMark("pending")}</>}
            </Link>
          </li>
        );
      }
      return (
        <li key={e.id}>
          <Link href={item.href} className="be-nav" aria-current={active ? "page" : undefined} title={label} data-be-nav={e.id}>
            {iconOf(e)}
            {readOnly && depth === 0 ? stateLine(label, "readOnly") : <span>{label}</span>}
            {readOnly && depth > 0 && stateMark("readOnly")}
            {isNew && <small className="be-tag be-tag-new">{t("shell.menu.new")}</small>}
            {badge && countEl(badge.n, badge.label)}
          </Link>
        </li>
      );
    }
    // Carpeta plegable (entrada con subentradas propias o grupo de entradas)
    const expanded = open.includes(e.id) || hasActive;
    const panelId = `nav-${e.id.replace(/[^a-z0-9-]/gi, "-")}`;
    const badgeN = entryBadge(e);
    const itemBadge = e.item ? p.badgeFor(e.item) : null;
    const isNew = e.item ? p.isNewExtension(e.item) : false;
    return (
      <li key={e.id} data-be-folder={depth === 0 ? "root" : "nested"}>
        <button
          type="button"
          className="be-nav"
          onClick={() => (p.folded && !p.mobileOpen ? p.onExpandFolded() : toggle(e.id))}
          aria-expanded={expanded}
          aria-controls={panelId}
          data-active={hasActive ? "true" : undefined}
          title={label}
          data-be-nav={e.id}
        >
          {iconOf(e)}
          <span>{label}</span>
          {isNew && <small className="be-tag be-tag-new">{t("shell.menu.new")}</small>}
          {(itemBadge ?? (!expanded && badgeN > 0)) && countEl(itemBadge ? itemBadge.n : badgeN, itemBadge ? itemBadge.label : t("be.nav.pendingAria", { count: badgeN }))}
          <ChevronDown className="be-chev" size={14} aria-hidden="true" />
        </button>
        {expanded && (
          <ul id={panelId} className="be-sub" data-depth={depth + 1}>
            {depth === 0 && statesIn(e).map((kind) => {
              const { Icon, key } = STATE[kind];
              // Clave visual de los iconos; cada fila ya lleva su estado para lectores de pantalla
              return <li key={kind} className="be-sub-key" aria-hidden="true"><Icon size={12} />{t(key)}</li>;
            })}
            {children
              ? children.map((c) => {
                  const active = p.isChildActive(c.href);
                  return (
                    <li key={c.key ?? c.href}>
                      <Link href={c.href} className="be-nav be-sub-link" aria-current={active ? "page" : undefined}>
                        <span>{c.label}</span>
                        {readOnlyShown(c.readOnly) && stateMark("readOnly")}
                      </Link>
                    </li>
                  );
                })
              : e.entries!.map((c) => renderEntry(c, depth + 1))}
          </ul>
        )}
      </li>
    );
  };

  const [editingFav, setEditingFav] = useState(false);
  const fav = p.favorites;
  // Sin aria-current: la pantalla actual ya la marca su entrada del menú (nunca dos seleccionadas)
  const favoritesGroup = fav && fav.items.length > 0 && (
    <div className="be-group" data-be-group="favoritos">
      <p className="be-label be-fav-label">
        <span>{t("be.favorites.title")}</span>
        <button type="button" className="be-fav-edit" onClick={() => setEditingFav((v) => !v)} aria-pressed={editingFav}>
          {t(editingFav ? "be.favorites.done" : "be.favorites.edit")}
        </button>
      </p>
      <ul aria-label={t("be.favorites.title")}>
        {fav.items.map((f, i) => (
          <li key={f.href} className="be-fav-row">
            <Link href={f.href} className="be-nav" title={f.context ? `${f.context} › ${f.label}` : f.label} data-be-fav={f.href}>
              <Star className="be-nav-ico" size={18} strokeWidth={1.85} aria-hidden="true" />
              <span>
                <span className="be-nav-main">{f.label}</span>
                {f.pendingSetup
                  ? <small className="be-nav-sub"><Settings2 size={12} aria-hidden="true" />{t("panelStates.module.menuPending")}</small>
                  : f.context && f.context !== f.label && <small className="be-nav-sub">{f.context}</small>}
              </span>
            </Link>
            {editingFav && (
              <span className="be-fav-tools">
                <button type="button" onClick={() => fav.onMove(f.href, -1)} disabled={i === 0} aria-label={t("be.favorites.up", { name: f.label })}><ArrowUp size={14} aria-hidden="true" /></button>
                <button type="button" onClick={() => fav.onMove(f.href, 1)} disabled={i === fav.items.length - 1} aria-label={t("be.favorites.down", { name: f.label })}><ArrowDown size={14} aria-hidden="true" /></button>
                <button type="button" onClick={() => fav.onRemove(f.href)} aria-label={t("be.favorites.remove", { name: f.label })}><X size={14} aria-hidden="true" /></button>
              </span>
            )}
          </li>
        ))}
      </ul>
    </div>
  );

  const initial = p.brand.name.trim().charAt(0).toUpperCase() || "A";
  return (
    <>
      <div data-be="sidebar-brand" className="be-brandbar">
        <Link href={p.brand.homeHref} className="be-brand" aria-label={p.brand.homeLabel}>
          {p.brand.logoUrl ? <img src={p.brand.logoUrl} alt="" aria-hidden="true" /> : <span className="be-brand-initial" aria-hidden="true">{initial}</span>}
          <strong>{p.brand.name}</strong>
        </Link>
        <button ref={p.closeRef} type="button" className="be-close" onClick={p.onClose} aria-label={t("shell.menu.close")} aria-expanded={p.mobileOpen}>
          <X size={18} aria-hidden="true" />
        </button>
      </div>
      {/* Bloque de empresa: informativo. El producto no permite cambiar de empresa desde aquí, así que no hay selector */}
      <div className="be-switch be-company" data-be="company" role="group" aria-label={t("be.shell.company")}>
        <span className="be-badge" aria-hidden="true"><Building2 size={18} strokeWidth={1.85} /></span>
        <span>
          <span className="be-company-name">{p.brand.name}</span>
          <small>{p.companyNote}</small>
        </span>
      </div>
      <nav ref={navRef} aria-label={t("shell.menu.label")} data-be="sidebar-nav">
        {p.loading && (
          <div className="be-nav-skeleton" aria-busy="true" aria-live="polite">
            <span className="sr-only">{t("shell.menu.loading")}</span>
            {[0, 1, 2, 3, 4, 5].map((i) => <div key={i} />)}
          </div>
        )}
        {p.error && (
          <div role="alert" className="be-nav-error">
            <p>{t("shell.menu.loadError")}</p>
            <button type="button" className="be-btn" onClick={p.error.retry}>{t("shell.menu.retry")}</button>
          </div>
        )}
        {!p.nav.groups.some((g) => g.id === "inicio") && favoritesGroup}
        {p.nav.groups.map((g) => {
          const gl = g.labelKey ? t(`be.nav.${g.labelKey}`) : null;
          return (
            <Fragment key={g.id}>
              <div className="be-group" data-be-group={g.id}>
                {gl && <p className="be-label">{gl}</p>}
                <ul aria-label={gl ?? undefined}>{g.entries.map((e) => renderEntry(e, 0))}</ul>
              </div>
              {g.id === "inicio" && favoritesGroup}
            </Fragment>
          );
        })}
        {p.upgrade && (
          <div className="be-group" data-be-group="ampliar">
            <ul>
              <li>
                {p.upgrade.external ? (
                  <a href={p.upgrade.href} className="be-nav" target="_blank" rel="noopener noreferrer" title={p.upgrade.label}>
                    <ArrowUpRight className="be-nav-ico" size={18} strokeWidth={1.85} aria-hidden="true" />
                    <span>{p.upgrade.label}</span>
                    <span className="sr-only">{t("shell.menu.newTab")}</span>
                  </a>
                ) : (
                  <Link href={p.upgrade.href} className="be-nav" title={p.upgrade.label}>
                    <ArrowUpRight className="be-nav-ico" size={18} strokeWidth={1.85} aria-hidden="true" />
                    <span>{p.upgrade.label}</span>
                  </Link>
                )}
              </li>
            </ul>
          </div>
        )}
      </nav>
      <div className="be-bottom" data-be="sidebar-bottom">
        <ul aria-label={t("be.nav.settings")}>{p.nav.bottom.map((e) => renderEntry(e, 0))}</ul>
        {p.signature && (
          <div data-platform-signature="" role="note" aria-label={t("shell.brand.platformLabel")} className="be-signature" title={t("shell.brand.platformLabel")}>
            <img src="/brand/elephant-mark.png" alt="" aria-hidden="true" width={20} height={16} draggable={false} />
            <span>{t("shell.brand.poweredBy")}</span>
          </div>
        )}
      </div>
    </>
  );
}
