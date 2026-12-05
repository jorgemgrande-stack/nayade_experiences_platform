/**
 * Fichas de «Suscripción» (/admin/suscripcion), en tres bloques:
 *  1. Incluido en tu cuota: el plan y los servicios ya contratados (también los de una propuesta aceptada).
 *  2. Módulos incluidos en tu plan: funciones que se activan sin coste. La primera, «Idiomas de la web».
 *  3. Extensiones: idioma adicional y servicio de traducción, que son cosas distintas.
 * Estado y límites vienen del servidor (cms.i18nModule); aquí no se calcula ningún precio ni se decide quién contrata.
 */
import { useState, type ReactNode } from "react";
import { Link, useLocation } from "wouter";
import { toast } from "sonner";
import { CheckCircle2, FileText, Languages, Layers, Megaphone, MessageCircle, Package, PlusCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { useConnectCatalog } from "@/components/connect/useConnect";
import { fichaPath } from "@/components/connect/LockedFeature";
import { localeAutonym } from "@/hooks/useSiteLocale";
import { useI18n } from "@/i18n/I18nProvider";
import { trpc } from "@/lib/trpc";
import { OWNED_MODULE_STATES, type PanelPlanInfo } from "@shared/subscriptionPlans";
import { includedCards } from "@shared/subscriptionCards";
import type { SubscriptionExtra } from "@shared/subscriptionExtras";

type Tone = "plan" | "service" | "module" | "language" | "translation";

function Card({ tone, icon, title, text, status, note, children }: { tone: Tone; icon: ReactNode; title: string; text: string; status: string; note?: string | null; children: ReactNode }) {
  return (
    <li className="sub-card flex min-w-0 flex-col gap-3 rounded-xl border p-5" data-tone={tone}>
      <div className="flex items-start justify-between gap-3">
        <span aria-hidden="true" className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-white/15 ring-1 ring-white/25 [&_svg]:h-5 [&_svg]:w-5">
          {icon}
        </span>
        <span className="rounded-full border border-white/40 px-2.5 py-0.5 text-right text-xs font-semibold">{status}</span>
      </div>
      <h3 className="break-words text-lg font-bold leading-tight">{title}</h3>
      <p className="text-sm text-white/90">{text}</p>
      {note && <p className="text-sm font-medium">{note}</p>}
      {/* Los botones quedan alineados abajo en la misma fila */}
      <div className="mt-auto flex flex-wrap gap-2 pt-1">{children}</div>
    </li>
  );
}

function Block({ id, title, text, children }: { id: string; title: string; text: string; children: ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-h`} className="scroll-mt-4 space-y-4">
      <div>
        <h2 id={`${id}-h`} className="text-2xl font-extrabold tracking-tight text-foreground">{title}</h2>
        <p className="text-sm text-muted-foreground">{text}</p>
      </div>
      <ul className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">{children}</ul>
    </section>
  );
}

const serviceIcon = (name: string) => (/whatsapp/i.test(name) ? <MessageCircle /> : /campaign|marketing/i.test(name) ? <Megaphone /> : <Package />);

export function IncludedCards({ planName, included, plans, trial }: { planName: string | null; included: string[]; plans: PanelPlanInfo[]; trial: boolean }) {
  const { t } = useI18n();
  const catalog = useConnectCatalog();
  const owned = catalog.items.filter((i) => OWNED_MODULE_STATES.includes(i.state));
  const cards = includedCards({ planName, included, plans, catalog: catalog.items, owned });
  if (!cards.length) return null;
  return (
    <Block id="incluido" title={trial ? t("subscription.cards.includedTrialTitle") : t("subscription.cards.includedTitle")} text={t("subscription.cards.includedText")}>
      {cards.map((c) => (
        <Card key={c.name} tone={c.kind} icon={c.kind === "plan" ? <Layers /> : serviceIcon(c.name)} title={c.name} text={c.text ?? (c.kind === "plan" ? t("subscription.cards.planText") : t("subscription.cards.serviceText"))} status={trial ? t("subscription.cards.statusTrial") : t("subscription.cards.statusIncluded")}>
          <Button asChild className="sub-card-button">
            {c.kind === "plan" ? <a href="#detalle">{t("subscription.cards.seeIncluded")}</a> : <Link href={c.key ? fichaPath(c.key) : "/admin/ampliar#cx-mine"}>{t("subscription.cards.seeService")}</Link>}
          </Button>
        </Card>
      ))}
    </Block>
  );
}

function LanguagesCard() {
  const { t } = useI18n();
  const [, navigate] = useLocation();
  const utils = trpc.useUtils();
  const q = trpc.cms.i18nModule.useQuery(undefined, { retry: false, staleTime: 30_000 });
  const activate = trpc.cms.i18nModuleActivate.useMutation({
    onSuccess: async () => {
      await utils.cms.i18nModule.invalidate();
      toast.success(t("subscription.cards.languagesActivated"));
      navigate("/admin/cms/idiomas");
    },
    onError: (e) => toast.error(e.message),
  });
  const m = q.data;
  if (!m) return null;
  const limit = m.maxLocales === null ? t("subscription.cards.languagesNoLimit") : t(m.limitSource === "contract" ? "subscription.cards.languagesContract" : "subscription.cards.languagesPlan", { max: m.maxLocales });
  const usage = m.active ? t("subscription.cards.languagesUsage", { published: m.published, main: localeAutonym(m.defaultLocale) }) : null;
  return (
    <Block id="modulos-incluidos" title={t("subscription.cards.modulesTitle")} text={t("subscription.cards.modulesText")}>
      <Card tone="module" icon={<Languages />} title={t("subscription.cards.languagesTitle")} text={t("subscription.cards.languagesText")} status={m.active ? t("subscription.cards.statusActive") : t("subscription.cards.statusAvailable")} note={[limit, usage].filter(Boolean).join(" ")}>
        {m.active ? (
          <Button asChild className="sub-card-button">
            <Link href="/admin/cms/idiomas">{t("subscription.cards.configure")}</Link>
          </Button>
        ) : (
          <Button type="button" className="sub-card-button" disabled={activate.isPending} onClick={() => activate.mutate()}>
            {t("subscription.cards.activate")}
          </Button>
        )}
      </Card>
    </Block>
  );
}

function ExtensionCards() {
  const { t } = useI18n();
  const utils = trpc.useUtils();
  const languages = trpc.cms.i18nModule.useQuery(undefined, { retry: false, staleTime: 30_000 });
  const requests = trpc.subscription.extraRequests.useQuery(undefined, { retry: false, staleTime: 60_000 });
  const [asking, setAsking] = useState<SubscriptionExtra | null>(null);
  const [message, setMessage] = useState("");
  const send = trpc.subscription.extraRequest.useMutation({
    onSuccess: async () => {
      setAsking(null);
      setMessage("");
      toast.success(t("subscription.cards.requestSent"));
      await utils.subscription.extraRequests.invalidate();
    },
    onError: (e) => toast.error(e.message),
  });
  // Solo la administración pide extras (el mismo permiso que el módulo de idiomas)
  if (!languages.data) return null;
  const pending = (e: SubscriptionExtra) => (requests.data ?? []).some((r) => r.extra === e && (r.status === "received" || r.status === "in_progress"));
  const remaining = languages.data.remaining;
  const title = (e: SubscriptionExtra) => (e === "extra-language" ? t("subscription.cards.extraLanguageTitle") : t("subscription.cards.translationTitle"));
  const button = (e: SubscriptionExtra) => (
    <Button type="button" className="sub-card-button" disabled={pending(e)} onClick={() => setAsking(e)}>
      {pending(e) ? t("subscription.cards.requested") : t("subscription.cards.request")}
    </Button>
  );
  const status = (e: SubscriptionExtra) => (pending(e) ? t("subscription.cards.statusRequested") : t("subscription.cards.statusExtra"));
  return (
    <>
      <Block id="extensiones" title={t("subscription.cards.extensionsTitle")} text={t("subscription.cards.extensionsText")}>
        <Card tone="language" icon={<PlusCircle />} title={title("extra-language")} text={t("subscription.cards.extraLanguageText")} status={status("extra-language")} note={remaining ? t("subscription.cards.stillIncluded", { count: remaining }) : null}>
          {button("extra-language")}
        </Card>
        <Card tone="translation" icon={<FileText />} title={title("translation-service")} text={t("subscription.cards.translationText")} status={status("translation-service")}>
          {button("translation-service")}
        </Card>
      </Block>
      {asking && (
        <Dialog open onOpenChange={(o) => !o && setAsking(null)}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>{t("subscription.cards.dialogTitle", { name: title(asking) })}</DialogTitle>
              <DialogDescription>{t("subscription.cards.dialogText")}</DialogDescription>
            </DialogHeader>
            <label className="space-y-1.5 text-sm">
              <span>{t("subscription.cards.dialogMessage")}</span>
              <Textarea value={message} maxLength={2000} onChange={(e) => setMessage(e.target.value)} />
            </label>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setAsking(null)}>{t("subscription.common.cancel")}</Button>
              <Button type="button" disabled={send.isPending} onClick={() => send.mutate({ extra: asking, ...(message.trim() ? { message: message.trim() } : {}) })}>
                <CheckCircle2 className="mr-1.5 h-4 w-4" aria-hidden="true" />
                {t("subscription.cards.dialogSend")}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}

export function ModuleAndExtensionCards() {
  return (
    <>
      <LanguagesCard />
      <ExtensionCards />
    </>
  );
}
