/** CAP-20 · servicio: ciclo de vida, vista previa del alcance con confirmación, publicación a páginas ya publicadas, reversión, aislamiento y permisos. */
import { describe, it, expect, beforeEach } from "vitest";
import { createBlock, type PageBlock } from "../shared/pageBlocks";
import { collectGlobalRefs } from "../shared/studio/globalBlocks";
import { blocksToHtml } from "./_core/pageBlocks";
import { MemoryGlobalsRepo } from "./studioGlobalBlocksMemoryRepo";
import {
  GlobalBlocksError, assertRefsPublishable, createGlobal, deleteGlobal, discardGlobalDraft, globalScope, globalVersions, listGlobals, publishGlobal, resolveBlocks,
  revertGlobalDraft, saveGlobalDraft, unlinkCopy, unpublishGlobal,
} from "./studioGlobalBlocksService";
import { GLOBAL_BLOCKS_LEVELS, studioLevelAllowed, studioLevelFor, type StudioLevel } from "./internalTenants/studioPermissions";

const actor = { id: "7" };
const text = (title: string): PageBlock => createBlock("text", { title, html: `<p>${title}</p>` }) as PageBlock;
const ref = (key: string, id = "r1"): PageBlock => ({ id, type: "global_ref", data: { globalKey: key, accent: "auto" } }) as PageBlock;
const titles = (b: PageBlock[]) => b.map((x) => (x.data as { title?: string }).title ?? x.type);
const fail = async (p: Promise<unknown>, code: string) => {
  const e = await p.then(() => null, (x) => x as GlobalBlocksError);
  expect(e, `debía fallar con ${code}`).toBeInstanceOf(GlobalBlocksError);
  expect(e!.code).toBe(code);
  return e!;
};

let repo: MemoryGlobalsRepo;
beforeEach(() => { repo = new MemoryGlobalsRepo(); });

async function mkPublished(name = "CTA final", title = "Habla con nosotros") {
  const g = await createGlobal(repo, actor, { name, blocks: [text(title)], category: "cta" });
  await publishGlobal(repo, actor, { id: g.id });
  return g;
}

describe("crear y guardar el borrador", () => {
  it("nace en borrador, con clave estable y sin tocar la web; el contenido se valida y sanea como una página", async () => {
    const g = await createGlobal(repo, actor, { name: "  FAQ   general ", blocks: [text("Preguntas")] });
    expect(g).toMatchObject({ key: "faq-general", name: "FAQ general", status: "draft", published: null, publishedVersion: 0 });
    await fail(createGlobal(repo, actor, { name: "", blocks: [text("x")] }), "INVALID");
    await fail(createGlobal(repo, actor, { name: "Vacío", blocks: [] }), "INVALID");
    await fail(createGlobal(repo, actor, { name: "Con otro", blocks: [ref("faq-general")] }), "INVALID");
    expect((await createGlobal(repo, actor, { name: "FAQ general", blocks: [text("otra")] })).key).toBe("faq-general-2");
  });

  it("guardar cambia solo el borrador y exige el contador vigente: otra sesión que guardó antes provoca un conflicto, no una pérdida", async () => {
    const g = await mkPublished();
    const s1 = await saveGlobalDraft(repo, actor, { id: g.id, expectedVersion: g.version, blocks: [text("Nuevo borrador")] });
    expect(titles(s1.draft)).toEqual(["Nuevo borrador"]);
    expect(titles(s1.published!)).toEqual(["Habla con nosotros"]);
    const e = await fail(saveGlobalDraft(repo, actor, { id: g.id, expectedVersion: g.version, blocks: [text("Pisando")] }), "CONFLICT");
    expect(e.detail?.currentVersion).toBe(s1.version);
    expect(titles((await repo.getById(g.id))!.draft)).toEqual(["Nuevo borrador"]);
  });

  it("descartar el borrador vuelve a lo publicado; sin publicación previa no hay a qué volver", async () => {
    const nuevo = await createGlobal(repo, actor, { name: "Solo borrador", blocks: [text("x")] });
    await fail(discardGlobalDraft(repo, actor, nuevo.id), "INVALID");
    const g = await mkPublished("Otro", "Original");
    await saveGlobalDraft(repo, actor, { id: g.id, expectedVersion: g.version, blocks: [text("Cambio")] });
    expect(titles((await discardGlobalDraft(repo, actor, g.id)).draft)).toEqual(["Original"]);
  });
});

