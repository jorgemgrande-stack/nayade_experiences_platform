/**
 * Soporte de la empresa: cómo se PRESENTA una incidencia (estado real, última respuesta pública y siguiente acción).
 *
 * Regla de fondo: nunca se deduce una obligación solo por quién escribió el último mensaje.
 *  - «Le toca a la empresa» solo cuando el equipo lo ha marcado así (estado «esperando al cliente») y la empresa aún no ha contestado.
 *  - «Le toca al equipo» solo cuando nadie del equipo ha respondido todavía, o cuando la empresa ha escrito el último mensaje
 *    público en una incidencia activa (abierta, en curso o esperando al cliente).
 *  - Si el equipo respondió y no marcó «esperando al cliente», no se afirma ninguna obligación: se dice que hay respuesta
 *    y que se puede contestar.
 * «Recibida» queda reservada al inicio: estado abierto y ninguna actuación del equipo.
 * Sin datos de servidor adicionales: se calcula con el estado y el historial público que ya ve la empresa.
 */
export type SupportTicketStatus = "open" | "in_progress" | "waiting_customer" | "resolved" | "closed";
export type SupportStage = "received" | "open" | "in_progress" | "awaiting_customer" | "awaiting_team" | "reopened" | "resolved" | "closed";
/** De quién es el siguiente paso, solo cuando consta. `none`: no se afirma ninguna obligación. */
export type SupportTurn = "customer" | "team" | "none";
export type SupportNextAction = "team_review" | "team_review_reopened" | "team_pending" | "team_replied" | "your_reply" | "team_after_reply" | "resolved" | "closed";

export interface PresentationInput {
  status: SupportTicketStatus;
  /** Autor del último mensaje público (la alta cuenta como mensaje de la empresa). */
  lastPublicBy: "customer" | "team" | null;
  /** Alguien del equipo ha respondido o cambiado el estado alguna vez. */
  teamActed: boolean;
  /** La empresa la reabrió tras resolverla y el equipo aún no ha vuelto a actuar. */
  reopened?: boolean;
}

export interface Presentation {
  stage: SupportStage;
  turn: SupportTurn;
  next: SupportNextAction;
}

export function presentTicket(i: PresentationInput): Presentation {
  if (i.status === "closed") return { stage: "closed", turn: "none", next: "closed" };
  if (i.status === "resolved") return { stage: "resolved", turn: "none", next: "resolved" };
  if (i.status === "waiting_customer") {
    // Solo aquí consta que el equipo espera a la empresa; si la empresa ya contestó, el turno vuelve al equipo
    return i.lastPublicBy === "customer"
      ? { stage: "awaiting_team", turn: "team", next: "team_after_reply" }
      : { stage: "awaiting_customer", turn: "customer", next: "your_reply" };
  }
  if (i.reopened) {
    return i.lastPublicBy === "team"
      ? { stage: "reopened", turn: "none", next: "team_replied" }
      : { stage: "reopened", turn: "team", next: "team_review_reopened" };
  }
  // Abierta o en curso. «Recibida» solo mientras el equipo no haya hecho nada.
  if (i.status === "open" && !i.teamActed) return { stage: "received", turn: "team", next: "team_review" };
  const stage: SupportStage = i.status === "in_progress" ? "in_progress" : "open";
  return i.lastPublicBy === "customer"
    ? { stage, turn: "team", next: "team_pending" }
    : { stage, turn: "none", next: "team_replied" };
}

export interface PublicEntry {
  at: number;
  kind: "created" | "comment" | "status";
  author: "customer" | "support";
  status: SupportTicketStatus | null;
  /** Texto público de la entrada (el motivo con el que la empresa reabre cuenta como su mensaje). */
  text?: string | null;
}

/** Entrada de `presentTicket` a partir del historial público que ve la empresa (nunca notas internas). */
export function inputFromTimeline(status: SupportTicketStatus, timeline: PublicEntry[]): PresentationInput {
  const sorted = timeline.slice().sort((a, b) => a.at - b.at);
  const messages = sorted.filter((e) => e.kind === "created" || e.kind === "comment" || (e.kind === "status" && e.author === "customer" && !!e.text));
  const last = messages[messages.length - 1];
  const teamActed = sorted.some((e) => e.author === "support");
  // Reapertura: último cambio de estado a «abierta» hecho por la empresa, sin actuación posterior del equipo
  let reopenAt = -1;
  for (const e of sorted) if (e.kind === "status" && e.status === "open" && e.author === "customer") reopenAt = e.at;
  const reopened = reopenAt >= 0 && !sorted.some((e) => e.author === "support" && e.at > reopenAt && e.kind === "status");
  return { status, lastPublicBy: last ? (last.author === "customer" ? "customer" : "team") : null, teamActed, reopened };
}

/** Entrada a partir de la fila del listado (sin historial): solo lo que el servidor resume. */
export function inputFromListRow(t: { status: SupportTicketStatus; lastTeamReplyAt: number | null; lastPublicBy?: "customer" | "team" | null }): PresentationInput {
  return { status: t.status, lastPublicBy: t.lastPublicBy ?? (t.lastTeamReplyAt !== null ? "team" : "customer"), teamActed: t.lastTeamReplyAt !== null };
}
