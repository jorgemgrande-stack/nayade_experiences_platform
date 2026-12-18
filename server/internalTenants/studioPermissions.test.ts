/**
 * Separación efectiva entre EDITAR y PUBLICAR en Elephant Studio para la sesión corporativa (Mi Big Elephant):
 * mapa procedimiento → nivel, guarda de servidor (FORBIDDEN con código estable), capacidades firmadas en el pase y en la
 * cookie de sesión, y no regresión para quien no entró desde Mi Big Elephant. Las pruebas con MySQL real están en
 * internalTenants.e2e.mysql.test.ts.
 */
import { describe, it, expect } from "vitest";
import { TRPCError } from "@trpc/server";
import { SignJWT } from "jose";
import { appRouter } from "../routers";
import { sanitizeErrorShape } from "../_core/trpc";
import type { TrpcContext } from "../_core/context";
import { readCorporateCaps, signCorporateEntry, verifyCorporateEntry } from "../_core/corporate/access";
import { runWithTenant } from "../_core/tenant";
import { effectiveCapabilities, panelRoleFor, type CorporateCapability } from "./capabilities";
import {
  CLASSIFIED_CMS_PROCEDURES,
  STUDIO_ERROR_CODE,
  StudioCapabilityError,
  studioLevelAllowed,
  studioLevelFor,
  studioPermissionsFor,
} from "./studioPermissions";

const caps = (...c: CorporateCapability[]) => new Set<CorporateCapability>(c);
const procedures = Object.keys((appRouter as unknown as { _def: { procedures: Record<string, unknown> } })._def.procedures);

describe("mapa procedimiento → nivel de Studio", () => {
  it("clasifica edición, publicación y administración crítica", () => {
    for (const p of ["cms.savePageDraft", "cms.createSitePage", "cms.pagePreview", "cms.pageEditor", "cms.setPageMeta", "cms.duplicateSitePage", "cms.discardPageDraft", "cms.saveReusableBlock", "whatsappButton.save"])
      expect(studioLevelFor(p), p).toBe("edit");
    for (const p of ["cms.publishPage", "cms.setPagePublished", "cms.restorePageVersion", "cms.setHomePage", "cms.setPageInMenu", "cms.publishPageTranslation", "cms.validatePageTranslation", "cms.createMenuItem", "whatsappButton.publish"])
      expect(studioLevelFor(p), p).toBe("publish");
    for (const p of ["cms.deleteSitePage", "cms.deleteMediaFile", "cms.updateSiteSettings", "cms.getSiteSettings", "cms.i18nSetDefaultLocale", "domains.add", "domains.setPrimary", "domains.disconnect", "redirects.create", "redirects.delete", "seoControl.dashboard"])
      expect(studioLevelFor(p), p).toBe("admin");
  });
  it("lo que no es de Studio queda fuera, y un procedimiento nuevo sin clasificar de cms.* exige administrar (fail-closed)", () => {
    for (const p of ["products.list", "accounting.summary", "public.getTenantPage", "auth.me", "cms.studioPermissions"]) expect(studioLevelFor(p), p).toBeNull();
    expect(studioLevelFor("cms.procedimientoNuevoSinClasificar")).toBe("admin");
    expect(studioLevelFor("domains.otroNuevo")).toBe("admin");
  });
  it("cada procedimiento real de cms.* está clasificado a propósito y no quedan nombres obsoletos en el mapa", () => {
    const real = procedures.filter((p) => p.startsWith("cms.")).map((p) => p.slice(4));
    const classified = new Set(CLASSIFIED_CMS_PROCEDURES);
    expect(real.filter((n) => !classified.has(n) && n !== "studioPermissions"), "procedimientos de cms.* sin clasificar").toEqual([]);
    expect(CLASSIFIED_CMS_PROCEDURES.filter((n) => !real.includes(n)), "nombres del mapa que ya no existen").toEqual([]);
    for (const p of ["whatsappButton.get", "whatsappButton.save", "whatsappButton.discard", "whatsappButton.publish"]) expect(procedures, p).toContain(p);
  });
  it("importar HTML (solo analiza y valida, no guarda ni publica) es de edición y no de administración (PR #1365)", () => {
    expect(procedures).toContain("cms.importHtmlPreview");
    expect(studioLevelFor("cms.importHtmlPreview")).toBe("edit");
    expect(studioLevelAllowed(caps("content.edit"), studioLevelFor("cms.importHtmlPreview") as "edit")).toBe(true);
  });
  it("las vistas previas y análisis sin efectos son de edición; nada que guarde borradores exige menos que edición", () => {
    for (const p of procedures.filter((x) => /^cms\.(.*Preview|savePageDraft|discardPageDraft)$/.test(x))) expect(studioLevelFor(p), p).toBe("edit");
  });
  it("todo lo mutable que cambia la web en vivo exige publicar y todo borrado definitivo, administrar", () => {
    for (const p of procedures.filter((x) => x.startsWith("cms."))) {
      if (/^cms\.(publish|setPagePublished|restore|setHomePage|setPageInMenu|validate|unvalidate)/.test(p)) expect(studioLevelFor(p), p).toBe("publish");
      if (/^cms\.delete(SitePage|MediaFile)$/.test(p)) expect(studioLevelFor(p), p).toBe("admin");
    }
  });
});