describe("vista previa del alcance y publicación", () => {
  async function web() {
    const g = await mkPublished();
    repo.addPage({ slug: "inicio", title: "Inicio", published: [text("Hola"), ref(g.key, "r1")] });
    repo.addPage({ slug: "tienda", title: "Tienda", published: [ref(g.key, "r2")] });
    repo.addPage({ slug: "nueva", title: "Nueva", isPublished: false, published: [], draft: [ref(g.key, "r3")] });
    repo.addPage({ slug: "blog", title: "Blog", published: [text("x")], draft: [text("x"), ref(g.key, "r4")] });
    return g;
  }

  it("el alcance lista páginas publicadas (cambia la web), borradores y páginas sin publicar", async () => {
    const g = await web();
    const s = await globalScope(repo, g.id);
    expect(s.livePages.map((p) => p.slug)).toEqual(["Inicio", "Tienda"].map((t) => ({ Inicio: "inicio", Tienda: "tienda" })[t]));
    expect(s.draftPages.map((p) => [p.slug, p.reason]).sort()).toEqual([["blog", "draft"], ["nueva", "draft"]]);
    const list = await listGlobals(repo);
    expect(list[0]).toMatchObject({ livePages: 2, draftPages: 2, pending: false, status: "published", blocksArePublished: true });
  });

  it("publicar exige confirmar el alcance; si el alcance cambió desde que se revisó, se rechaza y hay que revisarlo de nuevo", async () => {
    const g = await web();
    await saveGlobalDraft(repo, actor, { id: g.id, expectedVersion: g.version, blocks: [text("Texto nuevo")] });
    const e1 = await fail(publishGlobal(repo, actor, { id: g.id }), "CONFIRM_REQUIRED");
    expect(e1.detail?.scope?.livePages).toHaveLength(2);
    await fail(publishGlobal(repo, actor, { id: g.id, confirmLivePages: 1 }), "SCOPE_CHANGED");
    expect(titles((await repo.getById(g.id))!.published!)).toEqual(["Habla con nosotros"]); // nada cambió
    const ok = await publishGlobal(repo, actor, { id: g.id, confirmLivePages: 2, note: "  Nuevo texto  " });
    expect(ok.publishedVersion).toBe(2);
  });

  it("publicar se refleja en las páginas YA publicadas: la web ve el contenido nuevo, su HTML resumido se regenera y la fecha se mueve", async () => {
    const g = await web();
    await saveGlobalDraft(repo, actor, { id: g.id, expectedVersion: g.version, blocks: [text("Texto nuevo")] });
    // Antes de publicar, la web sigue viendo lo publicado
    expect(titles(await resolveBlocks(repo, repo.pages[0].published))).toEqual(["Hola", "Habla con nosotros"]);
    await publishGlobal(repo, actor, { id: g.id, confirmLivePages: 2 });
    expect(titles(await resolveBlocks(repo, repo.pages[0].published))).toEqual(["Hola", "Texto nuevo"]);
    expect(titles(await resolveBlocks(repo, repo.pages[1].published))).toEqual(["Texto nuevo"]);
    expect(repo.pages[0].content).toContain("Texto nuevo");
    expect(repo.pages[1].updatedAt).toBeGreaterThan(0);
    // La página sin publicar y los borradores no se tocan (cambiarán cuando se publiquen)
    expect(repo.pages[2].content).toBe("");
    // Las páginas solo guardan la referencia: no se duplicó contenido
    expect(collectGlobalRefs(repo.pages[0].published).map((r) => r.key)).toEqual([g.key]);
    expect(blocksToHtml(repo.pages[0].published)).not.toContain("Texto nuevo");
  });

  it("publicar un global que nadie usa no pide confirmación; registra versión, autor y páginas afectadas", async () => {
    const g = await createGlobal(repo, actor, { name: "Sin uso", blocks: [text("a")] });
    expect(await publishGlobal(repo, actor, { id: g.id })).toMatchObject({ publishedVersion: 1 });
    const v = await globalVersions(repo, g.id);
    expect(v).toHaveLength(1);
    expect(v[0]).toMatchObject({ versionNumber: 1, action: "publish", author: "7", isCurrent: true, blockCount: 1, affected: [] });
  });

  it("el registro de cambios apunta a las páginas afectadas y conserva solo las últimas versiones", async () => {
    const g = await web();
    let version = g.version;
    for (let i = 0; i < 33; i++) {
      const s = await saveGlobalDraft(repo, actor, { id: g.id, expectedVersion: version, blocks: [text(`v${i}`)] });
      version = s.version;
      await publishGlobal(repo, actor, { id: g.id, confirmLivePages: 2 });
    }
    const v = await globalVersions(repo, g.id);
    expect(v).toHaveLength(30);
    expect(v[0].affected.filter((a) => a.live).map((a) => a.slug).sort()).toEqual(["inicio", "tienda"]);
    expect(v[0].affected.filter((a) => !a.live).map((a) => a.slug).sort()).toEqual(["blog", "nueva"]);
  });
});

