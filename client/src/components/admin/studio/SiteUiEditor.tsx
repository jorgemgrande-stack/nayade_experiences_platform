/**
 * Elephant Studio › Cabecera y pie › «Accesos de la cabecera» y «Aviso de cookies» (CAP-15 y CAP-13).
 *
 *  - Segundo botón y enlace de acceso (por ejemplo «Acceder») junto al botón principal de la cabecera, con su texto por idioma.
 *  - Versión de la política de cookies (al cambiarla, todas las personas vuelven a elegir) y textos del aviso por idioma.
 *    Los textos de serie son neutros; la empresa redacta los suyos. No hay ningún texto legal definitivo aquí.
 */
import { useMemo } from "react";
import { trpc } from "@/lib/trpc";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { LinkPicker, type LinkTarget } from "@/components/admin/pageBuilder/BlockEditors";
import { useStudioText } from "@/components/admin/studio/useStudioText";
import { COOKIE_UI_TEXT, type CookieUiText } from "@shared/cookieTexts";
import { CONSENT_TEXT_KEYS, SITE_UI_LIMITS, type ConsentTextKey, type HeaderLinkUi, type SiteUi } from "@shared/studio/siteUi";

const LOCALE_NAMES: Record<string, string> = { es: "Español", de: "Deutsch", en: "English", fr: "Français", it: "Italiano", pt: "Português", ca: "Català" };

const TEXT_LABELS: Record<ConsentTextKey, string> = {
  title: "Título del aviso",
  bodyNone: "Texto cuando solo hay cookies necesarias",
  bodyOptional: "Texto con cookies opcionales (conserva {owner} y {purposes})",
  moreInfo: "Frase antes del enlace a la política",
  policy: "Nombre del enlace a la política",
  accept: "Botón «Aceptar»",
  reject: "Botón «Rechazar»",
  understood: "Botón «Entendido»",
  configureButton: "Botón «Configurar»",
  savePreferences: "Botón «Guardar preferencias»",
};

