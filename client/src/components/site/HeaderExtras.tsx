/**
 * Segundo botón y enlace de acceso de la cabecera (Studio › Cabecera y pie › Accesos). Sin ajustes no se pinta nada.
 * Siguen el estilo del botón principal (`data-chrome`) para que las partes estilables de la cabecera los alcancen.
 */
import { Link } from "wouter";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useTenantTheme } from "@/components/TenantTheme";
import { useSiteLocale } from "@/hooks/useSiteLocale";
import { headerLinkLabel, type HeaderLinkUi } from "@shared/studio/siteUi";

const external = (href: string) => /^(https?:|mailto:|tel:)/i.test(href);

function Item({ item, kind, mobile, locale, onNavigate }: { item: HeaderLinkUi; kind: "cta2" | "login"; mobile: boolean; locale: string; onNavigate?: (href: string) => void }) {
  const label = headerLinkLabel(item, locale);
  const href = item.url;
  const cls = cn(
    "font-display font-medium rounded-full",
    kind === "cta2" ? "border border-accent text-accent hover:bg-accent/10" : "text-foreground/80 hover:text-foreground",
    mobile && "w-full",
  );
  const variant = kind === "cta2" ? "outline" : "ghost";
  if (external(href) || href.startsWith("#")) {
    return (
      <Button data-chrome={kind === "cta2" ? "cta" : "nav"} data-header-extra={kind} data-hdr-act="account" asChild variant={variant} size={mobile ? "default" : "sm"} className={cls}>
        <a href={href} {...(/^https?:/i.test(href) ? { target: "_blank", rel: "noopener noreferrer" } : {})}>{label}</a>
      </Button>
    );
  }
  if (mobile && onNavigate) {
    return (
      <Button data-chrome={kind === "cta2" ? "cta" : "nav"} data-header-extra={kind} data-hdr-act="account" variant={variant} className={cls} onClick={() => onNavigate(href)}>{label}</Button>
    );
  }
  return (
    <Button data-chrome={kind === "cta2" ? "cta" : "nav"} data-header-extra={kind} data-hdr-act="account" asChild variant={variant} size="sm" className={cls}>
      <Link href={href}>{label}</Link>
    </Button>
  );
}

export default function HeaderExtras({ mobile = false, onNavigate }: { mobile?: boolean; onNavigate?: (href: string) => void }) {
  const { theme } = useTenantTheme();
  const { locale } = useSiteLocale();
  const ui = theme?.neutralSite ? theme.siteUi : null;
  if (!ui?.cta2 && !ui?.login) return null;
  return (
    <>
      {ui.cta2 && <Item item={ui.cta2} kind="cta2" mobile={mobile} locale={locale} onNavigate={onNavigate} />}
      {ui.login && <Item item={ui.login} kind="login" mobile={mobile} locale={locale} onNavigate={onNavigate} />}
    </>
  );
}
