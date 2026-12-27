/**
 * Recorrido completo de la prueba gratuita desde el bloque «Prueba gratuita» del Studio, de punta a punta y en
 * laboratorio: las funciones reales del bloque (shared/trialSignup.ts, las que usa el navegador) hablan por HTTP con el
 * plano de control REAL (API pública `/cp/v1/public/trial`, aprovisionamiento en memoria, catálogo oficial,
 * suscripciones, licencias y CRM). Empresas SINTÉTICAS; el transporte de correo es un buzón en memoria (ningún SMTP, ningún
 * correo externo) y no hay cobro: la prueba es de 15 días sin tarjeta.
 *
 *  - Registro (responsable, empresa, sector, país, teléfono, aceptaciones, consentimiento comercial y procedencia con plan
 *    e items) → correo de verificación → verificación → empresa y plataforma creadas, plan Essential en prueba de 15 días,
 *    acceso inicial (invitación del propietario) y bienvenida.
 *  - Prevención de duplicados (misma clave, mismo correo sin verificar o ya activo) y gestión de errores
 *    (consentimiento, enlace no válido, enlace ya usado, reenvío, registro cerrado, campo trampa y límite por conexión).
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import crypto from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { WebAdminService } from "./web/service";
import { MemoryWebStore } from "./web/store";
import { CrmService } from "./crm/service";
import { MemoryCrmStore } from "./crm/store";
import { createContractActivation } from "./crm/activation";
import { createControlPlaneApp } from "./controlPlane/api";
import { hashToken } from "./controlPlane/auth";
import { MemoryTenantRegistryStore } from "./_core/tenantRegistry/memoryStore";
import { TenantRegistryService } from "./_core/tenantRegistry/service";
import { keyringFromEnv } from "./_core/tenantRegistry/crypto";
import { MemorySubscriptionStore } from "./subscriptions/store";
import { MemoryCapabilityStore } from "./_core/capabilities/store";
import { MemoryTrialStore } from "./trials/store";
import { MemoryTrialFunnelCounter } from "./trials/funnel";
import { ProvisioningService } from "./_core/provisioning/service";
import { MemoryProvisioningStore } from "./_core/provisioning/ports";
import { BUILTIN_MODULES } from "./_core/modules/builtin";
import { seedElephantSource } from "./catalog/seed";
import type { TrialNotifier } from "./trials/onboarding";
import { createBlock } from "../shared/pageBlocks";
import {
  attributionFromUrl,
  buildRegisterBody,
  parseVerifyParams,
  registerTrialRequest,
  resendVerificationRequest,
  validateTrialForm,
  verifyTrialRequest,
  countFunnelStepRequest,
  type TrialFormInput,
} from "../shared/trialSignup";

const ADMIN = "cap-admin-token-aaaaaaaaaaaaaaaaaaaaaa";
let clock = Date.UTC(2026, 11, 23, 9);
let server: http.Server;
let endpoint = "";
const caps = new MemoryCapabilityStore();
const crmStore = new MemoryCrmStore();
const webStore = new MemoryWebStore();
const subsStore = new MemorySubscriptionStore();
const trialStore = new MemoryTrialStore();
const funnel = new MemoryTrialFunnelCounter();
const consentsGranted: Array<{ contactId: number; evidence: string }> = [];
const outbox: Array<{ kind: string; to: string; data: Record<string, unknown> }> = [];
const admins: Array<{ email: string; name: string }> = [];
const invites: string[] = [];

// Buzón en memoria: nada sale de este proceso
const notify: TrialNotifier = {
  verification: async (to, l) => void outbox.push({ kind: "verification", to, data: l }),
  welcome: async (to, i) => void outbox.push({ kind: "welcome", to, data: i }),
  expiryNotice: async (to, i) => void outbox.push({ kind: "expiry", to, data: i }),
};

const settle = async () => {
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
};
const DAY = 86_400_000;
const TERMS = "2026-10-21";
const PRIVACY = "2026-12-11";
const GOOD: TrialFormInput = { fullName: "Lucía Martín Ruiz", email: "lucia@estudio-martin.example", companyName: "Estudio Martín (sintético)", sector: "servicios-profesionales", country: "ES", dial: "+34", phone: "600 111 222", consent: true, marketing: true };
const PAGE_URL = "https://www.bigelephant.example/prueba-gratuita?utm_source=Google&utm_medium=cpc&utm_campaign=prueba-essential&plan=essential&items=reservas,tpv";

/** Lo que hace el bloque al pulsar «Crear mi prueba»: valida, arma el cuerpo con la procedencia de la página y lo envía. */
async function submit(form: Partial<TrialFormInput> = {}, o: { key?: string; website?: string; url?: string } = {}) {
  const input = { ...GOOD, ...form };
  const errors = validateTrialForm(input);
  if (Object.keys(errors).length) return { errors, out: null as null };
  const body = buildRegisterBody({ ...input, termsVersion: TERMS, privacyVersion: PRIVACY, attribution: attributionFromUrl(o.url ?? PAGE_URL, "https://www.google.com/", "www.bigelephant.example"), website: o.website ?? "" }, o.key ?? crypto.randomBytes(12).toString("hex"));
  return { errors, out: await registerTrialRequest(endpoint, body) };
}
const lastVerification = (email: string) => outbox.filter((m) => m.kind === "verification" && m.to === email).at(-1)!;
/** Lo que hace la página del enlace: lee ?id y ?token de la dirección y verifica. */
const clickLink = async (email: string) => {
  const v = lastVerification(email);
  const params = parseVerifyParams(`?id=${v.data.trialId}&token=${v.data.token}`)!;
  return { trialId: params.id, out: await verifyTrialRequest(endpoint, params.id, params.token) };
};