export function SiteUiEditor({ value, onChange, targets }: { value: string; onChange: (json: string) => void; targets: LinkTarget[] }) {
  const tx = useStudioText();
  const cfg = trpc.cms.i18nConfig.useQuery(undefined, { retry: false });
  const locales = useMemo(() => {
    const list = (cfg.data?.locales ?? []).map((l) => l.locale);
    return list.length ? list : [cfg.data?.defaultLocale ?? "es"];
  }, [cfg.data]);
  // Lo que la persona está escribiendo se conserva aunque aún no sea válido (p. ej. un botón sin destino): el saneado lo hace el servidor al guardar
  const raw = useMemo(() => { try { return (value ? JSON.parse(value) : {}) as SiteUi; } catch { return {} as SiteUi; } }, [value]);
  const emit = (next: SiteUi) => onChange(JSON.stringify(next));
  const link = (k: "cta2" | "login"): HeaderLinkUi => raw[k] ?? { label: "", url: "" };
  const setLink = (k: "cta2" | "login", p: Partial<HeaderLinkUi>) => emit({ ...raw, [k]: { ...link(k), ...p } });
  const consent = raw.consent ?? {};
  const setText = (loc: string, key: ConsentTextKey, text: string) => {
    const texts = { ...(consent.texts ?? {}) };
    texts[loc] = { ...(texts[loc] ?? {}), [key]: text };
    emit({ ...raw, consent: { ...consent, texts } });
  };

  const linkEditor = (k: "cta2" | "login", title: string, hint: string) => (
    <fieldset className="space-y-2 rounded-lg border border-border p-3">
      <legend className="px-1 text-xs font-medium">{title}</legend>
      <p className="text-xs text-muted-foreground">{hint}</p>
      <div className="space-y-1.5">
        <Label htmlFor={`ui-${k}-label`}>{tx("Texto")}</Label>
        <Input id={`ui-${k}-label`} value={link(k).label} maxLength={SITE_UI_LIMITS.label} onChange={(e) => setLink(k, { label: e.target.value })} />
      </div>
      <LinkPicker value={link(k).url} onChange={(url) => setLink(k, { url })} targets={targets} />
      {locales.length > 1 && (
        <div className="space-y-1.5">
          <p className="text-xs font-medium">{tx("Texto por idioma (opcional)")}</p>
          {locales.map((l) => (
            <div key={l} className="flex items-center gap-2">
              <Label htmlFor={`ui-${k}-${l}`} className="w-24 shrink-0 text-xs font-normal">{LOCALE_NAMES[l] ?? l}</Label>
              <Input id={`ui-${k}-${l}`} value={link(k).labels?.[l] ?? ""} maxLength={SITE_UI_LIMITS.label} onChange={(e) => setLink(k, { labels: { ...(link(k).labels ?? {}), [l]: e.target.value } })} />
            </div>
          ))}
        </div>
      )}
      {(link(k).label || link(k).url) && !(link(k).label.trim() && link(k).url.trim()) && (
        <p role="alert" className="text-xs text-destructive">{tx("Para que se vea, escribe el texto y elige a dónde lleva.")}</p>
      )}
    </fieldset>
  );

  return (
    <div className="space-y-6">
      <section className="space-y-3" aria-labelledby="ui-accesos">
        <h3 id="ui-accesos" className="text-sm font-semibold">{tx("Accesos de la cabecera")}</h3>
        {linkEditor("cta2", tx("Segundo botón"), tx("Un botón más, junto al principal (por ejemplo «Prueba gratuita»). Vacío = no se muestra."))}
        {linkEditor("login", tx("Enlace de acceso"), tx("Un enlace discreto para entrar a una zona privada (por ejemplo «Acceder»). Vacío = no se muestra."))}
      </section>

      <section className="space-y-3 border-t border-border pt-6" aria-labelledby="ui-cookies">
        <h3 id="ui-cookies" className="text-sm font-semibold">{tx("Aviso de cookies")}</h3>
        <p className="text-xs text-muted-foreground">{tx("Los textos de serie son neutros. Si tu empresa tiene los suyos, escríbelos aquí; lo que dejes vacío se queda como está. Los textos legales los redacta y valida tu empresa.")}</p>
        <div className="space-y-1.5">
          <Label htmlFor="ui-consent-version">{tx("Versión de la política de cookies")}</Label>
          <Input id="ui-consent-version" value={consent.version ?? ""} maxLength={SITE_UI_LIMITS.version} placeholder="1" onChange={(e) => emit({ ...raw, consent: { ...consent, version: e.target.value } })} />
          <p className="text-xs text-muted-foreground">{tx("Cuando cambies tu política, cambia este número: todas las personas verán el aviso de nuevo y volverán a elegir.")}</p>
        </div>
        {locales.map((l) => {
          const base = (COOKIE_UI_TEXT as Record<string, CookieUiText>)[l.split("-")[0]] ?? COOKIE_UI_TEXT.es;
          return (
            <details key={l} className="rounded-lg border border-border p-3">
              <summary className="cursor-pointer text-xs font-medium">{tx("Textos del aviso en {idioma}", { idioma: LOCALE_NAMES[l] ?? l })}</summary>
              <div className="mt-3 space-y-3">
                {CONSENT_TEXT_KEYS.map((k) => (
                  <div key={k} className="space-y-1.5">
                    <Label htmlFor={`ui-consent-${l}-${k}`} className="text-xs">{tx(TEXT_LABELS[k])}</Label>
                    {k === "bodyNone" || k === "bodyOptional" ? (
                      <Textarea id={`ui-consent-${l}-${k}`} rows={3} maxLength={SITE_UI_LIMITS.text} value={consent.texts?.[l]?.[k] ?? ""} placeholder={base[k]} onChange={(e) => setText(l, k, e.target.value)} />
                    ) : (
                      <Input id={`ui-consent-${l}-${k}`} maxLength={SITE_UI_LIMITS.text} value={consent.texts?.[l]?.[k] ?? ""} placeholder={base[k]} onChange={(e) => setText(l, k, e.target.value)} />
                    )}
                  </div>
                ))}
              </div>
            </details>
          );
        })}
      </section>
    </div>
  );
}
