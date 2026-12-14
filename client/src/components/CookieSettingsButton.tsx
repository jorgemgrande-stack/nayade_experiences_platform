import { cookieUiText } from "@shared/cookieTexts";
import { useSiteLocale } from "@/hooks/useSiteLocale";
import { openCookiePreferences } from "@/lib/consent";

/** «Configurar cookies»: vuelve a abrir el panel con la elección guardada. */
export function CookieSettingsButton({ className }: { className?: string }) {
  const { locale } = useSiteLocale();
  return (
    <button type="button" className={className ?? "underline underline-offset-2"} onClick={openCookiePreferences}>
      {cookieUiText(locale).settingsLink}
    </button>
  );
}