describe("reversión", () => {
  it("recupera una versión anterior como BORRADOR sin cambiar la web, y publicarla la restituye", async () => {
    const g = await mkPublished("Reversible", "Versión 1");
    repo.addPage({ slug: "inicio", title: "Inicio", published: [ref(g.key)] });
    let s = await saveGlobalDraft(repo, actor, { id: g.id, expectedVersion: g.version, blocks: [text("Versión 2")] });
    await publishGlobal(repo, actor, { id: g.id, confirmLivePages: 1 });
    expect(titles(await resolveBlocks(repo, repo.pages[0].published))).toEqual(["Versión 2"]);
    s = await revertGlobalDraft(repo, actor, g.id, 1);
    expect(titles(s.draft)).toEqual(["Versión 1"]);
    expect(titles(await resolveBlocks(repo, repo.pages[0].published))).toEqual(["Versión 2"]); // la web no cambia hasta publicar
    await publishGlobal(repo, actor, { id: g.id, confirmLivePages: 1 });
    expect(titles(await resolveBlocks(repo, repo.pages[0].published))).toEqual(["Versión 1"]);
    expect(repo.pages[0].content).toContain("Versión 1");
    await fail(revertGlobalDraft(repo, actor, g.id, 99), "NOT_FOUND");
  });
});

describe("retirar, eliminar y desvincular sin romper páginas", () => {
  it("retirar quita el bloque de la web (las páginas siguen enteras), conserva el contenido y se puede volver a publicar", async () => {
    const g = await mkPublished("Retirable", "Contenido");
    repo.addPage({ slug: "inicio", title: "Inicio", published: [createBlock("text", { title: "Mi página", html: "<p>x</p>" }) as PageBlock, ref(g.key)] });
    await fail(unpublishGlobal(repo, actor, { id: g.id }), "CONFIRM_REQUIRED");
    await unpublishGlobal(repo, actor, { id: g.id, confirmLivePages: 1 });
    expect(titles(await resolveBlocks(repo, repo.pages[0].published))).toEqual(["Mi página"]);
    expect(repo.pages[0].content).not.toContain("Contenido");
    // La página no puede publicarse apuntando a un global retirado, y se explica qué hacer
    await expect(assertRefsPublishable(repo, repo.pages[0].published)).rejects.toThrow(/no está publicado/);
    await publishGlobal(repo, actor, { id: g.id, confirmLivePages: 1 });
    expect(titles(await resolveBlocks(repo, repo.pages[0].published))).toEqual(["Mi página", "Contenido"]);
    await expect(assertRefsPublishable(repo, repo.pages[0].published)).resolves.toBeUndefined();
  });

  it("no se elimina un global en uso salvo desvinculando en todas las páginas: cada una conserva su contenido como copia", async () => {
    const g = await mkPublished("Efímero", "Contenido vigente");
    repo.addPage({ slug: "a", title: "A", published: [ref(g.key, "r1")] });
    repo.addPage({ slug: "b", title: "B", published: [], draft: [text("x"), ref(g.key, "r2")] });
    const e = await fail(deleteGlobal(repo, actor, { id: g.id }), "IN_USE");
    expect(e.detail?.scope?.totalUses).toBe(2);
    await fail(deleteGlobal(repo, actor, { id: g.id, unlinkAll: true }), "CONFIRM_REQUIRED");
    const r = await deleteGlobal(repo, actor, { id: g.id, unlinkAll: true, confirmLivePages: 1 });
    expect(r.unlinked).toEqual({ published: ["a"], drafts: ["b"] });
    expect(await repo.getById(g.id)).toBeNull();
    expect(titles(repo.pages[0].published)).toEqual(["Contenido vigente"]);
    expect(titles(repo.pages[1].draft!)).toEqual(["x", "Contenido vigente"]);
    expect(repo.pages[0].published.some((b) => b.type === "global_ref")).toBe(false);
    expect(repo.pages[0].content).toContain("Contenido vigente");
  });

  it("eliminar uno sin uso se hace sin más, y una referencia colgante (global inexistente) no rompe la resolución ni la lista", async () => {
    const g = await createGlobal(repo, actor, { name: "Sin uso", blocks: [text("a")] });
    await deleteGlobal(repo, actor, { id: g.id });
    expect(await listGlobals(repo)).toEqual([]);
    expect(titles(await resolveBlocks(repo, [text("Pág"), ref("ya-no-existe")]))).toEqual(["Pág"]);
    await expect(assertRefsPublishable(repo, [ref("ya-no-existe")])).rejects.toThrow(/ya no existe/);
    await expect(assertRefsPublishable(repo, [ref("")])).rejects.toThrow(/sin elegir/);
    await fail(unlinkCopy(repo, { key: "ya-no-existe" }), "NOT_FOUND");
  });

  it("«Desvincular» una referencia da una copia independiente con ids nuevos y el acento aplicado, sin cambiar nada en el servidor", async () => {
    const g = await mkPublished("Copiable", "Texto");
    const before = JSON.stringify(await repo.list());
    const copy = await unlinkCopy(repo, { key: g.key, accent: "dark" });
    expect(titles(copy)).toEqual(["Texto"]);
    expect(copy[0].style?.background).toBe("dark");
    expect(copy[0].id).not.toBe(g.draft[0].id);
    expect(JSON.stringify(await repo.list())).toBe(before);
  });
});

