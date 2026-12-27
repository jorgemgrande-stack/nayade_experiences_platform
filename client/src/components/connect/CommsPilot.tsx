/**
 * Elephant Connect · comunicaciones con número de teléfono (12/12/2026).
 *
 *  - `PilotCards`: Elephant Centralita y Elephant SMS en «Amplía tu empresa» como «En piloto». No son productos del
 *    catálogo (no tienen precio ni compra): enlazan a su vista simulada si la empresa tiene Elephant Voice y la
 *    telefonía activada; si no, llevan a la ficha de Elephant Phone, de la que son funciones. Solo se muestran mientras
 *    el catálogo no trae esa ficha (no duplican el producto).
 *  - `NumberOptions`: en las fichas de WhatsApp AI y Voice, cómo conseguir el número. WhatsApp AI solo ofrece «Usar mi
 *    número» (Elephant no compra ni reserva números +34 para WhatsApp); Voice y Phone mantienen además «Conseguir un número
 *    nuevo», en piloto. Para quien ya tiene el módulo, la conexión con Meta.
 *
 * El estado y los botones salen de las licencias reales de la empresa (`usePanelSubscription`) y del estado de la
 * telefonía (`zadarma.status`); nunca se concede nada desde aquí.
 */
import { Link } from "wouter";
import { CheckCircle2, Circle, FlaskConical, Hash, MessageSquareText, PhoneCall } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { usePanelSubscription } from "@/hooks/usePanelSubscription";
import { Button } from "@/components/ui/button";
import { NUMBERS_PATH, TELEPHONY_SETUP_PATH } from "@shared/zadarma";
import { PHONE_INCLUDES, PILOT_MODULES, VOICE_INCLUDES, numberOptionsCopy, pilotAction } from "@shared/connectPilot";
import { panelTextNow as px } from "@/i18n/usePanelText";
import { fichaPath } from "./LockedFeature";
import { NUMBER_COPY, RECEPTION_KEY, VOICE_KEY, WHATSAPP_KEY, commsText } from "@shared/connectComms";
import { useI18n } from "@/i18n/I18nProvider";

const WHATSAPP_PATH = "/admin/atencion-comercial/whatsapp-business";
const ICONS = { centralita: PhoneCall, sms: MessageSquareText } as const;

function usePilotSituation() {
  const sub = usePanelSubscription();
  const status = trpc.zadarma.status.useQuery(undefined, { retry: false, staleTime: 120_000 });
  return { hasVoice: sub.can("phone") || sub.can("voice-ai"), hasWhatsapp: sub.can("whatsapp-ai"), telephonyOn: status.data?.enabled === true };
}

export function PilotCards() {
  const s = usePilotSituation();
  return (
    <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,19rem),1fr))] gap-5" aria-label={px("Módulos en piloto")} data-testid="pilot-cards">
      {PILOT_MODULES.map((m) => {
        const a = pilotAction(m, { ...s, fichaPublished: false }, fichaPath); // PilotCards solo se muestra cuando la ficha de Phone no está en el catálogo
        const Icon = ICONS[m.id];
        return (
          <li key={m.id}>
            <article data-pilot-card={m.id} className="flex h-full flex-col gap-3 rounded-2xl border border-dashed border-border bg-card p-4 sm:p-5">
              <div className="flex items-start justify-between gap-2">
                <span aria-hidden="true" className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-primary/10 text-primary">
                  <Icon className="h-5 w-5" />
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-full border border-border px-2.5 py-1 text-xs font-semibold text-foreground" data-pilot-state>
                  <FlaskConical className="h-3.5 w-3.5" aria-hidden="true" /> {px("En piloto")}
                </span>
              </div>
              <h3 className="break-words text-lg font-bold leading-tight text-foreground">{px(m.name)}</h3>
              <p className="text-sm text-muted-foreground">{px(m.lead)}</p>
              <ul className="space-y-1 text-sm text-muted-foreground">
                {m.can.map((c) => (
                  <li key={c} className="flex gap-2">
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                    <span>{px(c)}</span>
                  </li>
                ))}
              </ul>
              <p className="text-xs text-muted-foreground">{px(a.note)}</p>
              <p className="text-xs text-muted-foreground">{px("Sin precio publicado mientras esté en piloto.")}</p>
              <div className="mt-auto pt-1">
                <Button asChild size="sm" className="h-auto min-h-10 rounded-xl py-2 font-semibold">
                  <Link href={a.href}>
                    {px(a.label)}
                    <span className="sr-only"> · {m.name}</span>
                  </Link>
                </Button>
              </div>
            </article>
          </li>
        );
      })}
    </ul>
  );
}

