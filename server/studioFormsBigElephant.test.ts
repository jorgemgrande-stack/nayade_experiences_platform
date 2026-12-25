/**
 * Elephant Studio — pruebas funcionales de los formularios del tenant big-elephant y del flujo antirrobots (Turnstile).
 *
 * Todo con datos FICTICIOS y destinos SIMULADOS en memoria (CRM, constancias de consentimiento, aviso al propietario y
 * Turnstile): no se envía ningún correo, no se llama a Cloudflare y no se usa ninguna clave real. Las claves de
 * Turnstile son las de PRUEBA públicas de Cloudflare (siempre pasa / siempre falla).
 *
 * Los cinco formularios (contacto, onboarding, solicitar-demostracion, contratacion y prueba-gratuita, que son los cinco bloques form reales del tenant)
 * se reproducen con la configuración tipo de cada página; el alta real de la prueba gratuita usa el bloque trial_signup, que se prueba en server/studioTrialJourney.test.ts.
 */
import { describe, it, expect, vi } from "vitest";
import { createBlock, newFormField, DEFAULT_FORM_CONSENT_TEXT, DEFAULT_FORM_MARKETING_TEXT, type BlockDataMap } from "../shared/pageBlocks";
import { FORM_MIN_FILL_MS } from "./_core/studioForms";
import { processStudioSubmission, StudioSubmitError, type ConsentCapture, type OwnerNotice, type SubmissionRecord, type SubmitDeps } from "./_core/studioFormsSubmit";
import { readCaptchaConfig, verifyTurnstile, TURNSTILE_PROVIDER } from "./_core/studioFormsCaptcha";
import { IntegrationVault, MemoryCredentialStore, type Keyring } from "./_core/credentials/vault";
import { PUBLIC_TRPC_ROUTES, createAuthGuardMiddleware } from "./authGuard";

type FormData = BlockDataMap["form"];
const mk = (title: string, fields: ReturnType<typeof newFormField>[], extra: Partial<FormData> = {}): FormData => ({
  ...createBlock("form").data,
  title,
  successMessage: "Gracias, te respondemos en breve.",
  fields,
  ...extra,
});

// Claves de PRUEBA públicas de Cloudflare Turnstile (documentadas por el proveedor; no son secretos)
const CF_SITE_PASS = "1x00000000000000000000AA";
const CF_SECRET_PASS = "1x0000000000000000000000000000000AA";
const CF_SECRET_FAIL = "2x0000000000000000000000000000000AA";
const CF_DUMMY_TOKEN = "XXXX.DUMMY.TOKEN.XXXX";