beforeAll(async () => {
  const registry = new MemoryTenantRegistryStore();
  const ring = keyringFromEnv({ REGISTRY_KEYS: `k1:${crypto.randomBytes(32).toString("base64")}`, REGISTRY_ACTIVE_KEY_ID: "k1" } as NodeJS.ProcessEnv);
  const reg = new TenantRegistryService(registry, () => ring);
  const provisioning = new ProvisioningService({
    registry: reg,
    reader: registry,
    databases: { ensureDatabase: async (id) => ({ dsn: `mysql://u_${id}:x@db.invalid:3306/es_${id}`, serverAlias: "test" }), dropDatabase: async () => undefined },
    schema: { apply: async () => ({ baselineVersion: "0000_baseline", schemaVersion: "0000_baseline" }) },
    seeder: { seedAdmin: async (_dsn, a) => { const inviteToken = crypto.randomBytes(8).toString("hex"); admins.push(a); invites.push(inviteToken); return { created: true, inviteToken }; }, seedBranding: async () => undefined },
    entitlements: { grant: async () => undefined },
    quotas: { set: async () => undefined },
    store: new MemoryProvisioningStore(),
    now: () => clock,
    sleep: async () => undefined,
  });
  await seedElephantSource(new WebAdminService({ store: webStore, refs: { moduleIds: BUILTIN_MODULES.map((m) => m.id), planIds: () => null }, now: () => clock }), webStore);
  const crm = new CrmService({ store: crmStore, activation: createContractActivation({ provisioning, platformDomain: "elephant.test", actor: { type: "operator", id: "test" } }), now: () => clock });
  const all = ["crm:read", "crm:write", "web:read", "provisioning:write", "subscriptions:read", "subscriptions:write", "entitlements:write", "tenants:read"] as const;
  const app = createControlPlaneApp({
    tokens: [{ id: "admin", sha256: hashToken(ADMIN), scopes: [...all] }],
    registry: reg,
    reader: registry,
    entitlements: { listEntitlements: async () => [], grant: async () => undefined, setStatus: async () => undefined, revoke: async () => undefined },
    quotas: { listQuotas: async () => [], set: async () => undefined, remove: async () => undefined },
    platformTarget: "edge.example.com",
    provisioning,
    platformDomain: "elephant.test",
    crm: { service: crm, store: crmStore },
    web: { store: webStore },
    subscriptions: { store: subsStore, now: () => clock },
    capabilities: caps,
    trials: { store: trialStore, funnel, publicEnabled: true, autoProvision: true, notify, marketingConsent: async (contactId: number, evidence: string) => void consentsGranted.push({ contactId, evidence }) },
  });
  server = http.createServer(app);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  endpoint = `http://127.0.0.1:${(server.address() as AddressInfo).port}/cp/v1/public`;
});

