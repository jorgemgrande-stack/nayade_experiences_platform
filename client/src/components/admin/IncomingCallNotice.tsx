/**
 * Aviso visible de llamada entrante, en cualquier sección del panel. Se alimenta de los avisos OFICIALES del proveedor (servidor),
 * no del teléfono web: por eso aparece aunque el teléfono web no esté cargado en esta pestaña, y se retira solo cuando la llamada
 * consta contestada (por quien sea) o terminada. No muestra botones que no puedan actuar: descolgar se hace en el teléfono de la
 * persona. Cuando el teléfono del navegador tiene la llamada, la muestra PhoneDock con sus botones reales (descolgar, rechazar,
 * silenciar) en cualquier pestaña; este aviso solo queda para la llamada que el servidor ve y el navegador no: dice la verdad
 * (no hay teléfono conectado aquí) y ofrece conectarlo en esta pestaña.
 */
import { useState } from "react";
import { Link } from "wouter";
import { PhoneIncoming, X } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { pollInterval } from "@/lib/authAvailability";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/i18n/I18nProvider";
import { claimPhoneHere, usePhone } from "@/pages/admin/telefonia/phoneService";

export function IncomingCallNotice() {
  const { t } = useI18n();
  const phone = usePhone();
  // No se consulta si se comprobó que el esquema de la empresa aún no está preparado (evitaría un error en cada sondeo).
  const schema = trpc.zadarma.phoneSchema.useQuery(undefined, { retry: false, refetchOnWindowFocus: false, staleTime: 60_000 });
  const blocked = schema.data?.checked === true && schema.data.ready === false;
  const q = trpc.zadarma.deskIncoming.useQuery(undefined, { retry: false, // Cada 6 s (antes 3 s): cada pestaña abierta cuenta contra el pool de conexiones. Con 503 se espacia aún más.
    refetchInterval: pollInterval(6000), refetchOnWindowFocus: true, enabled: !blocked });
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const calls = (q.data ?? []).filter((c) => !hidden.has(c.key));
  const first = calls[0];
  // Si el propio teléfono web ya muestra la llamada con sus botones, no se duplica el aviso.
  if (!calls.length || phone.call) return null;
  const browserOk = phone.status === "ready" || phone.status === "loaded" || phone.status === "sound_pending";
  return (
    <div className="pointer-events-none fixed inset-x-0 top-3 z-[2147483002] flex flex-col items-center gap-2 px-3" data-testid="incoming-call-notice">
      {calls.map((c) => (
        <div key={c.key} role="alert" aria-live="assertive" className="pointer-events-auto flex w-full max-w-xl items-start gap-3 rounded-xl border border-success/40 bg-card p-3 text-card-foreground shadow-md">
          <span className="mt-0.5 flex h-9 w-9 shrink-0 animate-pulse items-center justify-center rounded-full bg-success text-background"><PhoneIncoming className="h-4 w-4" aria-hidden="true" /></span>
          <div className="min-w-0 flex-1 text-sm">
            <p className="text-xs font-semibold uppercase tracking-wide text-success">{t("telefoniaPhone.incoming.title")} · {t("telefoniaPhone.incoming.ringingFor", { n: c.ringingFor })}</p>
            <p className="truncate text-base font-semibold">{c.contactName ?? t("telefoniaPhone.incoming.unknown")}</p>
            <p className="truncate text-muted-foreground">{c.from ? `+${c.from.replace(/^\+/, "")}` : "—"}{c.line ? ` · ${t("telefoniaPhone.incoming.line", { line: `+${c.line.replace(/^\+/, "")}` })}` : ""}</p>
            <p className="mt-1 text-xs text-muted-foreground" data-testid="incoming-notice-hint">{browserOk ? t("telefoniaPhone.incoming.hint") : t("telefoniaPhone.live.serverOnlyHint")}</p>
            <div className="mt-2 flex flex-wrap gap-2">
              {c.contactPath && <Button asChild size="sm" variant="outline"><Link href={c.contactPath}>{t("telefoniaPhone.incoming.openContact")}</Link></Button>}
              {!phone.leader && <Button size="sm" onClick={() => void claimPhoneHere()} data-testid="incoming-notice-claim">{t("telefoniaPhone.live.connectHere")}</Button>}
            </div>
          </div>
          <button type="button" onClick={() => setHidden((s) => new Set(s).add(c.key))} aria-label={t("telefoniaPhone.incoming.dismiss")} className="rounded p-1 text-muted-foreground hover:bg-muted"><X className="h-4 w-4" /></button>
        </div>
      ))}
    </div>
  );
}
