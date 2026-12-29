import { useState, type ReactNode, type RefObject } from "react";
import { Link } from "wouter";
import { ChevronDown, ExternalLink, HelpCircle, LogOut, Moon, PanelLeft, Phone, Search, Star, Sun, User } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useI18n } from "@/i18n/I18nProvider";
import LanguageSelect from "@/i18n/LanguageSelect";
import { showDialer, usePhone } from "@/pages/admin/telefonia/phoneService";

/**
 * Cabecera de la referencia visual definitiva (Admin 2.0): plegar menú · separador · título · buscador Ctrl K · teléfono ·
 * tema · avisos · separador · usuario. Solo presentación: las acciones son las que ya existían (paleta de comandos,
 * marcador del teléfono, tema, campana de avisos, menú de usuario). Idioma, ayuda y «Ver sitio web» viven en el menú de usuario.
 */

/** Acceso único al marcador: llama a la misma acción que el botón flotante (phoneService.showDialer). */
function PhoneButton() {
  const { t } = useI18n();
  const phone = usePhone();
  // Sin telefonía operativa en la empresa (sin sesión del widget) no se muestra un control inoperativo.
  if (phone.phase !== "ready" && phone.phase !== "waiting" && phone.phase !== "loading" && !phone.call) return null;
  return (
    <button
      type="button"
      className="be-ico"
      onClick={() => showDialer(!phone.shown)}
      aria-label={t("be.shell.phone")}
      title={t("be.shell.phone")}
      aria-pressed={phone.shown}
      data-testid="header-phone"
    >
      <Phone size={19} strokeWidth={1.85} aria-hidden="true" />
      {phone.call?.status === "ringing" && <span className="be-dot" aria-hidden="true" />}
    </button>
  );
}

export interface Admin2HeaderProps {
  menuButtonRef: RefObject<HTMLButtonElement | null>;
  menuLabel: string;
  menuExpanded: boolean;
  onToggleMenu: () => void;
  title?: string;
  titleAsHeading: boolean;
  onOpenSearch: () => void;
  /** Marcar o desmarcar la pantalla actual como favorita. */
  favorite?: { label: string; on: boolean; onToggle: () => void };
  /** Solo con la capacidad `phone`. */
  showPhone: boolean;
  dark: boolean;
  onToggleTheme: () => void;
  /** Campana de avisos ya montada por el layout (misma fuente `notifications.feed`). */
  bell: ReactNode;
  /** Avisos de prueba o mantenimiento que ya existían (no tienen sitio en la referencia: pasan junto al buscador). */
  extras?: ReactNode;
  user: { name: string; roleName: string; initials: string };
  isSupport: boolean;
  onLogout: () => void;
  showHelp: boolean;
  helpHref: string;
  helpTitle?: string;
  helpSummary?: string;
  helpGuideHref?: string;
  showSite: boolean;
}