afterAll(async () => {
  server.closeAllConnections();
  await new Promise<void>((r) => server.close(() => r()));
});

describe("recorrido completo desde el bloque", () => {
  it("registro → correo de verificación → verificación → empresa, plan Essential en prueba de 15 días, acceso inicial y bienvenida", async () => {
    // El bloque cuenta la visita y el inicio del formulario (embudo anónimo, sin datos personales)
    countFunnelStepRequest(endpoint, "visit", { source: "google", medium: "cpc" });
    const { errors, out } = await submit();
    expect(errors).toEqual({});
    expect(out).toEqual({ ok: true });
    await settle();
    // Verificación pendiente: todavía no hay plataforma ni acceso
    expect(outbox.filter((m) => m.to === GOOD.email).map((m) => m.kind)).toEqual(["verification"]);
    expect(admins).toHaveLength(0);

    const { trialId, out: verified } = await clickLink(GOOD.email);
    expect(verified.kind).toBe("ready");
    if (verified.kind !== "ready") return;
    expect(verified.domain).toMatch(/\.elephant\.test$/);
    expect(verified.url).toBe(`https://${verified.domain}`);
    // 15 días desde la activación
    expect(Math.round(((verified.endsAt ?? 0) - clock) / DAY)).toBe(15);

    const t = (await trialStore.get(trialId))!;
    expect(t.state).toBe("active");
    expect(t.configuration).toMatchObject({ plan: "essential" });
    expect(t.configuration.profile).toMatchObject({ fullName: "Lucía Martín Ruiz", sector: "servicios-profesionales", phone: "+34 600 111 222", country: "ES", marketingConsent: true, termsVersion: TERMS });
    // Procedencia comercial conservada, con el plan y los items de la dirección
    expect(t.configuration.attribution).toMatchObject({ source: "google", medium: "cpc", campaign: "prueba-essential", referrerHost: "google.com", landingPath: "/prueba-gratuita", plan: "essential", items: "reservas,tpv" });
    // Empresa en el CRM con su propietario, y la procedencia visible para el equipo comercial
    const company = (await crmStore.list("companies", { tenantId: t.tenantId! }))[0];
    expect(company).toMatchObject({ name: GOOD.companyName, email: GOOD.email, country: "ES", sector: "Servicios profesionales" });
    expect(company.notes).toMatch(/plan elegido essential; items reservas,tpv/);
    const contacts = await crmStore.list("contacts", { companyId: company.id });
    expect(contacts[0]).toMatchObject({ name: "Lucía Martín Ruiz", isPrimary: true });
    // Acceso inicial: administrador de la plataforma con el nombre del responsable y su invitación para fijar la contraseña
    expect(admins.at(-1)).toMatchObject({ email: GOOD.email, name: "Lucía Martín Ruiz" });
    // Plan en prueba, sin tarjeta ni cobro
    const subs = await subsStore.list({ companyId: company.id });
    expect(subs).toHaveLength(1);
    expect(subs[0]).toMatchObject({ status: "trialing" });
    expect((await subsStore.items(subs[0].id)).length).toBeGreaterThan(0);
    // Bienvenida por el transporte en memoria, una sola vez
    await settle();
    const welcomes = outbox.filter((m) => m.kind === "welcome" && m.to === GOOD.email);
    expect(welcomes).toHaveLength(1);
    expect(welcomes[0].data).toMatchObject({ tenantId: t.tenantId });
    // Consentimiento comercial aparte, con su evidencia
    expect(consentsGranted).toHaveLength(1);
    expect(consentsGranted[0].evidence).toMatch(new RegExp(`condiciones ${TERMS}`));
    // Ningún dato personal fuera de lo necesario en el embudo
    expect(JSON.stringify(await funnel.counts({ from: "2026-12-23", to: "2026-12-23" }))).not.toMatch(/@/);
  });

  it("segundo clic en el mismo enlace: el correo ya está verificado, no se repite nada", async () => {
    const before = admins.length;
    const again = await clickLink(GOOD.email);
    expect(again.out.kind).toBe("ready");
    expect(admins.length).toBe(before);
    await settle();
    expect(outbox.filter((m) => m.kind === "welcome" && m.to === GOOD.email)).toHaveLength(1);
  });
});