/** Los cinco formularios: slug, bloque, campos (índice = clave fN) y respuestas válidas ficticias. */
const FORMS = {
  contacto: {
    slug: "contacto",
    form: mk("Escríbenos", [
      newFormField("text", "Nombre", { required: "on", role: "name" }),
      newFormField("email", "Correo electrónico", { required: "on", role: "email" }),
      newFormField("phone", "Teléfono", { role: "phone" }),
      newFormField("textarea", "Mensaje", { required: "on" }),
    ], { notifyOwner: "on" }),
    valid: { f0: "Ana Prueba", f1: "ana.prueba@ejemplo.invalid", f2: "+34 600 000 000", f3: "Consulta ficticia" },
    required: ["f0", "f1", "f3"],
    emailKey: "f1",
  },
  onboarding: {
    slug: "onboarding",
    form: mk("Datos para tu implantación", [
      newFormField("text", "Nombre y apellidos", { required: "on", role: "name" }),
      newFormField("email", "Correo electrónico", { required: "on", role: "email" }),
      newFormField("text", "Empresa", { required: "on", role: "company" }),
      newFormField("select", "Sector", { options: "Hostelería\nServicios\nOtro", required: "on" }),
      newFormField("number", "Número de usuarios"),
    ], { notifyOwner: "on", marketingConsent: "on" }),
    valid: { f0: "Luis Ficticio", f1: "luis@ejemplo.invalid", f2: "Empresa Ficticia SL", f3: "Servicios", f4: "12" },
    required: ["f0", "f1", "f2", "f3"],
    emailKey: "f1",
  },
  "solicitar-demostracion": {
    slug: "solicitar-demostracion",
    form: mk("Solicitar demostración", [
      newFormField("text", "Nombre", { required: "on", role: "name" }),
      newFormField("email", "Correo electrónico", { required: "on", role: "email" }),
      newFormField("phone", "Teléfono", { role: "phone" }),
      newFormField("text", "Empresa", { role: "company" }),
      newFormField("date", "Fecha preferida"),
    ], { notifyOwner: "on", marketingConsent: "on", captcha: "on" }),
    valid: { f0: "Marta Demo", f1: "marta@ejemplo.invalid", f2: "600000001", f3: "Demo SA", f4: "2027-02-10" },
    required: ["f0", "f1"],
    emailKey: "f1",
  },
  contratacion: {
    slug: "contratacion",
    form: mk("Contratar e iniciar implantación", [
      newFormField("text", "Nombre", { required: "on", role: "name" }),
      newFormField("email", "Correo electrónico", { required: "on", role: "email" }),
      newFormField("text", "Empresa", { required: "on", role: "company" }),
      newFormField("radio", "Plan", { options: "Essential\nEnterprise", required: "on" }),
      newFormField("checkbox", "Acepto recibir la propuesta por correo", { required: "on" }),
    ], { notifyOwner: "on" }),
    valid: { f0: "Pedro Contrata", f1: "pedro@ejemplo.invalid", f2: "Contrata SL", f3: "Enterprise", f4: true as unknown as string },
    required: ["f0", "f1", "f2", "f3", "f4"],
    emailKey: "f1",
  },
  "prueba-gratuita": {
    slug: "prueba-gratuita",
    form: mk("Empieza tu prueba gratuita", [
      newFormField("text", "Nombre y apellidos", { required: "on", role: "name" }),
      newFormField("email", "Correo electrónico", { required: "on", role: "email" }),
      newFormField("text", "Empresa", { required: "on", role: "company" }),
      newFormField("select", "Plan", { options: "Essential\nBusiness", required: "on" }),
      newFormField("checkbox", "Acepto las condiciones de la prueba", { required: "on" }),
      newFormField("phone", "Teléfono", { role: "phone" }),
    ], { notifyOwner: "on", marketingConsent: "on" }),
    valid: { f0: "Rosa Prueba", f1: "rosa@ejemplo.invalid", f2: "Prueba SL", f3: "Essential", f4: true as unknown as string, f5: "600000002" },
    required: ["f0", "f1", "f2", "f3", "f4"],
    emailKey: "f1",
  },
} as const;

type Key = keyof typeof FORMS;

/** Doble en memoria de la empresa big-elephant: CRM, constancias, consentimientos y aviso al propietario. */
function bigElephant(published: Record<string, FormData>, over: Partial<SubmitDeps> = {}) {
  const leads: Array<{ id: number; name: string; email: string; phone?: string; company?: string; message: string }> = [];
  const notes: Array<{ leadId: number; text: string }> = [];
  const subs: SubmissionRecord[] = [];
  const consents: ConsentCapture[] = [];
  const owner: OwnerNotice[] = [];
  const hits = new Map<string, number>();
  const clock = 1_800_000_000_000;
  const deps: SubmitDeps = {
    tenantId: "big-elephant",
    now: () => clock,
    allow: (k) => {
      hits.set(k, (hits.get(k) ?? 0) + 1);
      return (hits.get(k) ?? 0) <= 3;
    },
    getForm: async (slug, blockId) => (published[slug] && blockId === "frm" ? { slug, data: published[slug] } : null),
    captchaConfig: async () => null,
    verifyCaptcha: async () => true,
    findRecent: async (email, slug, blockId, since) => {
      const s = [...subs].reverse().find((x) => x.email === email && x.slug === slug && x.blockId === blockId && x.at >= since);
      return s ? { leadId: s.leadId } : null;
    },
    createLead: async (l) => (leads.push({ id: leads.length + 1, ...l }), leads.length),
    addLeadNote: async (leadId, text) => void notes.push({ leadId, text }),
    recordSubmission: async (r) => void subs.push(r),
    recordConsents: async (c) => void consents.push(c),
    notifyOwner: async (n) => void owner.push(n),
    lock: (_k, fn) => fn(),
    ipSecret: "secreto-de-prueba",
    ...over,
  };
  return { deps, leads, notes, subs, consents, owner };
}
const publishedAll = () => Object.fromEntries(Object.values(FORMS).map((f) => [f.slug, f.form]));
const send = (t: ReturnType<typeof bigElephant>, k: Key, extra: Record<string, unknown> = {}, ip = "203.0.113.7") =>
  processStudioSubmission({ slug: FORMS[k].slug, blockId: "frm", values: { ...FORMS[k].valid } as Record<string, string>, elapsedMs: 9000, consent: true, ...extra } as never, ip, t.deps);

