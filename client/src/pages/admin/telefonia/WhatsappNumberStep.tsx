/**
 * Elephant WhatsApp AI · «Número» durante la activación: «Usar mi número» o «Contratar un número» (+34 con Zadarma). Si la
 * empresa ya tiene un número elegible en Elephant Connect, se muestra ANTES de ofrecer contratar otro. El alta en Zadarma
 * (correo, teléfono de contacto) y la verificación de Meta son pasos distintos y se muestran por separado. El flujo actual de
 * Meta no cambia: «Conectar WhatsApp» solo se habilita cuando el número está activo y apunta a ese flujo.
 */
import { useState } from "react";
import { CheckCircle2, Circle, Hourglass, Loader2, MessageCircle, PhoneIncoming } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { toastError } from "@/lib/errorMessage";
import { MODULE_LABELS, canConnectWhatsapp, eligibleFor } from "@shared/zadarma";
import { AccountPanel } from "./AccountPanel";
import { NumberOrder } from "./NumberOrder";
import { DocGroupStatus, DocsWizard, SimReview } from "./DocsWizard";
import { NumberStatusBadge, Section, SimulatedBanner } from "./telefoniaUi";

type Choice = "own" | "buy";

export function WhatsappNumberStep({ connectStepsId, meta }: { connectStepsId: string; meta?: { done: number; total: number } }) {
  const utils = trpc.useUtils();
  const q = trpc.zadarma.whatsappStep.useQuery(undefined, { retry: false, refetchInterval: 30_000 });
  const overview = trpc.zadarma.overview.useQuery(undefined, { retry: false });
  const [choice, setChoice] = useState<Choice | null>(null);
  const assign = trpc.zadarma.assign.useMutation({ onSuccess: () => void refresh(), onError: (e) => toastError(e) });
  const unassign = trpc.zadarma.unassign.useMutation({ onSuccess: () => void refresh(), onError: (e) => toastError(e) });
  const sync = trpc.zadarma.syncNumbers.useMutation({ onSuccess: () => void refresh(), onError: (e) => toastError(e) });
  const refresh = async () => { await Promise.all([utils.zadarma.whatsappStep.invalidate(), utils.zadarma.overview.invalidate()]); };
  // Sin licencia o con la telefonía apagada, esta pieza no existe para la empresa: el asistente de siempre queda tal cual.
  if (q.isLoading || q.isError || !q.data || !overview.data) return null;
  const d = q.data;
  const acc = overview.data.account;
  const sel = d.selected;
  const mode = choice ?? (sel || d.reuse.ready.length || d.reuse.coming.length ? "buy" : null);
  const metaConnected = !!meta && meta.total > 0 && meta.done === meta.total;
  const goConnect = () => document.getElementById(connectStepsId)?.scrollIntoView({ behavior: "smooth", block: "start" });

  return (
    <Section icon={<PhoneIncoming />} title="Número de WhatsApp" help="Elige el número con el que tu empresa atenderá en WhatsApp. Puedes usar uno que ya tengas o contratar un +34 sin salir de Elephant.">
      <SimulatedBanner mode={d.mode} />
      {!sel && (
        <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label="Número de WhatsApp">
          <button type="button" role="radio" aria-checked={choice === "own"} onClick={() => setChoice("own")} className={`rounded-lg border p-3 text-left text-sm ${choice === "own" ? "border-primary bg-primary/5" : "border-border"}`}>
            <span className="font-medium text-foreground">Usar mi número</span>
            <span className="block text-muted-foreground">Ya tengo un número de WhatsApp Business o un móvil que quiero usar.</span>
          </button>
          <button type="button" role="radio" aria-checked={choice === "buy" || (choice === null && mode === "buy")} onClick={() => setChoice("buy")} className={`rounded-lg border p-3 text-left text-sm ${choice === "buy" || (choice === null && mode === "buy") ? "border-primary bg-primary/5" : "border-border"}`}>
            <span className="font-medium text-foreground">Contratar un número</span>
            <span className="block text-muted-foreground">Un +34 nuevo, contratado y gestionado desde Elephant Connect.</span>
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
          {d.order?.docGroup && d.order.docGroup.state !== "approved" && <DocsWizard directionId={d.order.docGroup.directionId} value={d.order.docGroup.id} onChange={() => undefined} lockedGroupId={d.order.docGroup.id} />}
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
        <div className="space-y-1 rounded-md bg-muted/40 p-3 text-sm text-muted-foreground">
          <p className="font-medium text-foreground">Usarás un número que ya tienes. No se contrata nada.</p>
          <ol className="list-decimal space-y-0.5 pl-5">
            <li>Ten a mano el identificador del número y el de tu cuenta de WhatsApp Business (están en tu app de Meta).</li>
            <li>Más abajo, en «Conectar tu número de WhatsApp Business», guárdalos junto con tu clave de acceso.</li>
            <li>Elephant comprobará el número con Meta y te dirá si falta algo.</li>
          </ol>
        </div>
      ) : mode === "buy" ? (
        <div className="space-y-4">
          {d.order && !sel && (
            <div className="space-y-2 rounded-lg border border-border p-3 text-sm">
              <p className="font-medium text-foreground">Tu pedido: {d.order.e164} <span className="font-normal text-muted-foreground">· {d.order.state === "active" ? "activo" : d.order.state === "uncertain" ? "pendiente de comprobar con Zadarma" : "en trámite"}</span></p>
              {d.order.docGroup ? <DocGroupStatus group={d.order.docGroup} /> : <p className="text-muted-foreground">Este destino no requiere documentación del titular.</p>}
              <Button size="sm" variant="outline" onClick={() => sync.mutate()} disabled={sync.isPending}>{sync.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Comprobar estado</Button>
            </div>
          )}
          {d.reuse.ready.length > 0 && (
            <div className="space-y-2">
              <p className="text-sm font-medium text-foreground">Números de tu empresa que ya puedes usar</p>
              <ul className="space-y-2">
                {d.reuse.ready.map((n) => (
                  <li key={n.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border p-3 text-sm">
                    <span className="font-medium">{n.e164} <span className="font-normal text-muted-foreground">· {n.destination ?? ""}{n.assignments.length ? ` · ya usado en ${n.assignments.map((a) => MODULE_LABELS[a.module]).join(" y ")}` : ""}</span></span>
                    <Button size="sm" onClick={() => assign.mutate({ numberId: n.id, module: "whatsapp", target: null })} disabled={assign.isPending}>Usar este número</Button>
                  </li>
                ))}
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
          {acc.state !== "active" ? <AccountPanel account={acc} onChange={() => void refresh()} /> : (
            <NumberOrder module="whatsapp" closedReason={d.mode === "live" && !acc.realActionsOpen ? "La contratación real de números está cerrada en esta fase." : null} onDone={() => void refresh()} />
          )}
        </div>
      ) : null}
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