describe("prevención de duplicados", () => {
  it("el mismo envío (misma clave) dos veces crea una sola prueba", async () => {
    clock += 25 * 3600_000;
    const email = "doble@taller-sintetico.example";
    const a = await submit({ email, companyName: "Taller Doble" }, { key: "clave-doble-0001" });
    const b = await submit({ email, companyName: "Taller Doble" }, { key: "clave-doble-0001" });
    expect([a.out, b.out]).toEqual([{ ok: true }, { ok: true }]);
    expect((await trialStore.list({})).filter((x) => x.email === email)).toHaveLength(1);
  });

  it("el mismo correo sin verificar recibe otro enlace (misma respuesta) y el correo ya activo no crea otra empresa", async () => {
    clock += 25 * 3600_000;
    const email = "repite@bodega-sintetica.example";
    expect((await submit({ email, companyName: "Bodega Repite" })).out).toEqual({ ok: true });
    clock += 5 * 60_000;
    expect((await submit({ email, companyName: "Bodega Repite" })).out).toEqual({ ok: true });
    await settle();
    const sent = outbox.filter((m) => m.kind === "verification" && m.to === email);
    expect(sent).toHaveLength(2);
    expect(sent[1].data).toMatchObject({ resend: true });
    // El enlace anterior ya no vale; el nuevo sí
    const old = await verifyTrialRequest(endpoint, sent[0].data.trialId as number, sent[0].data.token as string);
    expect(old.kind).toBe("invalid");
    expect((await clickLink(email)).out.kind).toBe("ready");
    // Ya activo: otro intento con el mismo correo no crea una segunda prueba ni una segunda empresa
    clock += 5 * 60_000;
    expect((await submit({ email, companyName: "Bodega Repite" })).out).toEqual({ ok: true });
    expect((await trialStore.list({})).filter((x) => x.email === email)).toHaveLength(1);
    expect(admins.filter((a) => a.email === email)).toHaveLength(1);
  });
});

