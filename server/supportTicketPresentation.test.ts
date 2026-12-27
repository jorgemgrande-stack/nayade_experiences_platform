/**
 * Presentación de una incidencia a la empresa: estado real, quién tiene el turno y siguiente acción.
 * Caso de referencia (datos sintéticos): cinco mensajes, el último del equipo pidiendo datos, estado todavía «abierta».
 */
import { describe, it, expect } from "vitest";
import { inputFromListRow, inputFromTimeline, presentTicket, type PublicEntry } from "../shared/supportTicketPresentation";

const e = (at: number, author: "customer" | "support", kind: PublicEntry["kind"] = "comment", status: PublicEntry["status"] = null): PublicEntry => ({ at, author, kind, status });

describe("presentación de incidencias", () => {
  it("recién creada: «Recibida» y le toca al equipo", () => {
    const p = presentTicket(inputFromTimeline("open", [e(1, "customer", "created")]));
    expect(p).toEqual({ stage: "received", turn: "team", next: "team_review" });
  });

  it("cinco mensajes, el último del equipo y estado abierta: NO es «Recibida» y no se afirma ninguna obligación", () => {
    const tl = [e(1, "customer", "created"), e(2, "support"), e(3, "customer"), e(4, "support"), e(5, "support")];
    const p = presentTicket(inputFromTimeline("open", tl));
    expect(p.stage).toBe("open");
    expect(p.stage).not.toBe("received");
    expect(p.turn).toBe("none"); // el último autor no basta para decir «te toca»
    expect(p.next).toBe("team_replied");
  });

  it("solo con el estado «esperando al cliente» consta que le toca a la empresa", () => {
    const tl = [e(1, "customer", "created"), e(2, "support"), e(3, "support", "status", "waiting_customer")];
    expect(presentTicket(inputFromTimeline("waiting_customer", tl))).toEqual({ stage: "awaiting_customer", turn: "customer", next: "your_reply" });
  });

  it("si la empresa ya contestó tras la petición, el turno vuelve al equipo", () => {
    const tl = [e(1, "customer", "created"), e(2, "support"), e(3, "support", "status", "waiting_customer"), e(4, "customer")];
    expect(presentTicket(inputFromTimeline("waiting_customer", tl))).toEqual({ stage: "awaiting_team", turn: "team", next: "team_after_reply" });
  });

  it("abierta con respuesta de la empresa al final: pendiente del equipo", () => {
    const tl = [e(1, "customer", "created"), e(2, "support"), e(3, "customer")];
    expect(presentTicket(inputFromTimeline("in_progress", tl))).toEqual({ stage: "in_progress", turn: "team", next: "team_pending" });
  });

  it("resuelta y cerrada no tienen turno; la reapertura por la empresa se distingue y vuelve al equipo", () => {
    const base = [e(1, "customer", "created"), e(2, "support"), e(3, "support", "status", "resolved")];
    expect(presentTicket(inputFromTimeline("resolved", base))).toEqual({ stage: "resolved", turn: "none", next: "resolved" });
    expect(presentTicket(inputFromTimeline("closed", base))).toEqual({ stage: "closed", turn: "none", next: "closed" });
    const reabierta = [...base, e(4, "customer", "status", "open"), e(5, "customer")];
    expect(presentTicket(inputFromTimeline("open", reabierta))).toEqual({ stage: "reopened", turn: "team", next: "team_review_reopened" });
    // el motivo de la reapertura cuenta como último mensaje de la empresa aunque no haya comentario aparte
    const soloMotivo = [...base, { ...e(4, "customer", "status", "open"), text: "Sigue sin funcionar" }];
    expect(presentTicket(inputFromTimeline("open", soloMotivo))).toEqual({ stage: "reopened", turn: "team", next: "team_review_reopened" });
    // en cuanto el equipo vuelve a actuar sobre el estado, deja de ser «reabierta»
    const retomada = [...reabierta, e(6, "support", "status", "in_progress")];
    expect(presentTicket(inputFromTimeline("in_progress", retomada)).stage).toBe("in_progress");
  });

  it("el listado (sin historial) aplica la misma regla con lo que resume el servidor", () => {
    expect(presentTicket(inputFromListRow({ status: "open", lastTeamReplyAt: null }))).toMatchObject({ stage: "received" });
    expect(presentTicket(inputFromListRow({ status: "open", lastTeamReplyAt: 10, lastPublicBy: "team" }))).toMatchObject({ stage: "open", turn: "none" });
    expect(presentTicket(inputFromListRow({ status: "waiting_customer", lastTeamReplyAt: 10, lastPublicBy: "team" }))).toMatchObject({ stage: "awaiting_customer", turn: "customer" });
  });
});
