/**
 * Elephant WhatsApp AI · «Número» durante la activación: un número ya sincronizado de la cuenta de telefonía o un número
 * propio compatible. Elephant no contrata numeración española: la contrata la empresa en Zadarma y aquí se detecta. Tener un
 * número no significa que WhatsApp esté conectado: la verificación de Meta es un paso aparte. El flujo actual de Meta no
 * cambia: «Conectar WhatsApp» lleva a él.
 */
import { useState } from "react";
import { Link } from "wouter";
import { CheckCircle2, Circle, Hourglass, Loader2, MessageCircle, PhoneIncoming } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { toastError } from "@/lib/errorMessage";
import { MODULE_LABELS, TELEPHONY_SETUP_PATH, canConnectWhatsapp, eligibleFor } from "@shared/zadarma";
import { numberConflicts } from "@shared/zadarmaProcess";
import { Input } from "@/components/ui/input";
import { AccountPanel } from "./AccountPanel";
import { ExternalContract } from "./ExternalContract";
import { DocGroupStatus, DocsWizard, SimReview } from "./DocsWizard";
import { NumberStatusBadge, Section, SimulatedBanner } from "./telefoniaUi";

type Choice = "synced" | "own";

export function WhatsappNumberStep({ connectStepsId, meta }: { connectStepsId: string; meta?: { done: number; total: number } }) {
  const utils = trpc.useUtils();
  const q = trpc.zadarma.whatsappStep.useQuery(undefined, { retry: false, refetchInterval: 30_000 });
  const overview = trpc.zadarma.overview.useQuery(undefined, { retry: false });
  const [choice, setChoice] = useState<Choice | null>(null);
  const [own, setOwn] = useState<string | null>(null);
  const save = trpc.zadarma.saveOnboarding.useMutation({ onSuccess: () => { setOwn(null); void refresh(); }, onError: (e) => toastError(e) });
  const assign = trpc.zadarma.assign.useMutation({ onSuccess: () => void refresh(), onError: (e) => toastError(e) });
  const unassign = trpc.zadarma.unassign.useMutation({ onSuccess: () => void refresh(), onError: (e) => toastError(e) });
  const sync = trpc.zadarma.syncNumbers.useMutation({ onSuccess: () => void refresh(), onError: (e) => toastError(e) });
  const refresh = async () => { await Promise.all([utils.zadarma.whatsappStep.invalidate(), utils.zadarma.overview.invalidate()]); };
  // Sin licencia o con la telefonía apagada, esta pieza no existe para la empresa: el asistente de siempre queda tal cual.
  if (q.isLoading || q.isError || !q.data || !overview.data) return null;
  const d = q.data;
  const acc = overview.data.account;
  const sel = d.selected;
  const mode: Choice = choice ?? (d.compatibleNumber && !sel ? "own" : "synced");
  const ownValue = own ?? d.compatibleNumber ?? "";
  const metaConnected = !!meta && meta.total > 0 && meta.done === meta.total;
  const goConnect = () => document.getElementById(connectStepsId)?.scrollIntoView({ behavior: "smooth", block: "start" });

  return (
    <Section icon={<PhoneIncoming />} title="Número de WhatsApp" help="Elige el número con el que tu empresa atenderá en WhatsApp: uno de tu cuenta de telefonía o un número propio compatible.">
      <SimulatedBanner mode={d.mode} />
      {!sel && (
        <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label="Número de WhatsApp">
          <button type="button" role="radio" aria-checked={mode === "synced"} onClick={() => setChoice("synced")} className={`rounded-lg border p-3 text-left text-sm ${mode === "synced" ? "border-primary bg-primary/5" : "border-border"}`}>
            <span className="font-medium text-foreground">Número de mi cuenta de telefonía</span>
            <span className="block text-muted-foreground">Uno ya contratado en Zadarma y detectado por Elephant.</span>
          </button>
          <button type="button" role="radio" aria-checked={mode === "own"} onClick={() => setChoice("own")} className={`rounded-lg border p-3 text-left text-sm ${mode === "own" ? "border-primary bg-primary/5" : "border-border"}`}>
            <span className="font-medium text-foreground">Mi propio número compatible</span>
            <span className="block text-muted-foreground">Un móvil o fijo que ya tienes y puede recibir el código de Meta.</span>
          </button>
        </div>
      )}

      {sel ? (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border p-3">
            <div><p className="text-base font-semibold text-foreground">{sel.e164}</p><p className="text-sm text-muted-foreground">{sel.destination ?? ""}</p></div>
            <NumberStatusBadge status={sel.status} />
          </div>
          {d.mode === "simulated" && d.order?.docGroup && d.order.docGroup.state !== "approved" && <SimReview groupId={d.order.docGroup.id} />}
          {/* La documentación solo se recoge para países contratables desde Elephant; nunca para España. */}
          {d.order?.docGroup && d.order.docGroup.state !== "approved" && d.orderingCountries.includes(d.order.country) && <DocsWizard country={d.order.country} directionId={d.order.docGroup.directionId} value={d.order.docGroup.id} onChange={() => undefined} lockedGroupId={d.order.docGroup.id} />}
          {/* Dos estados distintos: el número ya es de WhatsApp AI (asignado) y WhatsApp ya funciona con Meta (conectado) */}
          <dl className="grid gap-2 text-sm sm:grid-cols-2">
            <div className="rounded-lg border border-border p-3">
              <dt className="text-xs uppercase text-muted-foreground">Número asignado</dt>
              <dd className="font-medium text-success"><span aria-hidden="true">✓ </span>Sí: {sel.e164} está reservado para WhatsApp AI{sel.status === "active" ? "" : " (el número aún está en trámite en Zadarma)"}</dd>
            </div>
            <div className="rounded-lg border border-border p-3">
              <dt className="text-xs uppercase text-muted-foreground">WhatsApp conectado</dt>
              <dd className={metaConnected ? "font-medium text-success" : "font-medium text-warning"}>{metaConnected ? "✓ Sí: Meta ha verificado el número" : `○ No todavía: la activación en Meta es un paso aparte${meta ? ` (${meta.done} de ${meta.total} pasos verificados)` : ""}`}</dd>
            </div>
          </dl>
          <ol className="space-y-2 text-sm">
            <Step done={acc.state === "active"} title="Cuenta de telefonía" detail={acc.state === "active" ? "Correo confirmado y cuenta activa." : "Falta confirmar el correo de Zadarma (código o enlace)."} />
            <Step done={sel.status === "active"} waiting={sel.status !== "active"} title="Número en Zadarma" detail={sel.status === "active" ? "Activo." : sel.status === "docs_pending" ? "Faltan los documentos del titular." : "Zadarma lo está tramitando: puede quedar reservado o pendiente de activación."} />
            <Step done={metaConnected} waiting={!metaConnected && !canConnectWhatsapp(sel)} title="Activación en Meta" detail={metaConnected ? "Conectado: Meta ha verificado el número." : canConnectWhatsapp(sel) ? "Pendiente: el número ya puede recibir el código de Meta. Pulsa «Conectar WhatsApp» y sigue los pasos de más abajo." : "Se habilita cuando el número esté activo y pueda recibir el código."} />
          </ol>
          {!canConnectWhatsapp(sel) && !eligibleFor("whatsapp", sel).ok && <p className="text-sm text-muted-foreground">{(eligibleFor("whatsapp", sel) as { reason: string }).reason}</p>}
          <div className="flex flex-wrap gap-2">
            <Button disabled={!canConnectWhatsapp(sel)} onClick={goConnect}><MessageCircle className="mr-2 h-4 w-4" />Conectar WhatsApp</Button>
            <Button variant="outline" onClick={() => sync.mutate()} disabled={sync.isPending}>{sync.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Comprobar estado</Button>
            <Button variant="ghost" onClick={() => unassign.mutate({ numberId: sel.id, module: "whatsapp" })} disabled={unassign.isPending}>Elegir otro número</Button>
          </div>
          <p className="text-xs text-muted-foreground">Quitar el número de WhatsApp no lo da de baja: sigue siendo de tu empresa para los demás módulos.</p>
        </div>
      ) : mode === "own" ? (
        <div className="space-y-3 rounded-md bg-muted/40 p-3 text-sm text-muted-foreground">
          <p className="font-medium text-foreground">Usarás un número que ya tienes. No se contrata nada.</p>
          <div className="flex flex-wrap items-end gap-2">
            <label className="min-w-[14rem] flex-1 space-y-1"><span className="block font-medium text-foreground">Tu número, con prefijo</span><Input value={ownValue} onChange={(e) => setOwn(e.target.value)} placeholder="+34600111222" maxLength={30} inputMode="tel" /></label>
            <Button size="sm" onClick={() => save.mutate({ compatibleNumber: ownValue.trim() || null })} disabled={save.isPending || own === null}>{save.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Guardar número</Button>
          </div>
          {d.compatibleNumber && <p role="status" className="rounded-md border border-border p-2 text-foreground">{d.compatibleNumber}: {metaConnected ? "verificado por Meta." : "pendiente de verificación en Meta. Guardar el número no conecta WhatsApp."}</p>}
          <ol className="list-decimal space-y-0.5 pl-5">
            <li>Ten a mano el identificador del número y el de tu cuenta de WhatsApp Business (están en tu app de Meta).</li>
            <li>Más abajo, en «Conectar tu número de WhatsApp Business», guárdalos junto con tu clave de acceso.</li>
            <li>Elephant comprobará el número con Meta y te dirá si falta algo. La aprobación la decide Meta.</li>
          </ol>
          <Button size="sm" variant="outline" onClick={goConnect}><MessageCircle className="mr-2 h-4 w-4" />Ir a la conexión con Meta</Button>
        </div>
      ) : (
        <div className="space-y-4">
          {d.order && (
            <div className="space-y-2 rounded-lg border border-border p-3 text-sm">
              <p className="font-medium text-foreground">Tu pedido: {d.order.e164} <span className="font-normal text-muted-foreground">· {d.order.state === "active" ? "activo" : d.order.state === "uncertain" ? "pendiente de comprobar con Zadarma" : "en trámite"}</span></p>
              {d.order.docGroup && <DocGroupStatus group={d.order.docGroup} />}
            </div>
          )}
          {d.reuse.ready.length > 0 && (
            <div className="space-y-2">
              <p className="text-sm font-medium text-foreground">Números de tu empresa que ya puedes usar</p>
              <ul className="space-y-2">
                {d.reuse.ready.map((n) => {
                  const conflicts = numberConflicts([...n.assignments.map((a) => a.module), "whatsapp"]);
                  return (
                    <li key={n.id} className="space-y-1 rounded-lg border border-border p-3 text-sm">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-medium">{n.e164} <span className="font-normal text-muted-foreground">· {n.destination ?? ""}{n.assignments.length ? ` · ya usado en ${n.assignments.map((a) => MODULE_LABELS[a.module]).join(" y ")}` : ""}</span></span>
                        <Button size="sm" onClick={() => assign.mutate({ numberId: n.id, module: "whatsapp", target: null })} disabled={assign.isPending}>Usar este número</Button>
                      </div>
                      {conflicts.map((c) => <p key={c.message} className="text-xs text-warning">{c.message}</p>)}
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
          {d.reuse.coming.length > 0 && (
            <div className="space-y-2">
              <p className="text-sm font-medium text-foreground">En trámite</p>
              <ul className="space-y-2">
                {d.reuse.coming.map((n) => (
                  <li key={n.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border p-3 text-sm"><span>{n.e164}</span><span className="flex items-center gap-2"><NumberStatusBadge status={n.status} /><Button size="sm" variant="outline" onClick={() => assign.mutate({ numberId: n.id, module: "whatsapp", target: null })}>Reservar para WhatsApp</Button></span></li>
                ))}
              </ul>
            </div>
          )}
          {acc.state !== "active" ? <AccountPanel account={acc} modalities={overview.data.modalities} onChange={() => void refresh()} /> : (
            <ExternalContract simulated={d.mode === "simulated"} onChange={() => void refresh()} />
          )}
          <Button asChild size="sm" variant="ghost"><Link href={TELEPHONY_SETUP_PATH}>Abrir el asistente de telefonía</Link></Button>
        </div>
      )}
    </Section>
  );
}

function Step({ done, waiting, title, detail }: { done: boolean; waiting?: boolean; title: string; detail: string }) {
  return (
    <li className="flex items-start gap-2">
      {done ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-hidden="true" /> : waiting ? <Hourglass className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" /> : <Circle className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />}
      <span><span className="font-medium text-foreground">{title}.</span> <span className="text-muted-foreground">{detail}</span></span>
    </li>
  );
}