const KEYS = Object.keys(FORMS) as Key[];

describe("big-elephant · formularios: validaciones y mensajes de error", () => {
  it.each(KEYS)("%s: sin rellenar nada, cada campo obligatorio da su error y no se crea ningún lead", async (k) => {
    const t = bigElephant(publishedAll());
    const r = await send(t, k, { values: {} });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    for (const key of FORMS[k].required) expect(r.errors[key], `${k}.${key}`).toBeTruthy();
    expect(t.leads).toHaveLength(0);
    expect(t.subs).toHaveLength(0);
    expect(t.owner).toHaveLength(0);
  });

  it.each(KEYS)("%s: correo mal escrito se rechaza con mensaje claro", async (k) => {
    const t = bigElephant(publishedAll());
    const r = await send(t, k, { values: { ...FORMS[k].valid, [FORMS[k].emailKey]: "esto-no-es-un-correo" } });
    expect(r).toMatchObject({ ok: false });
    if (!r.ok) expect(r.errors[FORMS[k].emailKey]).toBe("Escribe un correo electrónico válido.");
    expect(t.leads).toHaveLength(0);
  });

  it.each(KEYS)("%s: sin aceptar la política de privacidad no se envía", async (k) => {
    const t = bigElephant(publishedAll());
    const r = await send(t, k, { consent: false });
    expect(r).toMatchObject({ ok: false, errors: { consent: "Para enviarlo, acepta la política de privacidad." } });
    expect(t.leads).toHaveLength(0);
  });

  it("contratacion: la casilla obligatoria y la opción fuera de lista se rechazan; onboarding: teléfono y número raros", async () => {
    const t = bigElephant(publishedAll());
    const a = await send(t, "contratacion", { values: { ...FORMS.contratacion.valid, f4: false, f3: "Plan inventado" } });
    expect(a).toMatchObject({ ok: false, errors: { f4: "Marca esta casilla para continuar.", f3: "Elige una de las opciones de la lista." } });
    const b = await send(t, "onboarding", { values: { ...FORMS.onboarding.valid, f4: "muchos" } });
    expect(b).toMatchObject({ ok: false, errors: { f4: "Escribe un número." } });
    const c = await send(t, "contacto", { values: { ...FORMS.contacto.valid, f2: "abc" } });
    expect(c).toMatchObject({ ok: false, errors: { f2: "Escribe un teléfono válido." } });
    const d = await send(t, "solicitar-demostracion", { values: { ...FORMS["solicitar-demostracion"].valid, f4: "31/02/2027" }, captchaToken: CF_DUMMY_TOKEN });
    expect(d).toMatchObject({ ok: false, errors: { f4: "Escribe una fecha válida." } });
    expect(t.leads).toHaveLength(0);
  });

  it("prueba-gratuita: la opción elegida solo vale si está en la lista", async () => {
    const t = bigElephant(publishedAll());
    const r = await send(t, "prueba-gratuita", { values: { ...FORMS["prueba-gratuita"].valid, f3: "Inventada" } });
    expect(r).toMatchObject({ ok: false, errors: { f3: "Elige una de las opciones de la lista." } });
  });

  it("formulario inexistente: NOT_FOUND; envío enorme: BAD_REQUEST", async () => {
    const t = bigElephant(publishedAll());
    await expect(processStudioSubmission({ slug: "no-existe", blockId: "frm", values: {}, elapsedMs: 9000 } as never, "1.1.1.1", t.deps)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(send(t, "contacto", { values: { f3: "x".repeat(21_000) } })).rejects.toBeInstanceOf(StudioSubmitError);
  });
});

describe("big-elephant · formularios: confirmación, destino y tratamiento de datos", () => {
  it.each(KEYS)("%s: envío válido crea UN lead en el CRM con las respuestas y devuelve su mensaje de confirmación", async (k) => {
    const t = bigElephant(publishedAll(), { captchaConfig: async () => ({ siteKey: CF_SITE_PASS, secretKey: CF_SECRET_PASS }) });
    const r = await send(t, k, { captchaToken: CF_DUMMY_TOKEN });
    expect(r).toMatchObject({ ok: true, id: 1, message: FORMS[k].form.successMessage });
    expect(t.leads).toHaveLength(1);
    const lead = t.leads[0];
    expect(lead.email).toBe(String(FORMS[k].valid[FORMS[k].emailKey as "f1"]).toLowerCase());
    expect(lead.message).toContain(`Formulario: ${FORMS[k].form.title}`);
    expect(lead.message).toContain(`Origen: /${FORMS[k].slug}`);
    expect(lead.message).toContain("Consentimiento RGPD: aceptado el");
    // Constancia del envío ligada al lead, con huella de IP y nunca la IP
    expect(t.subs[0]).toMatchObject({ leadId: 1, slug: FORMS[k].slug, blockId: "frm", duplicate: false });
    expect(JSON.stringify(t.subs[0])).not.toContain("203.0.113.7");
  });

  it("los datos de la persona llegan al lead en sus campos (nombre, teléfono, empresa) y el resto al mensaje", async () => {
    const t = bigElephant(publishedAll());
    await send(t, "onboarding");
    expect(t.leads[0]).toMatchObject({ name: "Luis Ficticio", company: "Empresa Ficticia SL" });
    expect(t.leads[0].message).toContain("Sector: Servicios");
    expect(t.leads[0].message).toContain("Número de usuarios: 12");
    await send(t, "contacto");
    expect(t.leads[1]).toMatchObject({ name: "Ana Prueba", phone: "+34 600 000 000" });
  });

  it("el consentimiento se registra con el texto exacto que vio la persona y el origen del formulario", async () => {
    const t = bigElephant(publishedAll());
    await send(t, "contacto");
    expect(t.consents).toHaveLength(1);
    expect(t.consents[0]).toMatchObject({ email: "ana.prueba@ejemplo.invalid", leadId: 1, source: "form:contacto:frm" });
    expect(t.consents[0].boxes).toEqual([{ purpose: "privacy", text: DEFAULT_FORM_CONSENT_TEXT, given: true }]);
  });

  it.each(["onboarding", "solicitar-demostracion", "prueba-gratuita"] as const)("%s: consentimiento comercial SEPARADO y opcional (sin marcar: se anota que NO lo dio)", async (k) => {
    const t = bigElephant(publishedAll(), { captchaConfig: async () => ({ siteKey: CF_SITE_PASS, secretKey: CF_SECRET_PASS }) });
    const base = { captchaToken: CF_DUMMY_TOKEN };
    // sin marcar
    expect(await send(t, k, base)).toMatchObject({ ok: true });
    expect(t.consents[0].boxes).toEqual([
      { purpose: "privacy", text: DEFAULT_FORM_CONSENT_TEXT, given: true },
      { purpose: "marketing_email", text: DEFAULT_FORM_MARKETING_TEXT, given: false },
    ]);
    expect(t.subs[0].marketing).toMatchObject({ given: false });
    // marcada (otra persona, otro correo)
    const other = { ...FORMS[k].valid, [FORMS[k].emailKey]: "otra.persona@ejemplo.invalid" } as Record<string, string>;
    expect(await send(t, k, { ...base, values: other, marketingConsent: true })).toMatchObject({ ok: true });
    expect(t.consents[1].boxes.find((b) => b.purpose === "marketing_email")).toMatchObject({ given: true });
    expect(t.leads[1].message).toContain("ACEPTADAS");
  });

  it.each(["contacto", "contratacion"] as const)("%s: no ofrece casilla comercial; un navegador no puede forzarla", async (k) => {
    const t = bigElephant(publishedAll());
    await send(t, k, { marketingConsent: true });
    expect(t.subs[0].marketing).toBeNull();
    expect(t.consents[0].boxes.map((b) => b.purpose)).toEqual(["privacy"]);
  });

  it("notifyOwner: avisa solo en los formularios que lo activan, con el lead y la página; un fallo no rompe el envío", async () => {
    const t = bigElephant(publishedAll(), { captchaConfig: async () => ({ siteKey: CF_SITE_PASS, secretKey: CF_SECRET_PASS }) });
    for (const k of KEYS) await send(t, k, { captchaToken: CF_DUMMY_TOKEN }, `203.0.113.${KEYS.indexOf(k) + 10}`);
    await Promise.resolve();
    expect(t.owner.map((o) => o.page).sort()).toEqual(["/contacto", "/contratacion", "/onboarding", "/prueba-gratuita", "/solicitar-demostracion"]);
    expect(t.owner[0]).toMatchObject({ leadId: expect.any(Number), duplicate: false });
    const boom = bigElephant(publishedAll(), { notifyOwner: async () => { throw new Error("correo caído"); } });
    expect(await send(boom, "contacto")).toMatchObject({ ok: true });
    expect(boom.leads).toHaveLength(1);
  });

  it("mismo correo en el mismo formulario: no duplica el lead, se anota y el aviso marca duplicado", async () => {
    const t = bigElephant(publishedAll());
    await send(t, "contacto");
    await send(t, "contacto", {}, "203.0.113.8");
    expect(t.leads).toHaveLength(1);
    expect(t.notes).toHaveLength(1);
    expect(t.subs[1]).toMatchObject({ leadId: 1, duplicate: true });
    expect(t.owner[1]).toMatchObject({ duplicate: true });
  });

  it("el idioma/origen: página y UTM saneados quedan en el lead", async () => {
    const t = bigElephant(publishedAll());
    await send(t, "contacto", { meta: { page: "/es/contacto", utm: { source: "linkedin<b>", campaign: "otoño" } } });
    expect(t.leads[0].message).toContain("Origen: /es/contacto");
    expect(t.leads[0].message).toContain("UTM source: linkedinb");
    expect(t.consents[0].locale).toBe("es");
  });
});

describe("big-elephant · protección antirrobots existente (honeypot, tiempo mínimo, límite)", () => {
  it("campo trampa relleno o envío demasiado rápido: respuesta de éxito falsa, nada guardado ni avisado", async () => {
    const t = bigElephant(publishedAll());
    expect(await send(t, "contacto", { website: "http://spam.invalid" })).toMatchObject({ ok: true, id: 0 });
    expect(await send(t, "contacto", { elapsedMs: FORM_MIN_FILL_MS - 1 })).toMatchObject({ ok: true, id: 0 });
    expect(t.leads).toHaveLength(0);
    expect(t.subs).toHaveLength(0);
    expect(t.owner).toHaveLength(0);
  });

  it("límite por visitante: el cuarto envío seguido desde la misma IP da TOO_MANY_REQUESTS; otra IP y otro formulario no se ven afectados", async () => {
    const t = bigElephant(publishedAll());
    for (let i = 0; i < 3; i++) await send(t, "contacto", { values: { ...FORMS.contacto.valid, f1: `p${i}@ejemplo.invalid` } });
    await expect(send(t, "contacto")).rejects.toMatchObject({ code: "TOO_MANY_REQUESTS" });
    expect(await send(t, "contacto", { values: { ...FORMS.contacto.valid, f1: "otra@ejemplo.invalid" } }, "198.51.100.1")).toMatchObject({ ok: true });
    expect(await send(t, "onboarding")).toMatchObject({ ok: true });
  });
});

describe("antirrobots: acceso del visitante a la clave pública (authGuard)", () => {
  const run = async (url: string) => {
    const next = vi.fn();
    const res: any = { status: vi.fn(() => res), json: vi.fn() };
    await createAuthGuardMiddleware(true)({ url, headers: {}, cookies: {} } as never, res, next);
    return { next, res };
  };

  it("public.studioFormCaptcha está en la lista blanca (antes un visitante sin sesión recibía 401)", async () => {
    expect(PUBLIC_TRPC_ROUTES.has("public.studioFormCaptcha")).toBe(true);
    const { next, res } = await run("/api/trpc/public.studioFormCaptcha?batch=1&input=%7B%7D");
    expect(next).toHaveBeenCalledOnce();
    expect(res.status).not.toHaveBeenCalled();
  });

  it("también dentro de un lote con otras lecturas públicas, y el envío del formulario (public.submitLead) sigue público", async () => {
    expect((await run("/api/trpc/public.getTheme,public.studioFormCaptcha?batch=1")).next).toHaveBeenCalledOnce();
    expect((await run("/api/trpc/public.submitLead?batch=1")).next).toHaveBeenCalledOnce();
  });

  it("sigue cerrado lo que no es público: un lote que mezcla una ruta privada da 401", async () => {
    expect(PUBLIC_TRPC_ROUTES.has("crm.leads.list")).toBe(false);
    const { next, res } = await run("/api/trpc/public.studioFormCaptcha,crm.leads.list?batch=1");
    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(401);
  });
});

describe("antirrobots: Turnstile de extremo a extremo con claves de PRUEBA y proveedor simulado", () => {
  const ring: Keyring = { keys: new Map([["k1", Buffer.alloc(32, 9)]]), activeId: "k1" };
  const vault = (store = new MemoryCredentialStore()) => new IntegrationVault(store, () => "big-elephant", () => ring);

  /** Cloudflare simulado: con secreto de prueba «pasa» acepta solo el token ficticio; con «falla» rechaza siempre. */
  const calls: Array<{ url: string; body: URLSearchParams }> = [];
  const cloudflare = (async (url: string, init: { body: URLSearchParams }) => {
    calls.push({ url, body: init.body });
    const ok = init.body.get("secret") === CF_SECRET_PASS && init.body.get("response") === CF_DUMMY_TOKEN;
    return { ok: true, json: async () => ({ success: ok }) };
  }) as unknown as typeof fetch;

  async function configured() {
    const v = vault();
    await v.save(TURNSTILE_PROVIDER, { siteKey: CF_SITE_PASS, secretKey: CF_SECRET_PASS }, "prueba");
    return v;
  }
  const withCaptcha = async (v: IntegrationVault, over: Partial<SubmitDeps> = {}) =>
    bigElephant(publishedAll(), {
      captchaConfig: () => readCaptchaConfig(v),
      verifyCaptcha: (tok, sec, ip) => verifyTurnstile(tok, sec, ip, cloudflare),
      ...over,
    });

  it("la clave pública sale de la bóveda de la empresa (lo que devuelve public.studioFormCaptcha) y la secreta nunca se expone", async () => {
    const cfg = await readCaptchaConfig(await configured());
    expect({ siteKey: cfg?.siteKey ?? null }).toEqual({ siteKey: CF_SITE_PASS });
    expect(await readCaptchaConfig(vault())).toBeNull();
  });

  it("token válido: se acepta, se llama a siteverify con el secreto de la empresa y la IP, y se crea el lead", async () => {
    calls.length = 0;
    const t = await withCaptcha(await configured());
    expect(await send(t, "solicitar-demostracion", { captchaToken: CF_DUMMY_TOKEN })).toMatchObject({ ok: true, id: 1 });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("https://challenges.cloudflare.com/turnstile/v0/siteverify");
    expect(calls[0].body.get("secret")).toBe(CF_SECRET_PASS);
    expect(calls[0].body.get("remoteip")).toBe("203.0.113.7");
    expect(t.leads).toHaveLength(1);
  });

  it("sin token, token falso o secreto «siempre falla»: error de captcha y nada guardado", async () => {
    const t = await withCaptcha(await configured());
    for (const captchaToken of [undefined, "", "token-inventado"]) {
      const r = await send(t, "solicitar-demostracion", { captchaToken });
      expect(r).toMatchObject({ ok: false });
      if (!r.ok) expect(r.errors.captcha).toMatch(/robot/);
    }
    const bad = vault();
    await bad.save(TURNSTILE_PROVIDER, { siteKey: CF_SITE_PASS, secretKey: CF_SECRET_FAIL }, "prueba");
    const t2 = await withCaptcha(bad);
    expect(await send(t2, "solicitar-demostracion", { captchaToken: CF_DUMMY_TOKEN })).toMatchObject({ ok: false, errors: { captcha: expect.any(String) } });
    expect(t.leads).toHaveLength(0);
    expect(t2.leads).toHaveLength(0);
  });

  it("falla cerrado: activado sin claves o con la bóveda caída no acepta nada y deja la alerta (sin datos personales)", async () => {
    const alerts: string[] = [];
    const sinClaves = await withCaptcha(vault(), { onCaptchaUnavailable: (r) => void alerts.push(r) });
    expect(await send(sinClaves, "solicitar-demostracion", { captchaToken: CF_DUMMY_TOKEN })).toMatchObject({ ok: false, errors: { captcha: expect.stringContaining("no está disponible") } });
    const caida = bigElephant(publishedAll(), { captchaConfig: async () => { throw new Error("bóveda caída"); }, onCaptchaUnavailable: (r) => void alerts.push(r) });
    expect(await send(caida, "solicitar-demostracion", { captchaToken: CF_DUMMY_TOKEN })).toMatchObject({ ok: false });
    expect(alerts).toEqual(["not_configured", "vault_error"]);
    expect(sinClaves.leads.length + caida.leads.length).toBe(0);
  });

  it("los formularios SIN captcha activado no piden token ni llaman a Cloudflare, tenga o no claves la empresa", async () => {
    calls.length = 0;
    const t = await withCaptcha(await configured());
    expect(await send(t, "contacto")).toMatchObject({ ok: true });
    expect(await send(t, "onboarding")).toMatchObject({ ok: true });
    expect(calls).toHaveLength(0);
  });

  it("el captcha no sustituye a lo demás: el campo trampa se resuelve antes y no gasta una verificación", async () => {
    calls.length = 0;
    const t = await withCaptcha(await configured());
    expect(await send(t, "solicitar-demostracion", { website: "x", captchaToken: CF_DUMMY_TOKEN })).toMatchObject({ ok: true, id: 0 });
    expect(calls).toHaveLength(0);
    // y un error de validación tampoco gasta verificación ni lead
    expect(await send(t, "solicitar-demostracion", { values: {}, captchaToken: CF_DUMMY_TOKEN })).toMatchObject({ ok: false });
    expect(calls).toHaveLength(0);
  });

  it("verifyTurnstile: red caída, HTTP de error y token enorme = no verificado, sin lanzar", async () => {
    const down = (async () => { throw new Error("red"); }) as unknown as typeof fetch;
    const http500 = (async () => ({ ok: false, json: async () => ({ success: true }) })) as unknown as typeof fetch;
    expect(await verifyTurnstile(CF_DUMMY_TOKEN, CF_SECRET_PASS, "1.1.1.1", down)).toBe(false);
    expect(await verifyTurnstile(CF_DUMMY_TOKEN, CF_SECRET_PASS, "1.1.1.1", http500)).toBe(false);
    expect(await verifyTurnstile("x".repeat(3000), CF_SECRET_PASS, "1.1.1.1", cloudflare)).toBe(false);
  });
});
