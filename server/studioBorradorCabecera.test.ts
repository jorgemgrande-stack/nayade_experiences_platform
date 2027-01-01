/** Borrador privado de «Cabecera y pie»: lógica con una base en memoria (la prueba con la aplicación real, en studioBorradorCabecera.mysql.test.ts). */
import { readFileSync } from "node:fs";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import {
  createChromeMenuItem, deleteChromeMenuItem, discardChromeDraft, draftFollowPage, draftPageInMenu, effectiveMenu, publishChromeDraft,
  readChromeDraft, reorderChromeMenuItems, saveChromeValues, setChromeStore, startChromeDraft, updateChromeMenuItem, CHROME_DRAFT_SETTING,
  type ChromeStore,
} from "./studioChromeDraftDb";
import { mergeMenu, type MenuEntry, type MenuZone } from "../shared/studio/chromeDraft";
import { studioLevelFor } from "./internalTenants/studioPermissions";

const entry = (id: number, label: string, url: string, sortOrder: number, parentId: number | null = null): MenuEntry =>
  ({ id, parentId, label, url, target: "_self", sortOrder, isActive: true });

let settings: Map<string, string>;
let menus: Record<MenuZone, MenuEntry[]>;
let nextRow: number;

const memory: ChromeStore = {
  readSettings: async (keys) => Object.fromEntries(keys.filter((k) => settings.has(k)).map((k) => [k, settings.get(k)!])),
  lockDraft: async () => settings.get(CHROME_DRAFT_SETTING) ?? "",
  writeDraft: async (raw) => void settings.set(CHROME_DRAFT_SETTING, raw),
  writeThemeValues: async (clean) => { for (const [k, v] of Object.entries(clean)) settings.set(k, v); },
  menu: async (zone) => menus[zone].map((e) => ({ ...e })).sort((a, b) => a.sortOrder - b.sortOrder),
  insertMenu: async (zone, e) => { const id = nextRow++; menus[zone].push({ id, ...e }); return id; },
  updateMenu: async (id, patch) => { for (const z of ["header", "footer"] as const) menus[z] = menus[z].map((e) => (e.id === id ? { ...e, ...patch } : e)); },
  deleteMenu: async (ids) => { for (const z of ["header", "footer"] as const) menus[z] = menus[z].filter((e) => !ids.includes(e.id)); },
  transaction: (fn) => fn(memory),
};

/** Lo que lee la web pública: los ajustes sin el borrador y las filas del menú. */
const published = () => JSON.stringify([Array.from(settings).filter(([k]) => k !== CHROME_DRAFT_SETTING).sort(), menus]);

beforeEach(() => {
  setChromeStore(memory);
  settings = new Map([
    ["site_footer_text", "Texto publicado"],
    ["studio_site_ui", JSON.stringify({ cta2: { label: "Entrar", url: "/acceso" } })],
  ]);
  menus = { header: [entry(1, "Inicio", "/", 10), entry(2, "Servicios", "/servicios", 20)], footer: [entry(3, "Aviso", "/aviso", 10)] };
  nextRow = 100;
});
afterAll(() => setChromeStore(null));

describe("sin borrador: todo como siempre", () => {
  it("guardar y los menús se publican al momento", async () => {
    expect(await saveChromeValues({ site_footer_text: "Nuevo" })).toEqual({ saved: ["site_footer_text"], draft: false });
    expect(settings.get("site_footer_text")).toBe("Nuevo");
    expect((await createChromeMenuItem({ label: "Blog", url: "/blog", sortOrder: 30 })).draft).toBe(false);
    await updateChromeMenuItem(1, { label: "Portada" });
    expect(menus.header.map((e) => e.label)).toEqual(["Portada", "Servicios", "Blog"]);
    expect(await draftPageInMenu("header", "Otra", ["/otra"], true)).toBe(false);
    expect(settings.has(CHROME_DRAFT_SETTING)).toBe(false);
    expect((await publishChromeDraft()).published).toBe(false);
  });

  it("un identificador de borrador ya cerrado nunca se escribe en vivo", async () => {
    await expect(updateChromeMenuItem(-1, { label: "x" })).rejects.toThrow(/ya se publicó o se descartó/);
    await expect(createChromeMenuItem({ label: "x", parentId: -1 })).rejects.toThrow(/ya se publicó/);
  });
});

