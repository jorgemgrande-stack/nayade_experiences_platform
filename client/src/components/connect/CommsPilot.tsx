/**
 * Elephant Connect · comunicaciones con número de teléfono (12/12/2026).
 *
 *  - `PilotCards`: Elephant Centralita y Elephant SMS en «Amplía tu empresa» como «En piloto». No son productos del
 *    catálogo (no tienen precio ni compra): enlazan a su vista simulada si la empresa tiene Elephant Voice y la
 *    telefonía activada; si no, llevan a la ficha de Elephant Phone, de la que son funciones. Solo se muestran mientras
 *    el catálogo no trae esa ficha (no duplican el producto).
 *  - `NumberOptions`: en las fichas de WhatsApp AI y Voice, cómo conseguir el número («Conseguir un número nuevo» o «Usar mi
 *    número») y, para quien ya tiene el módulo, el estado por separado: «Número asignado» y conexión con Meta.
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
import { PILOT_MODULES, pilotAction } from "@shared/connectPilot";
import { panelTextNow as px } from "@/i18n/usePanelText";
import { fichaPath } from "./LockedFeature";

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
        const a = pilotAction(m, s, fichaPath);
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

/**
 * Elephant Phone: qué funciona hoy y qué no, honesto. «Simulado» = probado solo contra un proveedor simulado; «Previsto» =
 * sin desarrollar. Ninguna de las dos se presenta como operativa contra el proveedor real.
 */
export const PHONE_INCLUDES: ReadonlyArray<{ title: string; text: string; status: "simulated" | "planned" }> = [
  { title: "Gestión de numeración", text: "Consulta el catálogo, conecta tu cuenta, sincroniza tus números y asígnalos a cada servicio compatible.", status: "simulated" },
  { title: "Centralita virtual y extensiones", text: "Extensiones, grupo de atención, saludo y destino si nadie contesta.", status: "simulated" },
  { title: "SMS", text: "Envío y bandeja de respuestas, cuando el proveedor y el número lo permiten.", status: "simulated" },
  { title: "Diagnóstico de conexión", text: "Qué responde, qué falta configurar y desde cuándo se comprobó.", status: "simulated" },
  { title: "Horarios, desvíos y grupos de llamadas", text: "Horarios de atención y reglas de desvío más allá del grupo básico.", status: "planned" },
  { title: "Locuciones y menús IVR", text: "Mensajes de bienvenida y menús de opciones.", status: "planned" },
  { title: "Buzón de voz", text: "Mensajes dejados fuera de horario.", status: "planned" },
  { title: "Historial y estadísticas de llamadas", text: "Registro de llamadas y estadísticas.", status: "planned" },
];
export function PhoneIncludes() {
  return (
    <section aria-labelledby="cx-incluye-phone" className="space-y-3 rounded-2xl border border-border bg-card p-4 sm:p-5" data-testid="phone-includes">
      <h2 id="cx-incluye-phone" className="flex items-center gap-2 text-lg font-semibold text-foreground">
        <PhoneCall className="h-5 w-5 text-primary" aria-hidden="true" /> {px("Qué incluye Elephant Phone")}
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

/** Qué incluye Elephant Voice, a simple vista: el cliente debe ver que la telefonía va dentro, no solo el agente de voz. */
export const VOICE_INCLUDES: ReadonlyArray<{ title: string; text: string }> = [
  { title: "Elephant Phone (telefonía)", text: "Incluye toda la telefonía convencional de Elephant Phone: llamadas con tu cuenta de telefonía; el consumo lo pagas directamente al proveedor." },
  { title: "Centralita virtual", text: "Extensiones, grupos, saludo, horarios y qué hacer si nadie contesta." },
  { title: "Numeración", text: "Consulta el catálogo, usa tu número y asígnalo a cada servicio compatible." },
  { title: "Agente de voz con IA", text: "Atiende llamadas, resuelve dudas y transfiere a una persona. Se configura aparte y se puede dejar para después." },
];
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
  const isWhatsapp = productKey === "connect-whatsapp-ai";
  const has = isWhatsapp ? s.hasWhatsapp : s.hasVoice;
  const step = trpc.zadarma.whatsappStep.useQuery(undefined, { enabled: isWhatsapp && has && s.telephonyOn, retry: false });
  const meta = trpc.whatsappCloud.status.useQuery(undefined, { enabled: isWhatsapp && has, retry: false });
  const assigned = step.data?.selected?.e164 ?? null;
  const metaConnected = meta.data?.stage === "connected";
  const managePath = isWhatsapp ? WHATSAPP_PATH : NUMBERS_PATH;
  return (
    <section aria-labelledby="cx-numero" className="space-y-3 rounded-2xl border border-border bg-card p-4 sm:p-5" data-testid="number-options">
      <h2 id="cx-numero" className="flex items-center gap-2 text-lg font-semibold text-foreground">
        <Hash className="h-5 w-5 text-primary" aria-hidden="true" /> {px(isWhatsapp ? "El número de WhatsApp" : "El número de tu agente de voz")}
      </h2>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="rounded-xl border border-border p-3 text-sm">
          <p className="font-medium text-foreground">{px("Conseguir un número nuevo")}</p>
          <p className="text-muted-foreground">{px("Si es un +34, lo contratas tú en Zadarma y queda a tu nombre; Elephant lo detecta y lo configura. Está en piloto, en simulación.")}</p>
        </div>
        <div className="rounded-xl border border-border p-3 text-sm">
          <p className="font-medium text-foreground">{px("Usar mi número")}</p>
          <p className="text-muted-foreground">{px(isWhatsapp ? "Un número de WhatsApp Business o un móvil que ya tienes. La conexión con Meta es un paso aparte." : "Un número que ya tienes y que quieres que atienda tu agente de voz.")}</p>
        </div>
      </div>
      {has && (
        <>
          {isWhatsapp && (
            <dl className="grid gap-2 text-sm sm:grid-cols-2">
              <div className="rounded-xl border border-border p-3">
                <dt className="text-muted-foreground">{px("Número asignado")}</dt>
                <dd className="mt-0.5 flex items-center gap-1.5 font-medium text-foreground">
                  {assigned ? <CheckCircle2 className="h-4 w-4 text-emerald-600" aria-hidden="true" /> : <Circle className="h-4 w-4 text-muted-foreground" aria-hidden="true" />}
                  {assigned ?? px("Todavía ninguno")}
                </dd>
              </div>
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
            <Link href={managePath}>{px(isWhatsapp ? "Elegir o cambiar el número" : "Ver mis números")}</Link>
          </Button>
        </>
      )}
    </section>
  );
}
