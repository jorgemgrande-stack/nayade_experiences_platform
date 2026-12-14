/**
 * Bajas por autorizar (CRM central, `/cp/v1/cancellation-requests`). Cualquier administrador de una empresa pide la baja
 * desde su panel (commerce/subscriptionRequests.ts); solo un operador de Big Elephant la autoriza, la tramita a mano o la
 * rechaza. Sin tablas nuevas: la solicitud es la oportunidad del CRM que ya se creaba, con su misma referencia.
 *
 *  - Autorizar: programa el fin al cierre del periodo pagado en el sistema de cobros. Sin reembolso ni borrado.
 *  - Tramitada a mano: para contratos que no se cobran en Stripe o que no admiten la baja automática (nota obligatoria).
 *  - Rechazar: la suscripción sigue igual (motivo obligatorio).
 */
import express, { type NextFunction, type Request, type Response, type Router } from "express";
import { z } from "zod";
import { getAuth, requireScope } from "../controlPlane/auth";
import { opsLog } from "../_core/ops/log";
import type { CrmService } from "../crm/service";
import type { CrmStore } from "../crm/store";
import type { Opportunity } from "../crm/types";
import { cancellationTitle, isOpenStage, managementReference, statusOf } from "./subscriptionRequests";
import { MANAGEMENT_ORIGIN } from "../../shared/subscriptionManagement";

export interface CancellationRequestRow {
  id: number;
  reference: string;
  status: ReturnType<typeof statusOf>;
  companyId: number;
  companyName: string;
  tenantId: string | null;
  createdAt: number;
  closedAt: number | null;
  /** Solicitud original: quién la pide, contrato, plan y mensaje. */
  detail: string;
}

export interface CancellationAuthorizationDeps {
  crm: Pick<CrmService, "moveStage" | "log" | "timeline">;
  store: Pick<CrmStore, "list" | "get">;
  /** Programa la baja en el sistema de cobros. null: este entorno no puede (se tramita a mano). */
  cancel: null | ((tenantId: string, reason: string, opts: { idempotencyKey: string; actor: string }) => Promise<{ cancelAt: number | null; periodEnd: number | null }>);
}

export const decisionBody = z.object({ action: z.enum(["authorize", "manual", "reject"]), note: z.string().trim().max(1000).optional() }).strict();

class DecisionError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

async function rowOf(d: CancellationAuthorizationDeps, o: Opportunity): Promise<CancellationRequestRow> {
  const company = (await d.store.get("companies", o.companyId)) as { name?: string; tenantId?: string | null } | null;
  const notes = await d.crm.timeline("opportunity", o.id);
  return {
    id: o.id,
    reference: managementReference(o.id),
    status: statusOf(o.stage),
    companyId: o.companyId,
    companyName: company?.name ?? `Empresa ${o.companyId}`,
    tenantId: company?.tenantId ?? null,
    createdAt: o.createdAt,
    closedAt: o.closedAt ?? null,
    // La solicitud tal como llegó: la primera nota escrita desde el panel (el historial va de la más reciente a la más antigua)
    detail: [...notes].reverse().find((n) => n.kind === "note" && n.summary.includes(MANAGEMENT_ORIGIN))?.summary ?? "",
  };
}

async function cancellationsOf(d: CancellationAuthorizationDeps): Promise<Opportunity[]> {
  const all = await d.store.list("opportunities", {}, { desc: true, limit: 2000 });
  return all.filter((o) => o.title === cancellationTitle());
}

export async function listCancellationRequests(d: CancellationAuthorizationDeps): Promise<{ pending: number; automatic: boolean; requests: CancellationRequestRow[] }> {
  const all = await cancellationsOf(d);
  return { pending: all.filter((o) => isOpenStage(o.stage)).length, automatic: !!d.cancel, requests: await Promise.all(all.slice(0, 200).map((o) => rowOf(d, o))) };
}