describe("aislamiento entre empresas", () => {
  it("cada empresa tiene sus propios globales: la misma clave en otra empresa nunca muestra, lista ni modifica los de la primera", async () => {
    const empresaB = new MemoryGlobalsRepo();
    const a = await mkPublished("CTA final", "Contenido de A");
    const b = await createGlobal(empresaB, { id: "9" }, { name: "CTA final", blocks: [text("Contenido de B")] });
    await publishGlobal(empresaB, { id: "9" }, { id: b.id });
    expect(a.key).toBe(b.key);
    const page = [ref(a.key)];
    expect(titles(await resolveBlocks(repo, page))).toEqual(["Contenido de A"]);
    expect(titles(await resolveBlocks(empresaB, page))).toEqual(["Contenido de B"]);
    // Una empresa sin ese global no ve nada del de otra
    const vacia = new MemoryGlobalsRepo();
    expect(await resolveBlocks(vacia, page)).toEqual([]);
    await expect(assertRefsPublishable(vacia, page)).rejects.toThrow(/ya no existe/);
    // Editar o eliminar en B no toca A
    await saveGlobalDraft(empresaB, { id: "9" }, { id: b.id, expectedVersion: b.version, blocks: [text("B editado")] });
    await deleteGlobal(empresaB, { id: "9" }, { id: b.id });
    expect(titles((await repo.getById(a.id))!.published!)).toEqual(["Contenido de A"]);
    expect((await listGlobals(repo)).map((g) => g.name)).toEqual(["CTA final"]);
  });

  it("la lista y el uso de una empresa no incluyen las páginas de otra", async () => {
    const empresaB = new MemoryGlobalsRepo();
    const a = await mkPublished("Compartido", "x");
    empresaB.addPage({ slug: "ajena", title: "Ajena", published: [ref(a.key)] });
    repo.addPage({ slug: "propia", title: "Propia", published: [ref(a.key)] });
    expect((await globalScope(repo, a.id)).livePages.map((p) => p.slug)).toEqual(["propia"]);
  });
});

describe("permisos", () => {
  const caps = (...c: string[]) => new Set(c) as never;
  it("leer y editar borradores = edición; publicar o retirar = publicación; eliminar = administración; lo no clasificado falla cerrado", () => {
    const level = (p: string) => studioLevelFor(`studioGlobalBlocks.${p}`);
    for (const p of ["list", "get", "scope", "versions", "versionPreview", "create", "saveDraft", "discardDraft", "revert", "unlinkCopy"]) expect(level(p), p).toBe("edit");
    for (const p of ["publish", "unpublish"]) expect(level(p), p).toBe("publish");
    expect(level("remove")).toBe("admin");
    expect(level("procedimientoNuevo")).toBe("admin");
    expect(Object.keys(GLOBAL_BLOCKS_LEVELS).length).toBe(13);
  });
  it("quien solo edita no puede publicar ni eliminar; quien publica no puede eliminar; el administrador puede todo", () => {
    const can = (c: string[], p: string) => studioLevelAllowed(caps(...c), studioLevelFor(`studioGlobalBlocks.${p}`) as StudioLevel);
    expect(can(["content.edit"], "saveDraft")).toBe(true);
    expect(can(["content.edit"], "publish")).toBe(false);
    expect(can(["content.edit"], "remove")).toBe(false);
    expect(can(["content.publish"], "publish")).toBe(true);
    expect(can(["content.publish"], "remove")).toBe(false);
    expect(can(["studio.admin"], "remove")).toBe(true);
    expect(can(["comms.manage"], "list")).toBe(false);
  });
});