export { PHONE_INCLUDES, VOICE_INCLUDES };
export function PhoneIncludes() {
  return (
    <section aria-labelledby="cx-incluye-phone" className="space-y-3 rounded-2xl border border-border bg-card p-4 sm:p-5" data-testid="phone-includes">
      <h2 id="cx-incluye-phone" className="flex items-center gap-2 text-lg font-semibold text-foreground">
        <PhoneCall className="h-5 w-5 text-primary" aria-hidden="true" /> {px("Qué incluye la telefonía de Elephant Voice")}
      </h2>
      <p className="text-sm text-muted-foreground">{px("Telefonía convencional, sin inteligencia artificial. Elephant Voice la incluye. Hoy se prueba en simulación: no opera con el proveedor real hasta su autorización.")}</p>
      <ul className="grid gap-3 sm:grid-cols-2">
        {PHONE_INCLUDES.map((x) => (
          <li key={x.title} className="rounded-xl border border-border p-3 text-sm" data-phone-feature={x.status}>
            <p className="font-medium text-foreground">{px(x.title)} <span className="ml-1 rounded-full bg-muted px-2 py-0.5 text-xs font-normal text-muted-foreground">{px(x.status === "simulated" ? "En simulación" : "Previsto")}</span></p>
            <p className="text-muted-foreground">{px(x.text)}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function VoiceIncludes() {
  return (
    <section aria-labelledby="cx-incluye" className="space-y-3 rounded-2xl border border-border bg-card p-4 sm:p-5" data-testid="voice-includes">
      <h2 id="cx-incluye" className="flex items-center gap-2 text-lg font-semibold text-foreground">
        <PhoneCall className="h-5 w-5 text-primary" aria-hidden="true" /> {px("Qué incluye Elephant Voice")}
      </h2>
      <ul className="grid gap-3 sm:grid-cols-2">
        {VOICE_INCLUDES.map((x) => (
          <li key={x.title} className="rounded-xl border border-border p-3 text-sm">
            <p className="font-medium text-foreground">{px(x.title)}</p>
            <p className="text-muted-foreground">{px(x.text)}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Fichas de Elephant WhatsApp AI y Elephant Voice: cómo conseguir el número y, si ya está contratado, en qué punto va. */
export function NumberOptions({ productKey }: { productKey: string }) {
  const s = usePilotSituation();
  const { locale } = useI18n();
  const c = (es: string) => commsText(es, locale);
  // Textos de la familia Comunicaciones (shared/connectComms.ts): cada ficha habla de su propio producto
  const base = numberOptionsCopy(productKey === VOICE_KEY ? "connect-phone" : productKey);
  const copy =
    productKey === VOICE_KEY ? { ...base, title: NUMBER_COPY.voiceTitle, own: NUMBER_COPY.voiceOwn }
    : productKey === RECEPTION_KEY ? { ...base, title: NUMBER_COPY.receptionTitle, own: NUMBER_COPY.receptionOwn, manage: "Ver la puesta en marcha" }
    : base;
  const isWhatsapp = productKey === WHATSAPP_KEY;
  const isReception = productKey === RECEPTION_KEY;
  const has = isWhatsapp ? s.hasWhatsapp : isReception ? false : s.hasVoice;
  const meta = trpc.whatsappCloud.status.useQuery(undefined, { enabled: isWhatsapp && has, retry: false });
  const metaConnected = meta.data?.stage === "connected";
  const managePath = isWhatsapp ? WHATSAPP_PATH : NUMBERS_PATH;
  return (
    <section aria-labelledby="cx-numero" className="space-y-3 rounded-2xl border border-border bg-card p-4 sm:p-5" data-testid="number-options">
      <h2 id="cx-numero" className="flex items-center gap-2 text-lg font-semibold text-foreground">
        <Hash className="h-5 w-5 text-primary" aria-hidden="true" /> {px(copy.title.startsWith("Los números de tu centralita") || copy.title.startsWith("El teléfono de tu") ? c(copy.title) : copy.title)}
      </h2>
      <div className={isWhatsapp || isReception ? "grid gap-3" : "grid gap-3 sm:grid-cols-2"}>
        {!isWhatsapp && !isReception && (
        <div className="rounded-xl border border-border p-3 text-sm">
          <p className="font-medium text-foreground">{px("Conseguir un número nuevo")}</p>
          <p className="text-muted-foreground">{c(NUMBER_COPY.voiceNew)}</p>
        </div>
        )}
        <div className="rounded-xl border border-border p-3 text-sm">
          <p className="font-medium text-foreground">{px("Usar mi número")}</p>
          <p className="text-muted-foreground">{px(copy.own === NUMBER_COPY.voiceOwn || copy.own === NUMBER_COPY.receptionOwn ? c(copy.own) : copy.own)}</p>
        </div>
      </div>
      {has && (
        <>
          {isWhatsapp && (
            <dl className="grid gap-2 text-sm">
              <div className="rounded-xl border border-border p-3">
                <dt className="text-muted-foreground">{px("WhatsApp conectado")}</dt>
                <dd className="mt-0.5 flex items-center gap-1.5 font-medium text-foreground">
                  {metaConnected ? <CheckCircle2 className="h-4 w-4 text-emerald-600" aria-hidden="true" /> : <Circle className="h-4 w-4 text-muted-foreground" aria-hidden="true" />}
                  {metaConnected ? px("Sí") : px("No todavía: la activación en Meta es un paso aparte")}
                </dd>
              </div>
            </dl>
          )}
          {s.telephonyOn && (
            <Button asChild size="sm" className="mr-2 rounded-xl">
              <Link href={TELEPHONY_SETUP_PATH}>{px("Abrir el asistente de telefonía")}</Link>
            </Button>
          )}
          <Button asChild size="sm" variant="outline" className="rounded-xl">
            <Link href={managePath}>{px(copy.manage)}</Link>
          </Button>
        </>
      )}
    </section>
  );
}