describe("con borrador: lo publicado no cambia hasta publicar", () => {
  it("ajustes y menús van al borrador; publicar los aplica conservando los identificadores", async () => {
    await startChromeDraft(7);
    const before = published();
    expect((await saveChromeValues({ site_footer_text: "Del borrador", site_header_style: "centered" })).draft).toBe(true);
    await updateChromeMenuItem(2, { label: "Qué hacemos" });
    const parent = await createChromeMenuItem({ label: "Recursos", url: null, sortOrder: 30 });
    await createChromeMenuItem({ label: "Blog", url: "/blog", parentId: parent.id, sortOrder: 10 });
    await reorderChromeMenuItems([{ id: 2, sortOrder: 5 }]);
    await deleteChromeMenuItem(3);
    expect(parent).toMatchObject({ draft: true });
    expect(parent.id).toBeLessThan(0);
    expect(published()).toBe(before);
    expect((await effectiveMenu("header")).map((e) => e.label)).toEqual(["Qué hacemos", "Inicio", "Blog", "Recursos"]);
    expect(await effectiveMenu("footer")).toEqual([]);

    const r = await publishChromeDraft();
    expect(r).toMatchObject({ published: true, menus: ["header", "footer"] });
    expect(settings.get("site_footer_text")).toBe("Del borrador");
    expect(settings.get("site_header_style")).toBe("centered");
    expect(menus.header.find((e) => e.id === 2)).toMatchObject({ label: "Qué hacemos", sortOrder: 5 });
    expect(menus.header.find((e) => e.id === 1)).toMatchObject({ label: "Inicio" });
    const recursos = menus.header.find((e) => e.label === "Recursos")!;
    expect(menus.header.find((e) => e.label === "Blog")).toMatchObject({ parentId: recursos.id });
    expect(recursos.id).toBeGreaterThan(0);
    expect(menus.footer).toEqual([]);
    expect(await readChromeDraft()).toBeNull();
  });

  it("descartar no deja rastro", async () => {
    await startChromeDraft(null);
    const before = published();
    await saveChromeValues({ site_footer_text: "No" });
    await deleteChromeMenuItem(1);
    await discardChromeDraft();
    expect(published()).toBe(before);
    expect(await readChromeDraft()).toBeNull();
    expect((await effectiveMenu("header")).map((e) => e.id)).toEqual([1, 2]);
  });

  it("solo guarda lo que difiere; el estilo global se sigue publicando al momento", async () => {
    await startChromeDraft(null);
    await saveChromeValues({ site_footer_text: "Texto publicado", site_header_cta: "auto", site_bg_color: "#ffffff" });
    expect((await readChromeDraft())!.settings).toEqual({});
    expect(settings.get("site_bg_color")).toBe("#ffffff");
  });

  it("studio_site_ui se fusiona por apartado: publicar no pisa lo que cambió fuera", async () => {
    await startChromeDraft(null);
    await saveChromeValues({ studio_site_ui: JSON.stringify({ cta2: { label: "Entrar", url: "/acceso" }, login: { label: "Acceso", url: "/login" } }) });
    // Mientras tanto cambia en vivo otro apartado del mismo ajuste
    settings.set("studio_site_ui", JSON.stringify({ cta2: { label: "Área cliente", url: "/acceso" } }));
    await publishChromeDraft();
    expect(JSON.parse(settings.get("studio_site_ui")!)).toMatchObject({ cta2: { label: "Área cliente" }, login: { label: "Acceso" } });
  });

  it("publicar respeta lo que cambió en vivo y no se tocó en el borrador", async () => {
    await startChromeDraft(null);
    await updateChromeMenuItem(2, { label: "Qué hacemos" });
    // Una página cambia de dirección y otra se añade al menú publicado mientras tanto
    menus.header = menus.header.map((e) => (e.id === 2 ? { ...e, url: "/que-hacemos" } : e));
    menus.header.push(entry(9, "Nuevo en vivo", "/nuevo", 40));
    await publishChromeDraft();
    expect(menus.header.find((e) => e.id === 2)).toMatchObject({ label: "Qué hacemos", url: "/que-hacemos" });
    expect(menus.header.map((e) => e.id)).toContain(9);
  });

  it("«en el menú» de una página va al borrador y sigue a la página", async () => {
    await startChromeDraft(null);
    const before = published();
    expect(await draftPageInMenu("header", "Equipo", ["/equipo"], true)).toBe(true);
    await draftFollowPage("equipo", "nuestro-equipo");
    expect((await effectiveMenu("header")).map((e) => e.url)).toContain("/nuestro-equipo");
    await draftFollowPage("nuestro-equipo", null);
    expect((await effectiveMenu("header")).map((e) => e.url)).not.toContain("/nuestro-equipo");
    expect(published()).toBe(before);
  });

  it("un valor no válido guardado a mano no se publica ni a medias", async () => {
    await startChromeDraft(null);
    await updateChromeMenuItem(1, { label: "Cambiado" });
    const draft = (await readChromeDraft())!;
    settings.set(CHROME_DRAFT_SETTING, JSON.stringify({ ...draft, settings: { site_header_style: "inventado" } }));
    const before = published();
    await expect(publishChromeDraft()).rejects.toThrow();
    expect(published()).toBe(before);
    expect(await readChromeDraft()).not.toBeNull();
  });

  it("fusión: lo que cuelga de un enlace quitado se va con él", () => {
    const base = [entry(1, "A", "/a", 1)];
    const live = [...base, entry(2, "hijo nuevo", "/h", 2, 1)];
    expect(mergeMenu(live, base, [])).toEqual([]);
  });
});

