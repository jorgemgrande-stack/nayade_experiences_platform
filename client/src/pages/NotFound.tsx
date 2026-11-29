/**
 * «Página no encontrada». En la web de una empresa, dentro de su web (su menú, su pie y su color de marca), con su
 * nombre en la pestaña y en el idioma de la URL (29/11/2026: antes siempre en español, también en una web alemana);
 * en las áreas privadas, en el idioma del operador; en la instalación de una sola empresa, la pantalla suelta de siempre.
 */
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Home, SearchX } from "lucide-react";
import { useLocation } from "wouter";
import PublicLayout from "@/components/PublicLayout";
import { usePageTitle, useTenantTheme } from "@/components/TenantTheme";
import { useSiteLocale } from "@/hooks/useSiteLocale";
import { useI18n } from "@/i18n/I18nProvider";
import { siteUiText, type SiteUiText } from "@shared/siteUiText";

function Message({ onHome, t }: { onHome: () => void; t: SiteUiText }) {
  return (
    <>
      <div className="flex justify-center mb-6">
        <div className="flex h-16 w-16 items-center justify-center rounded-full bg-primary/10">
          <SearchX className="h-8 w-8 text-primary" aria-hidden="true" />
        </div>
      </div>
      <p className="text-sm font-semibold uppercase tracking-widest text-muted-foreground mb-2">{t.nfKicker}</p>
      <h1 className="text-2xl md:text-3xl font-heading font-bold text-foreground mb-4">{t.nfTitle}</h1>
      <p className="text-foreground/80 mb-8 leading-relaxed">
        {t.nfBody1}
        <br />
        {t.nfBody2}
      </p>
      <div id="not-found-button-group" className="flex flex-col sm:flex-row gap-3 justify-center">
        <Button onClick={onHome} className="px-6">
          <Home className="w-4 h-4 mr-2" aria-hidden="true" />
          {t.nfHome}
        </Button>
      </div>
    </>
  );
}

export default function NotFound() {
  const [location, setLocation] = useLocation();
  const { theme } = useTenantTheme();
  // Áreas privadas (panel, portales): la pantalla suelta, sin el menú de la web
  const privateArea = /^[/](admin|empleado|partner|supplier|gestoria)([/]|$)/.test(location);
  const site = useSiteLocale();
  const panelLocale = useI18n().locale;
  // Idioma: el de la URL en la web pública (prefijo o principal de la empresa); el del operador en las áreas privadas
  const t = siteUiText(privateArea ? panelLocale : site.locale);
  usePageTitle(t.nfTitle);
  const goHome = () => setLocation(location.startsWith("/admin") ? "/admin" : site.home);

  if (theme?.neutralSite && !privateArea) {
    return (
      <PublicLayout>
        <section className="container py-20 md:py-28 max-w-xl text-center">
          <Message onHome={goHome} t={t} />
        </section>
      </PublicLayout>
    );
  }

  return (
    <div className="min-h-screen w-full flex items-center justify-center bg-background">
      <Card className="w-full max-w-lg mx-4 shadow-lg border-0">
        <CardContent className="pt-8 pb-8 text-center">
          <Message onHome={goHome} t={t} />
        </CardContent>
      </Card>
    </div>
  );
}