export function Admin2Header(p: Admin2HeaderProps) {
  const { t } = useI18n();
  const [menuOpen, setMenuOpen] = useState(false);
  const titleCls = "be-title";
  return (
    <>
      <button
        ref={p.menuButtonRef}
        type="button"
        className="be-ico"
        onClick={p.onToggleMenu}
        aria-label={p.menuLabel}
        aria-expanded={p.menuExpanded}
        aria-controls="panel-sidebar"
        title={t("be.shell.toggleMenu")}
        data-testid="header-menu"
      >
        <PanelLeft size={19} strokeWidth={1.85} aria-hidden="true" />
      </button>
      <div className="be-pipe" aria-hidden="true" />
      {p.title
        ? p.titleAsHeading
          ? <h1 id="panel-page-title" title={p.title} className={titleCls}><b>{p.title}</b></h1>
          : <p id="panel-page-title" title={p.title} className={titleCls}><b>{p.title}</b></p>
        : <span className="be-grow" />}
      {p.favorite && (
        <button
          type="button"
          className="be-ico be-fav"
          onClick={p.favorite.onToggle}
          aria-pressed={p.favorite.on}
          aria-label={t(p.favorite.on ? "be.favorites.remove" : "be.favorites.add", { name: p.favorite.label })}
          title={t(p.favorite.on ? "be.favorites.remove" : "be.favorites.add", { name: p.favorite.label })}
          data-testid="header-favorite"
        >
          <Star size={19} strokeWidth={1.85} fill={p.favorite.on ? "currentColor" : "none"} aria-hidden="true" />
        </button>
      )}
      {p.extras}
      <button type="button" data-be="search" className="be-search" onClick={p.onOpenSearch} aria-label={t("be.palette.open")} aria-keyshortcuts="Control+K Meta+K">
        <Search size={17} strokeWidth={1.85} aria-hidden="true" />
        <span>{t("be.shell.searchPlaceholder")}</span>
        <kbd aria-hidden="true">{t("be.palette.hint").replace("+", " ")}</kbd>
      </button>
      {p.showPhone && <PhoneButton />}
      <button
        type="button"
        className="be-ico"
        onClick={p.onToggleTheme}
        aria-label={p.dark ? t("shell.theme.toLight") : t("shell.theme.toDark")}
        title={p.dark ? t("shell.theme.toLight") : t("shell.theme.toDark")}
        data-testid="header-theme"
      >
        {p.dark ? <Sun size={19} strokeWidth={1.85} aria-hidden="true" /> : <Moon size={19} strokeWidth={1.85} aria-hidden="true" />}
      </button>
      {p.bell}
      <div className="be-pipe" aria-hidden="true" />
      <Popover open={menuOpen} onOpenChange={setMenuOpen}>
        <PopoverTrigger asChild>
          <button type="button" className="be-user" aria-label={`${t("be.shell.userMenu")}: ${p.user.name}`} data-testid="header-user">
            <span className="be-avatar" aria-hidden="true">{p.user.initials}</span>
            <span className="be-profile-name">{p.user.name.trim().split(/\s+/)[0]}</span>
            <ChevronDown size={14} strokeWidth={1.85} aria-hidden="true" />
          </button>
        </PopoverTrigger>
        <PopoverContent align="end" sideOffset={8} className="be-usermenu w-64 p-1.5" data-be="user-menu">
          <div className="be-usermenu-head">
            <span className="be-avatar" aria-hidden="true">{p.user.initials}</span>
            <span>
              <b>{p.user.name}</b>
              <small>{p.user.roleName}</small>
            </span>
          </div>
          <Link href="/admin/mi-cuenta" className="be-menu-row" onClick={() => setMenuOpen(false)}>
            <User size={16} aria-hidden="true" />
            {t("be.shell.account")}
          </Link>
          <div className="be-menu-row be-menu-lang">
            <span>{t("be.shell.language")}</span>
            <LanguageSelect />
          </div>
          {p.showHelp && (
            <>
              {p.helpTitle && p.helpGuideHref && (
                <Link href={p.helpGuideHref} className="be-menu-row" onClick={() => setMenuOpen(false)}>
                  <HelpCircle size={16} aria-hidden="true" />
                  <span>
                    {p.helpTitle}
                    {p.helpSummary && <small>{p.helpSummary}</small>}
                  </span>
                </Link>
              )}
              <Link href={p.helpHref} className="be-menu-row" onClick={() => setMenuOpen(false)}>
                <HelpCircle size={16} aria-hidden="true" />
                {t("shell.help.center")}
              </Link>
            </>
          )}
          {p.showSite && (
            <Link href="/" target="_blank" className="be-menu-row" onClick={() => setMenuOpen(false)}>
              <ExternalLink size={16} aria-hidden="true" />
              {t("shell.viewSite")}
            </Link>
          )}
          <button type="button" className="be-menu-row be-menu-danger" onClick={() => { setMenuOpen(false); p.onLogout(); }}>
            <LogOut size={16} aria-hidden="true" />
            {p.isSupport ? t("shell.user.exitSupport") : t("shell.user.logout")}
          </button>
        </PopoverContent>
      </Popover>
    </>
  );
}
