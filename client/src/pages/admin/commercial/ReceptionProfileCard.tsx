/**
 * «Personaliza tu recepcionista»: perfil propio de CADA empresa (nombre comercial, voz entre las reales del proveedor,
 * personalidad, trato, brevedad, mensajes y reglas). Solo guarda el perfil de la empresa en curso; aplicarlo al asistente
 * del proveedor es una acción aparte y explícita (no se sincroniza nada aquí). Sin valores de ninguna otra empresa.
 */
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Link } from "wouter";
import { Save, UserRound } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { useI18n } from "@/i18n/I18nProvider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { FormField, FormSection } from "../accounting/shared/EconomyUi";
import { PROFILE_BREVITY, PROFILE_FORMALITY, PROFILE_PERSONALITIES, PROFILE_LIMITS, type ReceptionProfile } from "@shared/receptionProfile";

const NO_VOICE = "__default__";
const TEXT_FIELDS = ["farewell", "afterHoursGreeting", "transferMessage", "fallbackMessage"] as const;
const AREA_FIELDS = ["dataToCollect", "dataToShare", "callReasons", "departments", "escalationRules", "forbiddenInfo", "pronunciations"] as const;

export function ReceptionProfileCard() {
  const { t } = useI18n();
  const q = trpc.voiceSetup.profileGet.useQuery(undefined, { retry: false, refetchOnWindowFocus: false });
  const save = trpc.voiceSetup.profileSave.useMutation();
  const [p, setP] = useState<ReceptionProfile | null>(null);
  useEffect(() => { if (q.data?.profile) setP(q.data.profile); }, [q.data]);
  const set = <K extends keyof ReceptionProfile>(k: K, v: ReceptionProfile[K]) => setP((x) => (x ? { ...x, [k]: v } : x));
  const str = (v: string) => (v.trim() === "" ? null : v);

  if (q.isLoading) return <FormSection title={t("voiceSetup.profile.title")} description={t("voiceSetup.profile.loading")}><span /></FormSection>;
  if (q.isError || !q.data || !p) return <FormSection title={t("voiceSetup.profile.title")}><p role="alert" className="text-sm text-danger">{t("voiceSetup.profile.loadError")}</p></FormSection>;
  const d = q.data;
  if (d.managedInReception) {
    return (
      <FormSection title={t("voiceSetup.profile.title")} description={t("voiceSetup.profile.inReception")}>
        <Button asChild variant="outline" size="sm" className="h-auto max-w-full whitespace-normal py-1.5 text-left"><Link href="/admin/atencion-comercial/recepcionista">{t("voiceSetup.profile.openReception")}</Link></Button>
      </FormSection>
    );
  }
  const voices = Object.entries(d.voices).flatMap(([lang, list]) => list.map((v) => ({ ...v, lang })));
  const L = PROFILE_LIMITS as Record<string, number>;

  return (
    <FormSection title={t("voiceSetup.profile.title")} description={t("voiceSetup.profile.help")}>
      {!d.installed && <p role="status" className="text-sm text-muted-foreground">{t("voiceSetup.profile.notInstalled")}</p>}
      {d.installed && !d.saved && <p role="status" className="text-xs text-muted-foreground">{t("voiceSetup.profile.defaults")}</p>}
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField label={t("voiceSetup.profile.displayCompany")} hint={t("voiceSetup.profile.displayCompanyHint")}>
          <Input value={p.displayCompany ?? ""} maxLength={L.company} onChange={(e) => set("displayCompany", str(e.target.value))} />
        </FormField>
        <FormField label={t("voiceSetup.profile.spokenCompany")} hint={t("voiceSetup.profile.spokenCompanyHint")}>
          <Input value={p.spokenCompany ?? ""} maxLength={L.company} onChange={(e) => set("spokenCompany", str(e.target.value))} />
        </FormField>
        <FormField label={t("voiceSetup.profile.voice")}>
          <Select value={p.voiceId ?? NO_VOICE} onValueChange={(v) => set("voiceId", v === NO_VOICE ? null : v)}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value={NO_VOICE}>{t("voiceSetup.profile.voiceDefault")}</SelectItem>
              {voices.map((v) => <SelectItem key={v.id} value={v.id}>{v.label} · {v.lang.toUpperCase()}</SelectItem>)}
            </SelectContent>
          </Select>
        </FormField>
        <FormField label={t("voiceSetup.profile.personality")}>
          <Select value={p.personality} onValueChange={(v) => set("personality", v as ReceptionProfile["personality"])}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>{PROFILE_PERSONALITIES.map((k) => <SelectItem key={k} value={k}>{t(`voiceSetup.profile.personalities.${k}`)}</SelectItem>)}</SelectContent>
          </Select>
        </FormField>
        <FormField label={t("voiceSetup.profile.formality")}>
          <Select value={p.formality} onValueChange={(v) => set("formality", v as ReceptionProfile["formality"])}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>{PROFILE_FORMALITY.map((k) => <SelectItem key={k} value={k}>{t(`voiceSetup.profile.formalities.${k}`)}</SelectItem>)}</SelectContent>
          </Select>
        </FormField>
        <FormField label={t("voiceSetup.profile.brevity")}>
          <Select value={p.brevity} onValueChange={(v) => set("brevity", v as ReceptionProfile["brevity"])}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>{PROFILE_BREVITY.map((k) => <SelectItem key={k} value={k}>{t(`voiceSetup.profile.brevities.${k}`)}</SelectItem>)}</SelectContent>
          </Select>
        </FormField>
      </div>
      {p.personality === "personalizada" && (
        <FormField label={t("voiceSetup.profile.personalityCustom")}>
          <Textarea rows={3} value={p.personalityCustom ?? ""} maxLength={L.personalityCustom} onChange={(e) => set("personalityCustom", str(e.target.value))} />
        </FormField>
      )}
      <details className="rounded-lg border border-border p-3">
        <summary className="cursor-pointer text-sm font-medium text-foreground">{t("voiceSetup.profile.advanced")}</summary>
        <div className="mt-3 grid gap-4 sm:grid-cols-2">
          {TEXT_FIELDS.map((k) => (
            <FormField key={k} label={t(`voiceSetup.profile.fields.${k}`)}>
              <Textarea rows={2} value={p[k] ?? ""} maxLength={L[k]} onChange={(e) => set(k, str(e.target.value))} />
            </FormField>
          ))}
          {AREA_FIELDS.map((k) => (
            <FormField key={k} label={t(`voiceSetup.profile.fields.${k}`)} hint={k === "pronunciations" ? t("voiceSetup.profile.pronunciationsHint") : undefined}>
              <Textarea rows={3} value={p[k] ?? ""} maxLength={L[k]} onChange={(e) => set(k, str(e.target.value))} />
            </FormField>
          ))}
        </div>
      </details>
      <div className="flex flex-wrap items-center gap-3">
        <Button
          type="button"
          disabled={!d.installed || save.isPending}
          className="gap-1.5"
          onClick={async () => {
            try { await save.mutateAsync(p as unknown as Record<string, unknown>); toast.success(t("voiceSetup.profile.saved")); q.refetch(); }
            catch (err) { toast.error(err instanceof Error && err.message ? err.message : t("voiceSetup.profile.saveError")); }
          }}
        >
          <Save className="h-4 w-4" aria-hidden="true" />{save.isPending ? t("voiceSetup.profile.saving") : t("voiceSetup.profile.save")}
        </Button>
        <p className="flex items-center gap-1 text-xs text-muted-foreground"><UserRound className="h-3.5 w-3.5" aria-hidden="true" />{t("voiceSetup.profile.notApplied")}</p>
      </div>
    </FormSection>
  );
}