describe("niveles frente a capacidades", () => {
  it("editar: content.edit, content.publish o studio.admin; publicar: content.publish o studio.admin; administrar: solo studio.admin", () => {
    expect(studioPermissionsFor(caps("content.edit"))).toEqual({ edit: true, publish: false, admin: false });
    expect(studioPermissionsFor(caps("content.edit", "content.publish"))).toEqual({ edit: true, publish: true, admin: false });
    expect(studioPermissionsFor(caps("studio.admin"))).toEqual({ edit: true, publish: true, admin: true });
    expect(studioPermissionsFor(caps("modules.view", "usage.view", "comms.manage"))).toEqual({ edit: false, publish: false, admin: false });
    expect(studioLevelAllowed(caps("content.publish"), "admin")).toBe(false);
  });
  it("el rol de panel ya no regala administración al que solo edita o publica", () => {
    expect(panelRoleFor(caps("content.edit"))).toBe("agente");
    expect(panelRoleFor(caps("content.edit", "content.publish"))).toBe("agente");
    expect(panelRoleFor(caps("content.publish"))).toBe("agente");
    expect(panelRoleFor(caps("studio.admin"))).toBe("admin");
    expect(panelRoleFor(caps("modules.view"))).toBe("readonly");
    // Ventas por defecto edita pero no publica ni administra
    expect(studioPermissionsFor(effectiveCapabilities("sales"))).toEqual({ edit: true, publish: false, admin: false });
  });
});

const user = (role: string, email = "empleado@big.example") =>
  ({ id: 7, openId: "corp:x", email, name: "Empleado", loginMethod: "corporate", role, createdAt: new Date(), updatedAt: new Date(), lastSignedIn: new Date() }) as unknown as NonNullable<TrpcContext["user"]>;
const ctxOf = (role: string, corporate?: Set<CorporateCapability> | null): TrpcContext => ({
  user: user(role),
  req: { protocol: "https", headers: {} } as TrpcContext["req"],
  res: {} as TrpcContext["res"],
  ...(corporate !== undefined ? { corporate: corporate ? { caps: corporate } : null } : {}),
});
const forbiddenWith = async (p: Promise<unknown>) => {
  const e = (await p.then(
    () => null,
    (x) => x,
  )) as TRPCError | null;
  expect(e).toBeInstanceOf(TRPCError);
  return e!;
};

describe("guarda de servidor (sesión corporativa)", () => {
  const publish = { slug: "pagina" };
  it("editor: no publica, no despublica, no elimina y no toca dominios ni ajustes críticos (FORBIDDEN con código estable)", async () => {
    const c = appRouter.createCaller(ctxOf("agente", caps("content.edit")));
    const cases: Array<[() => Promise<unknown>, string]> = [
      [() => c.cms.publishPage(publish), "publish"],
      [() => c.cms.setPagePublished({ ...publish, isPublished: false }), "publish"],
      [() => c.cms.restorePageVersion({ ...publish, id: 1 }), "publish"],
      [() => c.cms.setHomePage(publish), "publish"],
      [() => c.cms.setPageInMenu({ ...publish, zone: "header", inMenu: true }), "publish"],
      [() => c.whatsappButton.publish(), "publish"],
      [() => c.cms.deleteSitePage(publish), "admin"],
      [() => c.cms.updateSiteSettings({} as never), "admin"],
      [() => c.cms.getSiteSettings(), "admin"],
      [() => c.domains.status(), "admin"],
      [() => c.domains.add({ domain: "ejemplo.test" } as never), "admin"],
      [() => c.redirects.list(), "admin"],
    ];
    for (const [call, level] of cases) {
      const e = await forbiddenWith(call());
      expect(e.code).toBe("FORBIDDEN");
      expect(e.cause).toBeInstanceOf(StudioCapabilityError);
      expect((e.cause as StudioCapabilityError).level).toBe(level);
    }
    const shape = sanitizeErrorShape({ message: "x", data: { code: "FORBIDDEN" } }, await forbiddenWith(c.cms.publishPage(publish)));
    expect(shape.data).toMatchObject({ appCode: STUDIO_ERROR_CODE, requiredLevel: "publish" });
    expect((await forbiddenWith(c.cms.publishPage(publish))).message).toBe("Necesitas permiso de publicación");
  });
  it("editor + publicador publica pero sigue sin eliminar ni administrar dominios", async () => {
    const c = appRouter.createCaller(ctxOf("agente", caps("content.edit", "content.publish")));
    for (const call of [() => c.cms.deleteSitePage(publish), () => c.domains.status(), () => c.cms.updateSiteSettings({} as never)]) {
      const e = await forbiddenWith(call());
      expect((e.cause as StudioCapabilityError).level).toBe("admin");
    }
  });
  it("un empleado sin capacidades de contenido no entra ni a editar", async () => {
    const c = appRouter.createCaller(ctxOf("readonly", caps("modules.view", "usage.view")));
    const e = await forbiddenWith(c.cms.pageEditor({ slug: "pagina" }));
    expect((e.cause as StudioCapabilityError).level).toBe("edit");
  });
  it("la interfaz recibe lo que puede hacer (restricted) y quien no entró por Mi Big Elephant no tiene restricción", async () => {
    expect(await appRouter.createCaller(ctxOf("agente", caps("content.edit"))).cms.studioPermissions()).toEqual({ restricted: true, edit: true, publish: false, admin: false });
    expect(await appRouter.createCaller(ctxOf("admin", caps("studio.admin"))).cms.studioPermissions()).toEqual({ restricted: true, edit: true, publish: true, admin: true });
    expect(await appRouter.createCaller(ctxOf("admin", null)).cms.studioPermissions()).toEqual({ restricted: false, edit: true, publish: true, admin: true });
    expect(await appRouter.createCaller(ctxOf("user")).cms.studioPermissions()).toEqual({ restricted: false, edit: true, publish: true, admin: true });
  });
  it("no regresión: sin capacidades corporativas en la sesión rige el permiso de siempre (un usuario sin permisos de administración no pasa, y no por esta guarda)", async () => {
    for (const ctx of [ctxOf("user"), ctxOf("user", null)]) {
      const e = await forbiddenWith(appRouter.createCaller(ctx).cms.publishPage(publish));
      expect(e.code).toBe("FORBIDDEN");
      expect(e.cause).not.toBeInstanceOf(StudioCapabilityError);
      expect(sanitizeErrorShape({ message: e.message, data: {} }, e).data).not.toHaveProperty("appCode");
    }
  });
});

