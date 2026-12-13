/**
 * Formulario de facturación de la primera compra suelta de un módulo (cortesía o autorización expresa). Lo comparten
 * «Módulos y ampliaciones» y la ficha de Elephant Connect. Ver `shared/moduleBilling.ts`.
 */
import { Checkbox } from "@/components/ui/checkbox";
import { useI18n } from "@/i18n/I18nProvider";
import type { ModuleBillingForm, ModuleBillingRequirements } from "@shared/moduleBilling";

/** Textos legales publicados: la versión aceptada es la del servidor. */
const LEGAL = { terms: "https://www.bigelephant.es/legal/condiciones", privacy: "https://www.bigelephant.es/legal/privacidad" };
const FIELDS = [
  ["legalName", "organization"],
  ["taxId", "off"],
  ["line1", "address-line1"],
  ["postalCode", "postal-code"],
  ["city", "address-level2"],
  ["country", "country"],
  ["billingEmail", "email"],
] as const;

export function ModuleBillingFields({ value, onChange, requirements }: { value: ModuleBillingForm; onChange: (v: ModuleBillingForm) => void; requirements: ModuleBillingRequirements }) {
  const { t } = useI18n();
  return (
    <fieldset className="space-y-3 text-sm" data-testid="module-billing">
      <legend className="font-medium text-foreground">{t("subscription.moduleBilling.title")}</legend>
      <p className="text-xs text-muted-foreground">{t("subscription.moduleBilling.intro")}</p>
      <div className="grid gap-2 sm:grid-cols-2">
        {FIELDS.map(([id, autoComplete]) => (
          <label key={id} className={id === "legalName" || id === "line1" || id === "billingEmail" ? "space-y-1 sm:col-span-2" : "space-y-1"}>
            <span className="text-foreground">{t(`subscription.moduleBilling.${id}`)}</span>
            <input name={id} autoComplete={autoComplete} value={value[id]} maxLength={id === "country" ? 2 : 160} onChange={(e) => onChange({ ...value, [id]: e.target.value })} className="w-full rounded-md border border-input bg-background px-3 py-2 text-foreground" />
          </label>
        ))}
      </div>
      {requirements.termsVersion ? (
        (["terms", "privacy"] as const)
          .filter((k) => k === "terms" || requirements.privacyVersion)
          .map((k) => (
            <label key={k} className="flex items-start gap-2">
              <Checkbox checked={value[k]} onCheckedChange={(v) => onChange({ ...value, [k]: v === true })} className="mt-0.5" />
              <span>
                {t(k === "terms" ? "subscription.moduleBilling.acceptTerms" : "subscription.moduleBilling.acceptPrivacy")}{" "}
                <a href={LEGAL[k]} target="_blank" rel="noopener noreferrer" className="font-medium text-foreground underline underline-offset-4">
                  {t(k === "terms" ? "subscription.moduleBilling.termsLink" : "subscription.moduleBilling.privacyLink")}
                </a>
              </span>
            </label>
          ))
      ) : (
        <p className="text-danger">{t("subscription.moduleBilling.noTerms")}</p>
      )}
    </fieldset>
  );
}