describe("permisos y aislamiento de la web pública", () => {
  it("los menús exigen lo mismo que en el CMS; guardar, publicar y descartar, lo mismo que themeSave", () => {
    for (const p of ["createMenuItem", "updateMenuItem", "deleteMenuItem", "reorderMenuItems"]) {
      expect(studioLevelFor(`studioChromeDraft.${p}`)).toBe(studioLevelFor(`cms.${p}`));
    }
    for (const p of ["save", "start", "publish", "discard"]) expect(studioLevelFor(`studioChromeDraft.${p}`)).toBe(studioLevelFor("integrations.themeSave"));
  });

  it("sin sesión o sin permiso de administración no se puede leer ni escribir el borrador", async () => {
    const { appRouter } = await import("./routers");
    const anon = appRouter.createCaller({ user: null, req: { headers: {} }, res: {} } as never);
    const calls = [
      anon.studioChromeDraft.state(), anon.studioChromeDraft.preview({}), anon.studioChromeDraft.menu({ zone: "header" }), anon.studioChromeDraft.start(),
      anon.studioChromeDraft.publish(), anon.studioChromeDraft.discard(), anon.studioChromeDraft.save({ values: {} }), anon.studioChromeDraft.deleteMenuItem({ id: 1 }),
    ];
    for (const c of calls) await expect(c).rejects.toMatchObject({ code: expect.stringMatching(/UNAUTHORIZED|FORBIDDEN/) });
  }, 240_000);

  it("ningún procedimiento público lee el borrador", () => {
    const routers = readFileSync(new URL("./routers.ts", import.meta.url), "utf8");
    expect(routers.match(/studioChromeDraft/gi)).toHaveLength(4); // solo el import y el registro del router de administración
    const guard = readFileSync(new URL("./authGuard.ts", import.meta.url), "utf8");
    expect(guard).not.toContain("studioChromeDraft");
  });
});
