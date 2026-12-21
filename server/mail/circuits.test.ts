import { describe, expect, it } from "vitest";
import { ADMIN_ALERTS } from "../adminAlerts/catalog";
import { allTestEmails, CIRCUIT, TEMPLATES } from "./testCatalog";

describe("circuito de cada plantilla", () => {
  const all = allTestEmails();
  it("las 134 plantillas (113 + baja de suscripción por autorizar + cuatro alertas de dominios + verificación del correo nuevo + recordatorio de la gracia + entorno disponible de la implantación asistida + vencimiento fiscal de las finanzas + nota de cobro de servicios externos + traza de las altas de pago + contrato de condiciones personalizadas + respuesta del cliente en un ticket, aviso interno al equipo + siete alertas internas del antivirus + revisión del alcance de adjuntos) tienen circuito y los ids son únicos", () => {
    expect(all.length).toBe(134);
    expect(new Set(all.map((t) => t.id)).size).toBe(all.length);
    for (const t of all) expect(["automatica", "manual", "programada", "externa", "pendiente"]).toContain(t.circuit);
  });
  it("el aviso al equipo por respuesta del cliente tiene circuito automático, destinatario del equipo y vista previa", () => {
    const t = all.find((x) => x.id === "admin.ticket_customer_reply");
    expect(t).toBeTruthy();
    expect(t!.circuit).toBe("automatica");
    expect(t!.state).toBe("conectada");
    expect(t!.event).toMatch(/empresa responde en un ticket/i);
    expect(t!.subject).toMatch(/T-137|ticket/i);
    expect(t!.html).toMatch(/espera al equipo/i);
  });
  it("las siete alertas del antivirus están registradas una sola vez, son internas, programadas y conectadas", () => {
    const ids = ["admin.antivirus_down", "admin.antivirus_signatures_stale", "admin.antivirus_backlog", "admin.antivirus_timeouts", "admin.antivirus_saturation", "admin.antivirus_threat", "admin.antivirus_recovered"];
    expect(all.filter((x) => x.id.startsWith("admin.antivirus_")).map((x) => x.id).sort()).toEqual([...ids].sort());
    for (const id of ids) {
      const t = all.filter((x) => x.id === id);
      expect(t, id).toHaveLength(1);
      expect(t[0].circuit, id).toBe("programada");
      expect(t[0].state, id).toBe("conectada");
      expect(t[0].group, id).toBe("administracion");
      expect(t[0].family, id).toBe("admin");
      expect(t[0].service, id).toBe("controlplane");
      expect(t[0].subject.length, id).toBeGreaterThan(5);
      expect(t[0].html, id).toMatch(/Antivirus/);
      // Solo avisos internos: nunca contienen nombres de archivo ni enlaces de descarga
      expect(t[0].html, id).not.toMatch(/\/attachments\/|download/i);
    }
  });
  it("cada plantilla de alerta de administración existe una vez en el catálogo y no hay circuitos huérfanos", () => {
    const adminIds = all.filter((x) => x.group === "administracion").map((x) => x.id);
    expect(new Set(adminIds).size).toBe(adminIds.length);
    expect(adminIds.length).toBe(ADMIN_ALERTS.length);
    for (const a of ADMIN_ALERTS) expect(adminIds, a.id).toContain(a.id);
  });
  it("las excepciones apuntan a plantillas que existen", () => {
    const ids = new Set(TEMPLATES.map((t) => t.id));
    for (const id of Object.keys(CIRCUIT)) expect(ids.has(id)).toBe(true);
  });
  it("las pendientes explican por qué y las externas quién las envía", () => {
    for (const t of all.filter((x) => x.circuit === "pendiente")) expect(t.pending, t.id).toBeTruthy();
    for (const t of all.filter((x) => x.circuit === "externa")) expect(t.managedBy, t.id).toBeTruthy();
  });
  it("los avisos que ya envía Stripe están marcados como externos (no se duplican)", () => {
    const ext = all.filter((t) => t.circuit === "externa").map((t) => t.id);
    expect(ext).toEqual(expect.arrayContaining(["billing.upcoming_charge", "billing.payment_reminder"]));
  });
});
