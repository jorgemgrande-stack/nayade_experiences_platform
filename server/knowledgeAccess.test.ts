/**
 * Elephant Knowledge (decisión de Dirección del 29/12/2026): incluido en las soluciones con IA, ni producto ni universal.
 * Escenarios de la orden ADMIN 3.1 con licencias sintéticas: menú, ruta directa, API y asistentes.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { TASK_NAV, resolveNav, routeAccess, type NavContext } from "../shared/adminNav";
import { groupNavForReference, productDoors, refNavHrefs } from "../shared/adminNavGroups";
import { AI_WITHOUT_KNOWLEDGE, KNOWLEDGE_GRANTING_CAPABILITIES } from "../shared/knowledgeAccess";
import { CAPABILITIES } from "./catalog/capabilities";
import { _resetCapabilityAccessForTests, configureCapabilityAccess } from "./_core/capabilities/access";
import { setupAllowed } from "./_core/capabilities/setupAccess";
import { MemoryCapabilityStore } from "./_core/capabilities/store";
import type { CapabilityStatus } from "./_core/capabilities/model";
import { contractedConsumers } from "./knowledge/rights";

const URL = "/admin/conocimiento";

function panel(grants: Record<string, CapabilityStatus>, role = "admin") {
  const state = (c: string) => (c === "admin-panel" || c === "admin-users" ? "active" : grants[c] === "active" || grants[c] === "read_only" ? grants[c] : grants[c] === "pending_setup" ? "active" : null) as "active" | "read_only" | null;
  const ctx: NavContext = { role, isFlagVisible: (f) => !f || f === "zadarma_enabled", isModuleVisible: (m) => !m, capabilityState: state, setupPending: (c) => grants[c] === "pending_setup" };
  return groupNavForReference(resolveNav(TASK_NAV, ctx));
}
const knowledgeHrefs = (n: ReturnType<typeof panel>) => refNavHrefs(n).filter((h) => h.startsWith(URL));

async function server(grants: Record<string, CapabilityStatus>, tenantId = "empresa-a") {
  const store = new MemoryCapabilityStore();
  await store.apply(tenantId, Object.entries(grants).map(([capabilityId, status]) => ({ capabilityId, siteId: "", status, validUntil: null, source: "subscription:1" })), { actor: "test", reason: "", now: 1 });
  return configureCapabilityAccess(store, { enforce: true, ttlMs: 0 });
}
const can = async (grants: Record<string, CapabilityStatus>, write = false) => (await server(grants)).check("knowledge", { write, tenantId: "empresa-a" }).then((d) => d.allowed);

afterEach(() => _resetCapabilityAccessForTests());

describe("sin inteligencia artificial", () => {
  const sinIa: Record<string, CapabilityStatus>[] = [{}, { "crm-contacts": "active", "cms-editor": "active" }, { phone: "active" }, { "geo-control": "active" }, { "life-net": "active", "admin-users": "active", "comms-email": "active" }];
  it.each(sinIa)("no hay entrada, ni ruta directa, ni API (%o)", async (g) => {
    expect(knowledgeHrefs(panel(g))).toEqual([]);
    expect(routeAccess(URL, (c) => (g[c] === "active" ? "active" : null))).toBe("not_included");
    expect(await can(g)).toBe(false);
  });
});

describe("con inteligencia artificial", () => {
  const conIa: [string, string[], string[]][] = [
    ["WhatsApp AI", ["whatsapp-ai"], ["whatsapp"]],
    ["Reception AI", ["reception-ai"], ["web_chat"]],
    ["dos asistentes", ["whatsapp-ai", "reception-ai"], ["web_chat", "whatsapp"]],
    ["Connect completo", ["phone", "reception-ai", "whatsapp-ai"], ["web_chat", "whatsapp"]],
    ["voz con IA (histórico)", ["voice-ai"], ["voice"]],
    ["Copilot básico", ["copilot-basic"], []],
    ["Copilot avanzado", ["copilot-advanced"], ["copilot"]],
  ];
  it.each(conIa)("%s: entrada general, accesos por canal al mismo repositorio y API", async (_n, caps, canales) => {
    const g = Object.fromEntries(caps.map((c) => [c, "active" as const]));
    const n = panel(g);
    expect(knowledgeHrefs(n).sort()).toEqual([URL, ...canales.map((c) => `${URL}?canal=${c}`)].sort());
    expect(n.groups.find((x) => x.id === "ia")!.entries.some((e) => e.item?.href === URL)).toBe(true);
    expect(productDoors(n).map((d) => d.name)).not.toContain("Elephant Knowledge");
    expect(await can(g, true)).toBe(true);
  });
  it("pendiente de configurar consta como contratado para la etiqueta, pero el asistente no lee", async () => {
    await server({ "whatsapp-ai": "pending_setup" });
    expect((await contractedConsumers("empresa-a")).whatsapp).toBe(false);
    expect((await contractedConsumers("empresa-a", { setup: true })).whatsapp).toBe(true);
    expect((await contractedConsumers("empresa-a", { setup: true })).reception).toBe(false);
  });
  it("módulo pendiente de configurar: se prepara el conocimiento, no se enciende el asistente", async () => {
    const access = await server({ "whatsapp-ai": "pending_setup" });
    const d = (proc: string, type: "query" | "mutation") => access.check("knowledge", { write: type === "mutation", setup: setupAllowed("knowledge", proc, type), tenantId: "empresa-a" }).then((x) => x.allowed);
    expect(await d("knowledge.list", "query")).toBe(true);
    expect(await d("knowledge.create", "mutation")).toBe(true);
    expect(await d("knowledge.setConsumer", "mutation")).toBe(false);
    expect(await d("knowledge.setSemantic", "mutation")).toBe(false);
    expect(await d("knowledge.semantic", "query")).toBe(true);
    expect(await d("knowledge.discounts.setMode", "mutation")).toBe(false);
    expect(knowledgeHrefs(panel({ "whatsapp-ai": "pending_setup" }))).toContain(URL);
  });
});

describe("cancelación, reactivación y permisos", () => {
  it("cancelar un módulo conservando otro mantiene Knowledge; el cancelado deja de leer", async () => {
    await server({ "whatsapp-ai": "cancelled", "reception-ai": "active" });
    const c = await contractedConsumers("empresa-a");
    expect(c.whatsapp).toBe(false);
    expect(c.reception).toBe(true);
    expect(await can({ "whatsapp-ai": "cancelled", "reception-ai": "active" }, true)).toBe(true);
  });
  it("cancelar el último lo cierra y volver a contratar lo reabre (nada se borra: solo cambia el acceso)", async () => {
    expect(await can({ "whatsapp-ai": "cancelled" })).toBe(false);
    expect(await can({ "whatsapp-ai": "suspended" })).toBe(false);
    expect(await can({ "whatsapp-ai": "active" }, true)).toBe(true);
  });
  it("solo lectura: se consulta y no se modifica", async () => {
    expect(await can({ "reception-ai": "read_only" })).toBe(true);
    expect(await can({ "reception-ai": "read_only" }, true)).toBe(false);
  });
  it("sin rol de administración no hay entrada", () => {
    expect(knowledgeHrefs(panel({ "whatsapp-ai": "active" }, "agente"))).toEqual([]);
  });
});

describe("aislamiento", () => {
  it("la licencia de una empresa no abre nada a otra", async () => {
    const access = await server({ "whatsapp-ai": "active" });
    expect((await access.check("knowledge", { write: false, tenantId: "empresa-b" })).allowed).toBe(false);
    expect((await contractedConsumers("empresa-b")).whatsapp).toBe(false);
  });
  it("cada asistente depende de su propio canal", async () => {
    await server({ "whatsapp-ai": "active" });
    expect(await contractedConsumers("empresa-a")).toEqual({ whatsapp: true, reception: false, elea: false, copilot: false, voice_tool: false });
  });
  it("solo Reception AI, sin centralita ni IA de voz histórica: su herramienta de voz conserva el derecho", async () => {
    await server({ "reception-ai": "active" });
    expect(await contractedConsumers("empresa-a")).toEqual({ whatsapp: false, reception: true, elea: true, copilot: false, voice_tool: true });
  });
  it("si no se pueden leer las licencias, ningún asistente lee", async () => {
    const store = new MemoryCapabilityStore();
    store.setFailing(true);
    configureCapabilityAccess(store, { enforce: true });
    expect(Object.values(await contractedConsumers("empresa-a")).some(Boolean)).toBe(false);
  });
});

describe("catálogo", () => {
  it("toda capacidad de IA está clasificada: concede Knowledge o consta por qué no", () => {
    const ia = CAPABILITIES.filter((c) => c.group === "ai" || /(^|-)ai($|-)/.test(c.id)).map((c) => c.id);
    for (const id of ia) expect(KNOWLEDGE_GRANTING_CAPABILITIES.includes(id) || id in AI_WITHOUT_KNOWLEDGE, id).toBe(true);
  });
});

describe("nunca dos entradas seleccionadas: el acceso de canal gana a la general en migas y destino actual", () => {
  it("con ?canal= las migas señalan el acceso del producto", async () => {
    const { breadcrumbFor } = await import("../shared/adminNavSearch");
    const item = (href: string, label: string) => ({ href, label, icon: "dashboard" as const, roles: [], readOnly: false });
    const sections = [
      { id: "ia", label: "Inteligencia artificial", items: [item("/admin/conocimiento", "Conocimiento de mi empresa")] },
      { id: "p-whatsapp", label: "Elephant WhatsApp AI", items: [item("/admin/conocimiento?canal=whatsapp", "Conocimiento")] },
    ];
    expect(breadcrumbFor(sections, "/admin/conocimiento", "canal=whatsapp").map((c) => c.label)).toEqual(["Elephant WhatsApp AI", "Conocimiento"]);
    expect(breadcrumbFor(sections, "/admin/conocimiento", "").map((c) => c.label)).toEqual(["Inteligencia artificial", "Conocimiento de mi empresa"]);
  });
});
