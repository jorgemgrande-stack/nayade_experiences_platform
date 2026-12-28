import { useEffect, useMemo, useState } from "react";
import { useLocation } from "wouter";
import { Building2, HelpCircle, Moon, Search, Sun, Undo2 } from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { useI18n } from "@/i18n/I18nProvider";
import type { ResolvedSection } from "@shared/adminNav";
import { flattenNav, searchKeywords } from "@shared/adminNavSearch";

interface Props {
  /** Menú ya filtrado por licencias, roles y módulos: la paleta solo conoce lo que esta persona ya ve. */
  sections: ResolvedSection[];
  theme: string;
  onToggleTheme: () => void;
  /** Vuelve a la interfaz anterior en este navegador. */
  onSwitchOff: () => void;
  showHelp: boolean;
  /** Solo administradores con permiso de ajustes: pueden encender o apagar la interfaz nueva para toda la empresa. */
  canManageCompany: boolean;
  /** ¿La empresa tiene la interfaz nueva encendida (ajuste admin_ui_version)? */
  companyOn: boolean;
}

/** Disparador visible en la cabecera: se ve el atajo y se puede abrir con el ratón o el teclado. */
export function CommandPaletteTrigger({ onOpen }: { onOpen: () => void }) {
  const { t } = useI18n();
  return (
    <button type="button" data-be="search" onClick={onOpen} aria-label={t("be.palette.open")} aria-keyshortcuts="Control+K Meta+K" className="max-sm:hidden">
      <Search className="h-4 w-4 shrink-0" aria-hidden="true" />
      <span className="hidden lg:inline">{t("be.palette.openShort")}</span>
      <kbd className="hidden xl:inline" aria-hidden="true">{t("be.palette.hint")}</kbd>
    </button>
  );
}

/**
 * Paleta de comandos de navegación (Ctrl+K / Cmd+K). Puramente visual y local: filtra las pantallas del menú que la persona
 * ya tiene autorizadas y unas pocas acciones del propio panel. No consulta datos de la empresa ni crea endpoints.
 */
export function CommandPalette({ sections, theme, onToggleTheme, onSwitchOff, showHelp, canManageCompany, companyOn, open, onOpenChange }: Props & { open: boolean; onOpenChange: (v: boolean) => void }) {
  const { t } = useI18n();
  const [, navigate] = useLocation();
  const entries = useMemo(() => flattenNav(sections), [sections]);
  const utils = trpc.useUtils();
  const setCompany = trpc.config.setAdminUiVersion.useMutation({
    onSuccess: (r) => {
      toast.success(r.enabled ? t("be.palette.companyOnDone") : t("be.palette.companyOffDone"));
      void utils.config.getPublicSettings.invalidate();
    },
    onError: (e) => toast.error(e.message),
  });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "k") {
        e.preventDefault();
        onOpenChange(!open);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onOpenChange]);

  const go = (href: string) => {
    onOpenChange(false);
    navigate(href);
  };

  return (
    <CommandDialog open={open} onOpenChange={onOpenChange} title={t("be.palette.title")} description={t("be.palette.description")} className="max-w-xl" >
      <div data-be="palette" className="contents">
        <CommandInput placeholder={t("be.palette.placeholder")} />
        <CommandList className="max-h-[min(24rem,60dvh)]">
          <CommandEmpty>{t("be.palette.empty")}</CommandEmpty>
          <CommandGroup heading={t("be.palette.groupActions")}>
            <CommandItem value={t("be.palette.toggleTheme")} onSelect={() => { onOpenChange(false); onToggleTheme(); }}>
              {theme === "dark" ? <Sun className="mr-2 h-4 w-4" aria-hidden="true" /> : <Moon className="mr-2 h-4 w-4" aria-hidden="true" />}
              {t("be.palette.toggleTheme")}
            </CommandItem>
            {showHelp && (
              <CommandItem value={t("be.palette.help")} onSelect={() => go("/admin/ayuda")}>
                <HelpCircle className="mr-2 h-4 w-4" aria-hidden="true" />
                {t("be.palette.help")}
              </CommandItem>
            )}
            {canManageCompany && (
              <CommandItem value={companyOn ? t("be.palette.companyOff") : t("be.palette.companyOn")} disabled={setCompany.isPending} onSelect={() => { onOpenChange(false); setCompany.mutate({ enabled: !companyOn }); }}>
                <Building2 className="mr-2 h-4 w-4" aria-hidden="true" />
                {companyOn ? t("be.palette.companyOff") : t("be.palette.companyOn")}
              </CommandItem>
            )}
            <CommandItem value={t("be.palette.switchOff")} onSelect={() => { onOpenChange(false); onSwitchOff(); }}>
              <Undo2 className="mr-2 h-4 w-4" aria-hidden="true" />
              {t("be.palette.switchOff")}
            </CommandItem>
          </CommandGroup>
          <CommandGroup heading={t("be.palette.groupScreens")}>
            {entries.map((e) => (
              <CommandItem key={e.href} value={`${e.label} ${e.section ?? ""} ${e.parent ?? ""} ${searchKeywords(e.href)}`} onSelect={() => go(e.href)}>
                <span className="min-w-0 flex-1 truncate">{e.label}</span>
                {(e.parent || e.section) && <span className="ml-2 truncate text-xs text-muted-foreground">{[e.section, e.parent].filter(Boolean).join(" › ")}</span>}
              </CommandItem>
            ))}
          </CommandGroup>
        </CommandList>
      </div>
    </CommandDialog>
  );
}