describe("capacidades firmadas: pase de entrada y cookie de sesión", () => {
  const secret = "s".repeat(40);
  it("el pase lleva las capacidades reales y descarta las desconocidas; sin capacidades no restringe", async () => {
    const withCaps = await verifyCorporateEntry(await signCorporateEntry({ tid: "t", email: "a@b.c", name: "A", role: "agente", path: null, ret: null, caps: ["content.edit", "content.publish"] }, secret), secret);
    expect(withCaps?.caps?.sort()).toEqual(["content.edit", "content.publish"]);
    const forged = await new SignJWT({ typ: "es_corporate_entry", tid: "t", email: "a@b.c", name: "A", role: "agente", caps: ["content.edit", "root.todo", 7] })
      .setProtectedHeader({ alg: "HS256" }).setAudience("corporate-access").setJti("j1").setExpirationTime("60s").sign(new TextEncoder().encode(secret));
    expect((await verifyCorporateEntry(forged, secret))?.caps).toEqual(["content.edit"]);
    const legacy = await verifyCorporateEntry(await signCorporateEntry({ tid: "t", email: "a@b.c", name: "A", role: "agente", path: null, ret: null }, secret), secret);
    expect(legacy?.caps).toBeUndefined();
  });
  it("la cookie de capacidades solo vale para su persona y su empresa, y una manipulada no vale", async () => {
    const env = { CORPORATE_ACCESS_SECRET: secret } as NodeJS.ProcessEnv;
    const mk = (typ: string, tid: string, email: string, c: string[], key = secret) =>
      new SignJWT({ typ, tid, email, caps: c }).setProtectedHeader({ alg: "HS256" }).setAudience("corporate-access").setIssuedAt().setExpirationTime("60s").sign(new TextEncoder().encode(key));
    const req = (jwt: string) => ({ headers: { cookie: `a=1; es_corp_caps=${jwt}` } });
    await runWithTenant("empresa-propia", async () => {
      expect([...(await readCorporateCaps(req(await mk("es_corporate_caps", "empresa-propia", "ana@big.example", ["content.edit", "x.y"])), "ANA@big.example", env))!]).toEqual(["content.edit"]);
      expect(await readCorporateCaps(req(await mk("es_corporate_caps", "empresa-propia", "ana@big.example", ["content.edit"])), "otra@big.example", env)).toBeNull();
      expect(await readCorporateCaps(req(await mk("es_corporate_caps", "otra-empresa", "ana@big.example", ["content.edit"])), "ana@big.example", env)).toBeNull();
      expect(await readCorporateCaps(req(await mk("es_corporate_ctx", "empresa-propia", "ana@big.example", ["content.edit"])), "ana@big.example", env)).toBeNull();
      expect(await readCorporateCaps(req(await mk("es_corporate_caps", "empresa-propia", "ana@big.example", ["content.edit"], "k".repeat(40))), "ana@big.example", env)).toBeNull();
      expect(await readCorporateCaps({ headers: { cookie: "es_corp_caps=basura" } }, "ana@big.example", env)).toBeNull();
      expect(await readCorporateCaps({ headers: {} }, "ana@big.example", env)).toBeNull();
      // Sin secreto de acceso corporativo (empresas comerciales) nunca hay restricción corporativa
      expect(await readCorporateCaps(req(await mk("es_corporate_caps", "empresa-propia", "ana@big.example", ["content.edit"])), "ana@big.example", {} as NodeJS.ProcessEnv)).toBeNull();
    });
  });
});