export async function decideCancellation(d: CancellationAuthorizationDeps, id: number, b: z.infer<typeof decisionBody>, actor: string): Promise<CancellationRequestRow> {
  const o = (await cancellationsOf(d)).find((x) => x.id === id);
  if (!o) throw new DecisionError(404, "not_found", "No existe esa solicitud de baja");
  if (!isOpenStage(o.stage)) throw new DecisionError(409, "invalid_state", "Esta solicitud ya está resuelta");
  const note = b.note?.trim() ?? "";
  if (b.action !== "authorize" && !note) throw new DecisionError(400, "note_required", b.action === "reject" ? "Indica el motivo del rechazo" : "Indica cómo se ha tramitado");
  let done = "";
  if (b.action === "authorize") {
    if (!d.cancel) throw new DecisionError(409, "manual_only", "En este entorno la baja no se puede programar en el sistema de cobros: tramítala a mano");
    const company = (await d.store.get("companies", o.companyId)) as { tenantId?: string | null } | null;
    if (!company?.tenantId) throw new DecisionError(409, "manual_only", "La empresa no tiene plataforma vinculada: tramítala a mano");
    const r = await d.cancel(company.tenantId, note, { idempotencyKey: `baja-autorizada-${String(o.id).padStart(8, "0")}`, actor });
    const end = r.cancelAt ?? r.periodEnd;
    done = `Baja autorizada: el servicio termina ${end ? `el ${new Date(end).toISOString().slice(0, 10)}` : "al final del periodo pagado"}.`;
  } else if (b.action === "manual") done = "Baja tramitada a mano.";

  if (b.action === "reject") await d.crm.moveStage(o.id, "lost", actor, { lostReason: note });
  else {
    // El embudo solo admite «ganada» desde propuesta o negociación
    if (o.stage !== "proposal" && o.stage !== "negotiation") await d.crm.moveStage(o.id, "negotiation", actor);
    await d.crm.moveStage(o.id, "won", actor);
    await d.crm.log("opportunity", o.id, "note", `${done}${note ? ` Nota: ${note}` : ""}`, actor);
  }
  opsLog("info", "Commerce", "cancellation_decided", { requestId: o.id, action: b.action });
  return rowOf(d, (await d.store.get("opportunities", o.id)) as Opportunity);
}

export function createCancellationAuthorizationsRouter(d: CancellationAuthorizationDeps): Router {
  const r = express.Router();
  const fail = (res: Response, e: unknown) => {
    const x = e as { status?: number; code?: string; message?: string; name?: string };
    if (e instanceof DecisionError) return void res.status(e.status).json({ error: e.code, message: e.message });
    // El sistema de cobros explica por qué no puede: se enseña al operador para que la tramite a mano
    if (x?.name === "SelfServiceSubscriptionError") return void res.status(409).json({ error: x.code ?? "unavailable", message: x.message });
    opsLog("error", "Commerce", "cancellation_decision_failed", { error: e instanceof Error ? e.name : "error" });
    res.status(500).json({ error: "internal_error", message: "Error interno" });
  };
  r.get("/", requireScope("orders:read"), (_req: Request, res: Response, _next: NextFunction) => {
    res.setHeader("Cache-Control", "no-store");
    listCancellationRequests(d).then((x) => void res.json(x)).catch((e) => fail(res, e));
  });
  r.post("/:id/decision", requireScope("orders:approve"), (req: Request, res: Response) => {
    const id = z.coerce.number().int().positive().safeParse(req.params.id);
    const b = decisionBody.safeParse(req.body ?? {});
    if (!id.success || !b.success) return void res.status(400).json({ error: "invalid_request" });
    const a = getAuth(req)!.actor;
    decideCancellation(d, id.data, b.data, `${a.type}:${a.id}`.slice(0, 100))
      .then((request) => void res.json({ request }))
      .catch((e) => fail(res, e));
  });
  return r;
}