describe("gestión de errores", () => {
  it("el formulario no deja enviar sin aceptación expresa, y el plano de control tampoco aunque se salte el formulario", async () => {
    const local = await submit({ consent: false });
    expect(local.out).toBeNull();
    expect(local.errors.consent).toMatch(/aceptar/);
    // Saltándose la validación del navegador: 400 con el motivo y nada creado
    clock += 25 * 3600_000;
    const email = "sin-acepta@taller-sintetico.example";
    const body = { ...buildRegisterBody({ ...GOOD, email, consent: true, termsVersion: TERMS, privacyVersion: PRIVACY, attribution: null, website: "" }, "clave-sin-acepta-1"), termsAccepted: false };
    const out = await registerTrialRequest(endpoint, body);
    expect(out).toMatchObject({ ok: false, error: "invalid", message: expect.stringMatching(/aceptar/) });
    expect((await trialStore.list({})).some((x) => x.email === email)).toBe(false);
  });

  it("versión de privacidad que no está vigente: se pide recargar y no se crea nada", async () => {
    const email = "version@taller-sintetico.example";
    const out = await registerTrialRequest(endpoint, buildRegisterBody({ ...GOOD, email, termsVersion: TERMS, privacyVersion: "1999-01-01", attribution: null, website: "" }, "clave-version-0001"));
    expect(out).toMatchObject({ ok: false, error: "invalid", message: expect.stringMatching(/privacidad ha cambiado/) });
    expect((await trialStore.list({})).some((x) => x.email === email)).toBe(false);
  });

  it("campo trampa: misma respuesta que a una persona y no se crea nada", async () => {
    const email = "robot@spam-sintetico.example";
    const n = (await trialStore.list({})).length;
    expect((await submit({ email }, { website: "http://spam.example" })).out).toEqual({ ok: true });
    expect((await trialStore.list({})).length).toBe(n);
    expect(outbox.some((m) => m.to === email)).toBe(false);
  });

  it("enlace alterado o con token incorrecto: «no válido», sin revelar nada", async () => {
    clock += 25 * 3600_000;
    const email = "enlace@taller-sintetico.example";
    expect((await submit({ email, companyName: "Taller Enlace" })).out).toEqual({ ok: true });
    const v = lastVerification(email);
    const bad = await verifyTrialRequest(endpoint, v.data.trialId as number, "x".repeat(40));
    expect(bad).toMatchObject({ kind: "invalid" });
    expect((await verifyTrialRequest(endpoint, 999_999, "x".repeat(40))).kind).toBe("invalid");
    // Sigue pendiente: el enlace bueno aún funciona
    expect((await clickLink(email)).out.kind).toBe("ready");
  });

  it("reenvío del enlace: misma respuesta exista o no el correo", async () => {
    expect(await resendVerificationRequest(endpoint, "no-existe@taller-sintetico.example")).toBe("accepted");
    expect(await resendVerificationRequest(endpoint, GOOD.email)).toBe("accepted");
  });

  it("registro no abierto (ruta inexistente en el plano de control): «cerrado» y el bloque ofrece la vía alternativa", async () => {
    // Plano de control con el registro público apagado (CP_PUBLIC_TRIAL_ENABLED): responde 404 a esas rutas
    const off = http.createServer((_req, res) => void res.writeHead(404, { "content-type": "application/json" }).end('{"error":"not_found"}'));
    await new Promise<void>((r) => off.listen(0, "127.0.0.1", r));
    const offEndpoint = `http://127.0.0.1:${(off.address() as AddressInfo).port}/cp/v1/public`;
    const out = await registerTrialRequest(offEndpoint, buildRegisterBody({ ...GOOD, termsVersion: TERMS, privacyVersion: PRIVACY, attribution: null, website: "" }, "clave-cerrado-001"));
    expect(out).toEqual({ ok: false, error: "closed" });
    expect((await verifyTrialRequest(offEndpoint, 1, "x".repeat(40))).kind).toBe("closed");
    off.closeAllConnections();
    await new Promise<void>((r) => off.close(() => r()));
    // El bloque trae por defecto el mensaje de «cerrado» y admite la dirección alternativa de la web
    const d = createBlock("trial_signup").data as { closedMessage: string; fallbackUrl: string };
    expect(d.closedMessage.length).toBeGreaterThan(10);
    expect(d.fallbackUrl).toBe("");
  });

  it("sin respuesta del plano de control: error recuperable, los datos siguen en el formulario", async () => {
    const out = await registerTrialRequest("http://127.0.0.1:1/cp/v1/public", buildRegisterBody({ ...GOOD, termsVersion: TERMS, privacyVersion: PRIVACY, attribution: null, website: "" }, "clave-caido-0001"));
    expect(out).toEqual({ ok: false, error: "error", cause: "network" });
  });

  it("demasiados intentos desde la misma conexión: límite del plano de control", async () => {
    let limited = false;
    for (let i = 0; i < 40 && !limited; i++) {
      const r = await registerTrialRequest(endpoint, buildRegisterBody({ ...GOOD, email: `masivo${i}@taller-sintetico.example`, termsVersion: TERMS, privacyVersion: PRIVACY, attribution: null, website: "x" }, `clave-masivo-${i}-aaaa`));
      if (!r.ok && r.error === "rate_limited") limited = true;
    }
    expect(limited).toBe(true);
  });
});
