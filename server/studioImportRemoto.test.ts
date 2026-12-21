/**
 * Importación remota de Studio (server/controlPlane/studioImportOp.ts + acciones del flujo). Datos SINTÉTICOS, puertos en memoria,
 * sin BD, sin red ni Railway. Comprueba las garantías: empresa fija, ensayo obligatorio, piloto antes de lotes (≤ 8), reanudación sin
 * duplicados, reversión acotada, privacidad de la salida (solo recuentos) y que las acciones NO son ordinarias.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { keyringFromEnv } from "./_core/tenantRegistry/crypto";
import type { BackupStorage } from "./_core/ops/backupStorage";
import { sha256Hex, type ImportDeps, type ImportStore, type MediaManifestEntry, type PageGateway, type PageRecord, type PageState } from "./studioImport/engine";
import type { Downloaded } from "./studioImport/download";
import { STUDIO_BATCH_SIZE, STUDIO_SET_DIR, STUDIO_TENANT, docsHashOf, planHashOf, runStudioOp, type StudioIO, type StudioOp, type StudioParams } from "./controlPlane/studioImportOp";
import { DRILL_ALLOWED, ORDINARY_PRODUCTION_ACTIONS, isAllowedDrill } from "../scripts/deploy/esRailwayLib";

const SHA = "a".repeat(40);
const ring = keyringFromEnv({ REGISTRY_KEYS: `k1:${crypto.randomBytes(32).toString("base64")}`, REGISTRY_ACTIVE_KEY_ID: "k1" } as NodeJS.ProcessEnv);
const PNG = (tag: string) => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from(tag)]);

const memStorage = (): BackupStorage & { objects: Map<string, Buffer> } => {
  const objects = new Map<string, Buffer>();
  return {
    objects, kind: "fs", describe: () => "mem",
    putFile: async () => undefined, getFile: async () => undefined,
    putBuffer: async (k, d) => void objects.set(k, d),
    getBuffer: async (k) => objects.get(k) ?? null,
    hash: async () => ({ sha256: "", bytes: 0 }),
    list: async (p) => [...objects.keys()].filter((k) => k.startsWith(p)).map((key) => ({ key, bytes: 1 })),
    delete: async (k) => void objects.delete(k),
  };
};

class Mem {
  media: MediaManifestEntry[] = [];
  records = new Map<string, PageRecord>();
  pages = new Map<string, { title: string; metaTitle: string | null; metaDescription: string | null; isPublished: boolean; blocks: unknown[] }>();
  published: string[] = [];
  failUrl = new Set<string>();
  deps(): ImportDeps {
    let n = 0;
    const store: ImportStore = {
      findMediaBySha: async (s) => this.media.find((m) => m.sha256 === s) ?? null,
      findMediaBySourceUrl: async (u) => this.media.find((m) => m.sourceUrl === u) ?? null,
      insertMedia: async (m) => void this.media.push(m),
      getPageRecord: async (s) => this.records.get(s) ?? null,
      upsertPageRecord: async (r) => void this.records.set(r.slug, r),
      insertRun: async () => undefined,
    };
    const pages: PageGateway = {
      getState: async (slug) => {
        const p = this.pages.get(slug);
        return p ? ({ title: p.title, metaTitle: p.metaTitle, metaDescription: p.metaDescription, isPublished: p.isPublished, blocks: p.blocks } as PageState) : null;
      },
      create: async ({ slug, title }) => void this.pages.set(slug, { title, metaTitle: title, metaDescription: null, isPublished: false, blocks: [] }),
      saveDraft: async (i) => void Object.assign(this.pages.get(i.slug)!, { title: i.title, metaTitle: i.metaTitle, metaDescription: i.metaDescription, blocks: i.blocks }),
      publish: async (slug) => void this.published.push(slug),
      setInMenu: async () => undefined,
      remove: async (slug) => void this.pages.delete(slug),
    };
    const download = async (url: string): Promise<Downloaded> => {
      if (this.failUrl.has(url)) throw new Error("fallo de red simulado");
      const data = PNG(url);
      return { data, sha256: sha256Hex(data), sizeBytes: data.length, contentType: "image/png", filename: "x.png", finalUrl: url, redirects: 0 };
    };
    return { store, pages, download, storage: { put: async () => { const id = String(++n).padStart(26, "0"); return { objectId: id, url: `/files/${id}/x.png` }; } } };
  }
}

const ficha = (slug: string) => ({
  schemaVersion: 1,
  media: [{ id: "img", sourceUrl: `https://files.example.test/${slug}.png`, originalFilename: `${slug}.png`, alt: `Imagen ${slug}` }],
  pages: [{ slug, title: `Titulo inedito ${slug}`, status: "draft", blocks: [{ type: "hero", data: { title: slug, subtitle: "", imageUrl: "media:img", imageAlt: "", buttonLabel: "", buttonUrl: "" } }] }],
});
const NAMES = ["documento-essential.json", ...Array.from({ length: 10 }, (_, i) => `documento-f${String(i + 1).padStart(2, "0")}.json`)];
const slugOf = (name: string) => `secreto-${name.replace(/^documento-|\.json$/g, "")}`;
const source = () => NAMES.map((name) => ({ name, data: Buffer.from(JSON.stringify(ficha(slugOf(name)))) }));

let multi = true;
function setup(src = source()) {
  multi = true;
  const storage = memStorage();
  const mem = new Mem();
  const lines: Array<Record<string, unknown>> = [];
  const io: StudioIO = { storage, ring, fetchSource: async () => src, withDeps: (fn) => fn(mem.deps()), multiTenant: () => multi, out: (o) => void lines.push(o) };
  const run = async (op: StudioOp, p: Partial<StudioParams> = {}) => {
    const before = lines.length;
    const r = await runStudioOp({ op, apply: false, ...p }, io);
    return { code: r.code, out: lines[lines.length - 1], n: lines.length - before };
  };
  const docsHash = docsHashOf(src.map((f) => ({ name: f.name, sha256: crypto.createHash("sha256").update(f.data).digest("hex") })));
  return { storage, mem, lines, io, run, plan: planHashOf(docsHash, SHA), docsHash };
}

/** Prepara, valida y ensaya: deja listo el entorno para escribir. */
async function ready() {
  const t = setup();
  expect((await t.run("preparar", { sourceRef: "abc1234", docsHash: t.docsHash })).code).toBe(0);
  expect((await t.run("validar")).code).toBe(0);
  const e = await t.run("ensayo", { sha: SHA });
  expect(e.code).toBe(0);
  expect(e.out.huellaEnsayo).toBe(t.plan);
  return t;
}
const W = (t: { plan: string }, extra: Partial<StudioParams> = {}) => ({ sha: SHA, planHash: t.plan, apply: true, ...extra });

describe("canal privado y huellas", () => {
  it("la huella de documentos equivale a «sha256sum *.json | sha256sum» ordenado y todo se guarda CIFRADO", async () => {
    const t = setup();
    await t.run("preparar", { sourceRef: "abc1234", docsHash: t.docsHash });
    const manual = crypto.createHash("sha256").update([...NAMES].sort().map((n) => `${crypto.createHash("sha256").update(JSON.stringify(ficha(slugOf(n)))).digest("hex")}  ${n}\n`).join("")).digest("hex");
    expect(t.lines[0].huellaDocumentos).toBe(manual);
    expect(t.storage.objects.size).toBe(NAMES.length + 1);
    for (const [k, v] of t.storage.objects) {
      expect(k.startsWith(`studio-import/${STUDIO_TENANT}/`)).toBe(true);
      expect(v.toString("utf8")).not.toContain("secreto-");
    }
  });
  it("la salida pública contiene solo recuentos: ni slugs, ni títulos, ni nombres de fichero ni URLs", async () => {
    const t = await ready();
    await t.run("piloto", W(t));
    await t.run("lote", W(t, { lote: "1" }));
    await t.run("estado");
    await t.run("verificar", W(t));
    const text = JSON.stringify(t.lines);
    for (const bad of ["secreto-", "Titulo inedito", "documento-", "files.example.test", ".json"]) expect(text, bad).not.toContain(bad);
  });
  it("preparar exige exactamente un documento Essential y nombres admitidos", async () => {
    const sinPiloto = setup(source().filter((f) => !/essential/i.test(f.name)));
    expect((await sinPiloto.run("preparar", { sourceRef: "abc1234" })).code).toBe(1);
    const raro = setup([...source(), { name: "../x.json", data: Buffer.from("{}") }]);
    expect((await raro.run("preparar", { sourceRef: "abc1234" })).code).toBe(1);
    const mal = setup();
    expect((await mal.run("preparar", { sourceRef: "abc1234", docsHash: "e".repeat(64) })).code).toBe(1);
    expect(mal.storage.objects.size).toBe(0);
  });
});

describe("escritura: ensayo, huella, piloto y lotes", () => {
  it("sin ensayo previo de esa huella no se escribe nada", async () => {
    const t = setup();
    await t.run("preparar", { sourceRef: "abc1234", docsHash: t.docsHash });
    const r = await t.run("piloto", W(t));
    expect(r.code).toBe(1);
    expect(t.mem.pages.size).toBe(0);
  });
  it("una huella distinta (otros documentos u otro commit) se rechaza", async () => {
    const t = await ready();
    expect((await t.run("piloto", { ...W(t), planHash: "b".repeat(64) })).code).toBe(1);
    expect((await t.run("piloto", { ...W(t), sha: "c".repeat(40) })).code).toBe(1);
    expect(t.mem.pages.size).toBe(0);
  });
  it("los lotes exigen el piloto; la simulación del piloto no escribe; el piloto crea 1 página, 0 errores y verifica", async () => {
    const t = await ready();
    expect((await t.run("lote", W(t, { lote: "1" }))).code).toBe(1);
    expect(t.mem.pages.size).toBe(0);
    const sim = await t.run("piloto", W(t, { apply: false }));
    expect(sim.out.simulacion).toBe(true);
    expect(t.mem.pages.size).toBe(0);
    const p = await t.run("piloto", W(t));
    expect(p.code).toBe(0);
    expect(p.out).toMatchObject({ pilotoCorrecto: true, errores: 0, documentos: 1 });
    expect((p.out.paginas as Record<string, number>).created).toBe(1);
    expect(t.mem.pages.size).toBe(1);
    expect(t.mem.published).toEqual([]);
    expect([...t.mem.pages.values()].every((x) => !x.isPublished)).toBe(true);
    const again = await t.run("piloto", W(t));
    expect(again.out.piloto).toBe("ya aplicado");
    expect(t.mem.pages.size).toBe(1);
  });
  it("lote de hasta 8 fichas, el resto en el siguiente, sin duplicados al repetir y verificación individual", async () => {
    const t = await ready();
    await t.run("piloto", W(t));
    const l1 = await t.run("lote", W(t, { lote: "1" }));
    expect(l1.code).toBe(0);
    expect(l1.out.documentos).toBe(STUDIO_BATCH_SIZE);
    expect(l1.out.verificadas).toBe(STUDIO_BATCH_SIZE);
    expect(t.mem.pages.size).toBe(1 + STUDIO_BATCH_SIZE);
    const repeat = await t.run("lote", W(t, { lote: "1" }));
    expect(repeat.code).toBe(0);
    expect(t.mem.pages.size).toBe(1 + STUDIO_BATCH_SIZE);
    const l2 = await t.run("lote", W(t, { lote: "2" }));
    expect(l2.out.documentos).toBe(2);
    expect(t.mem.pages.size).toBe(NAMES.length);
    expect((await t.run("lote", W(t, { lote: "3" }))).code).toBe(1);
    const st = await t.run("estado");
    expect(st.out).toMatchObject({ piloto: "correcto", lotesCompletos: 2, lotesTotales: 2 });
    expect((await t.run("verificar", W(t))).code).toBe(0);
  });
  it("reanudación tras un error: se detiene, lo hecho no se repite y el reintento completa sin duplicar", async () => {
    const t = await ready();
    await t.run("piloto", W(t));
    t.mem.failUrl.add(`https://files.example.test/${slugOf("documento-f03.json")}.png`);
    const l1 = await t.run("lote", W(t, { lote: "1" }));
    expect(l1.code).toBe(1);
    expect(t.mem.pages.size).toBeLessThan(1 + STUDIO_BATCH_SIZE);
    const hechas = t.mem.pages.size;
    t.mem.failUrl.clear();
    const l1b = await t.run("lote", W(t, { lote: "1" }));
    expect(l1b.code).toBe(0);
    expect(t.mem.pages.size).toBe(1 + STUDIO_BATCH_SIZE);
    expect(hechas).toBeGreaterThanOrEqual(1);
  });
  it("una página existente que no creó la importación bloquea el lote sin tocarla", async () => {
    const t = await ready();
    await t.run("piloto", W(t));
    t.mem.pages.set(slugOf("documento-f02.json"), { title: "A mano", metaTitle: null, metaDescription: null, isPublished: true, blocks: [] });
    const l1 = await t.run("lote", W(t, { lote: "1" }));
    expect(l1.code).toBe(1);
    expect(t.mem.pages.get(slugOf("documento-f02.json"))!.title).toBe("A mano");
    expect(t.mem.published).toEqual([]);
  });
});

describe("reversión", () => {
  it("simula primero; retira solo borradores creados por el lote y deja las ajenas, editadas o publicadas", async () => {
    const t = await ready();
    await t.run("piloto", W(t));
    await t.run("lote", W(t, { lote: "1" }));
    const sim = await t.run("revertir", W(t, { apply: false, lote: "1" }));
    expect(sim.out).toMatchObject({ simulacion: true, fichas: 8, retiradas: 8 });
    expect(t.mem.pages.size).toBe(9);
    // una editada a mano queda bloqueada
    t.mem.pages.get(slugOf("documento-f01.json"))!.title = "Editada a mano";
    const blocked = await t.run("revertir", W(t, { lote: "1" }));
    expect(blocked.code).toBe(1);
    expect(blocked.out.bloqueadas).toMatchObject({ editada: 1 });
    expect(t.mem.pages.has(slugOf("documento-f01.json"))).toBe(true);
    expect(t.mem.pages.size).toBe(2);
    expect(t.mem.pages.has(slugOf("documento-essential.json"))).toBe(true);
  });
  it("una página publicada nunca se retira", async () => {
    const t = await ready();
    await t.run("piloto", W(t));
    t.mem.pages.get(slugOf("documento-essential.json"))!.isPublished = true;
    const r = await t.run("revertir", W(t, { lote: "piloto" }));
    expect(r.code).toBe(1);
    expect(t.mem.pages.size).toBe(1);
  });
});

describe("acciones del flujo y órdenes permitidas en restore-drill", () => {
  const wf = fs.readFileSync(path.resolve(__dirname, "../.github/workflows/deploy-elephant-source.yml"), "utf8");
  const H = "d".repeat(64);
  it("solo existen las órdenes con empresa y operador fijos; sin overwrite, publish ni empresa", () => {
    const ok = [
      `preparar --source-ref=abc1234 --docs-hash=${H}`, "validar", "estado", `ensayo --sha=${SHA}`,
      `piloto --plan-hash=${H} --sha=${SHA}`, `piloto --plan-hash=${H} --sha=${SHA} --apply`,
      `lote --lote=3 --plan-hash=${H} --sha=${SHA} --apply`, `verificar --plan-hash=${H} --sha=${SHA}`,
      `piloto-completo --source-ref=bandeja --docs-hash=${H} --sha=${SHA}`, `lotes --plan-hash=${H} --sha=${SHA}`, `preparar --source-ref=bandeja --docs-hash=${H}`,
      `revertir --lote=piloto --plan-hash=${H} --sha=${SHA}`, `revertir --lote=todo --plan-hash=${H} --sha=${SHA} --apply`,
    ];
    for (const c of ok) expect(isAllowedDrill(`node dist-cp/backup-job.js studio-import ${c}`), c).toBe(true);
    const bad = [
      `piloto --sha=${SHA} --apply`, `lote --lote=0 --plan-hash=${H} --sha=${SHA}`, `lote --plan-hash=${H} --sha=${SHA} --apply`,
      `piloto --plan-hash=${H} --sha=${SHA} --apply --publish`, `piloto --plan-hash=${H} --sha=${SHA} --overwrite`,
      `piloto --plan-hash=${H} --sha=${SHA} --tenant=otra`, `lotes --lote=2 --plan-hash=${H} --sha=${SHA}`, `lotes --plan-hash=${H}`, `piloto-completo --source-ref=bandeja --sha=${SHA}`, `ensayo`, "preparar", "estado; rm -rf /", "preparar --source-ref=abc1234",
    ];
    const set = [
      `preparar --set=adicionales --source-ref=abc1234 --docs-hash=${H}`, "validar --set=adicionales", "estado --set=adicionales", `ensayo --set=adicionales --sha=${SHA}`,
      `lotes --set=adicionales --plan-hash=${H} --sha=${SHA}`, `verificar --set=adicionales --plan-hash=${H} --sha=${SHA}`,
      `revertir --set=adicionales --lote=2 --plan-hash=${H} --sha=${SHA} --apply`,
    ];
    for (const c of set) expect(isAllowedDrill(`node dist-cp/backup-job.js studio-import ${c}`), c).toBe(true);
    bad.push(`piloto --set=adicionales --plan-hash=${H} --sha=${SHA}`, `lote --set=adicionales --lote=1 --plan-hash=${H} --sha=${SHA}`, `piloto-completo --set=adicionales --source-ref=bandeja --docs-hash=${H} --sha=${SHA}`,
      `ensayo --set=otro --sha=${SHA}`, `lotes --plan-hash=${H} --set=adicionales --sha=${SHA}`);
    for (const c of bad) expect(isAllowedDrill(`node dist-cp/backup-job.js studio-import ${c}`), c).toBe(false);
    expect(DRILL_ALLOWED.some((r) => r.source.includes("studio-import"))).toBe(true);
  });
  it("las acciones studio-import-* NO son ordinarias: en production usan el entorno con aprobación", () => {
    const actions = [...wf.matchAll(/^ {10}- (studio-import-[a-z-]+)$/gm)].map((m) => m[1]);
    expect(actions.sort()).toEqual(["studio-import-adicionales-ensayo", "studio-import-adicionales-estado", "studio-import-adicionales-lotes", "studio-import-adicionales-preparar", "studio-import-adicionales-revertir", "studio-import-adicionales-validar", "studio-import-adicionales-verificar", "studio-import-ensayo", "studio-import-estado", "studio-import-lote", "studio-import-lotes", "studio-import-piloto", "studio-import-piloto-completo", "studio-import-preparar", "studio-import-revertir", "studio-import-validar", "studio-import-verificar"]);
    for (const a of actions) expect(ORDINARY_PRODUCTION_ACTIONS as readonly string[], a).not.toContain(a);
    const env = wf.match(/^ {4}environment: .*$/m)![0];
    expect(env).not.toContain("studio-import");
  });
  it("el flujo no interpola entradas, no usa set -x, no sube artefactos ni imprime variables en esos pasos", () => {
    const i = wf.indexOf("name: Importación remota de Studio");
    const step = wf.slice(i, wf.indexOf("# Publicación por lotes de las fichas", i));
    expect(step).not.toMatch(/\$\{\{/);
    expect(step).not.toMatch(/set -x|upload-artifact|printenv|\benv\b\s*$/m);
    expect(wf).not.toMatch(/upload-artifact/);
  });
});

describe("modo multiempresa", () => {
  it("si el proceso no corre en modo multiempresa, las operaciones con la BD fallan sin escribir y sin asignar nada", async () => {
    const t = setup();
    await t.run("preparar", { sourceRef: "abc1234", docsHash: t.docsHash });
    multi = false;
    const r = await t.run("ensayo", { sha: SHA });
    expect(r.code).toBe(1);
    expect(String(r.out.motivo)).toContain("multiempresa");
    expect(t.mem.pages.size + t.mem.media.length).toBe(0);
    expect([...t.storage.objects.keys()].some((k) => k.includes("/ensayos/"))).toBe(false);
    expect((await t.run("validar")).code).toBe(0);
  });
});

describe("dos ejecuciones: piloto completo (A) y lotes (B), y bandeja privada", () => {
  const A = (t: ReturnType<typeof setup>, extra: Partial<StudioParams> = {}) => t.run("piloto-completo", { sourceRef: "bandeja", docsHash: t.docsHash, sha: SHA, ...extra });
  const putTray = async (t: ReturnType<typeof setup>) => {
    for (const f of source()) await t.storage.putBuffer(`studio-import/${STUDIO_TENANT}/bandeja/${f.name}`, f.data);
  };
  it("A: lee la bandeja, borra los originales en claro y deja el piloto aplicado y verificado, sin contenido en la salida", async () => {
    const t = setup();
    await putTray(t);
    const r = await A(t);
    expect(r.code).toBe(0);
    expect(r.out).toMatchObject({ pilotoVerificado: true, huellaEnsayo: t.plan });
    expect(t.mem.pages.size).toBe(1);
    expect([...t.storage.objects.keys()].some((k) => k.includes("/bandeja/"))).toBe(false);
    const text = JSON.stringify(t.lines);
    for (const bad of ["secreto-", "Titulo inedito", "documento-", ".json"]) expect(text, bad).not.toContain(bad);
  });
  it("A con una huella de documentos distinta no copia ni escribe nada y conserva la bandeja", async () => {
    const t = setup();
    await putTray(t);
    expect((await A(t, { docsHash: "e".repeat(64) })).code).toBe(1);
    expect(t.mem.pages.size).toBe(0);
    expect([...t.storage.objects.keys()].filter((k) => k.includes("/bandeja/")).length).toBe(NAMES.length);
  });
  it("B exige A con la misma huella; después aplica los lotes en orden y se puede repetir sin duplicar", async () => {
    const t = setup();
    await putTray(t);
    expect((await t.run("lotes", { sha: SHA, planHash: t.plan })).code).toBe(1);
    await A(t);
    expect((await t.run("lotes", { sha: SHA, planHash: "f".repeat(64) })).code).toBe(1);
    const b = await t.run("lotes", { sha: SHA, planHash: t.plan });
    expect(b.code).toBe(0);
    expect(b.out).toMatchObject({ lotes: 2, lotesCompletos: 2, ok: true });
    expect(t.mem.pages.size).toBe(NAMES.length);
    expect((await t.run("lotes", { sha: SHA, planHash: t.plan })).code).toBe(0);
    expect(t.mem.pages.size).toBe(NAMES.length);
  });
  it("B se detiene ante el primer error y al repetirla reanuda sin duplicar", async () => {
    const t = setup();
    await putTray(t);
    await A(t);
    t.mem.failUrl.add(`https://files.example.test/${slugOf("documento-f09.json")}.png`);
    const b = await t.run("lotes", { sha: SHA, planHash: t.plan });
    expect(b.code).toBe(1);
    expect(t.mem.pages.size).toBeLessThan(NAMES.length);
    t.mem.failUrl.clear();
    expect((await t.run("lotes", { sha: SHA, planHash: t.plan })).code).toBe(0);
    expect(t.mem.pages.size).toBe(NAMES.length);
  });
  it("tras revertir el piloto, B deja de estar disponible", async () => {
    const t = setup();
    await putTray(t);
    await A(t);
    await t.run("revertir", { sha: SHA, planHash: t.plan, lote: "piloto", apply: true });
    expect((await t.run("lotes", { sha: SHA, planHash: t.plan })).code).toBe(1);
  });
  it("estado sin paquete indica la bandeja (sin credenciales)", async () => {
    const t = setup();
    const r = await t.run("estado");
    expect(r.code).toBe(0);
    expect(String(r.out.bandeja)).toContain("studio-import/big-elephant/bandeja/");
  });
});

describe("huella de documentos frente al cálculo de shell", () => {
  /** Reproduce «sha256sum *.json | LC_ALL=C sort -k2 | sha256sum»: sort -k2 compara desde el campo 2 (blancos incluidos) hasta el final, byte a byte. */
  const shellHash = (files: Array<{ name: string; data: Buffer }>) => {
    const lines = files.map((f) => `${crypto.createHash("sha256").update(f.data).digest("hex")}  ${f.name}`);
    const key = (l: string) => Buffer.from(l.slice(64));
    lines.sort((a, b) => Buffer.compare(key(a), key(b)));
    return crypto.createHash("sha256").update(lines.map((l) => l + "\n").join("")).digest("hex");
  };
  const sha = (b: Buffer) => crypto.createHash("sha256").update(b).digest("hex");
  it("coincide con el cálculo de shell, incluidos nombres con -, ., mayúsculas y dígitos", () => {
    const names = ["a.json", "a-b.json", "a_b.json", "A1.json", "a10.json", "a2.json", "Zeta.json", "z-1.json", "b.json", "0.json", "a.b.json"];
    const files = names.map((n, i) => ({ name: n, data: Buffer.from(`{"n":${i}}\n`) }));
    expect(docsHashOf(files.map((f) => ({ name: f.name, sha256: sha(f.data) })))).toBe(shellHash(files));
  });
  it("no depende del orden de entrada ni de la carpeta, pero sí de los bytes (CRLF cambia la huella)", () => {
    const f = [{ name: "x.json", data: Buffer.from("{}\n") }, { name: "y.json", data: Buffer.from("[]\n") }];
    const h = (xs: typeof f) => docsHashOf(xs.map((x) => ({ name: x.name, sha256: sha(x.data) })));
    expect(h([...f].reverse())).toBe(h(f));
    expect(h([{ ...f[0], data: Buffer.from("{}\r\n") }, f[1]])).not.toBe(h(f));
  });
});

describe("segunda carpeta (--set=adicionales): sin piloto, huella, estado y reversión independientes", () => {
  const NAMES2 = Array.from({ length: 23 }, (_, i) => `ficha-adic-${String(i + 1).padStart(2, "0")}.json`);
  const slug2 = (n: string) => `secreto-adic-${n.replace(/^ficha-adic-|\.json$/g, "")}`;
  const source2 = () => NAMES2.map((name) => ({ name, data: Buffer.from(JSON.stringify(ficha(slug2(name)))) }));
  const dirs: Array<string | undefined> = [];
  function both() {
    const t = setup();
    const src2 = source2();
    const io: StudioIO = { ...t.io, fetchSource: async (_r, dir) => (dirs.push(dir), dir === STUDIO_SET_DIR ? src2 : source()) };
    const run = async (op: StudioOp, p: Partial<StudioParams> = {}) => {
      const r = await runStudioOp({ op, apply: false, ...p }, io);
      return { code: r.code, out: t.lines[t.lines.length - 1] };
    };
    const docsHash2 = docsHashOf(src2.map((f) => ({ name: f.name, sha256: crypto.createHash("sha256").update(f.data).digest("hex") })));
    return { ...t, run, docsHash2, plan2: planHashOf(docsHash2, SHA, "adicionales") };
  }
  it("la huella del plan de la segunda carpeta es distinta de la de la original", () => {
    expect(planHashOf("d".repeat(64), SHA, "adicionales")).not.toBe(planHashOf("d".repeat(64), SHA));
  });
  it("preparar lee la carpeta propia, exige su huella y no requiere Essential; ensayo obligatorio antes de lotes; 23 = 8+8+7", async () => {
    const t = both();
    expect((await t.run("preparar", { set: "adicionales", sourceRef: "abc1234", docsHash: t.docsHash })).code).toBe(1);
    expect(t.storage.objects.size).toBe(0);
    expect((await t.run("preparar", { set: "adicionales", sourceRef: "abc1234", docsHash: t.docsHash2 })).code).toBe(0);
    expect(dirs.at(-1)).toBe(STUDIO_SET_DIR);
    expect([...t.storage.objects.keys()].every((k) => k.startsWith(`studio-import/${STUDIO_TENANT}/adicionales/`))).toBe(true);
    expect((await t.run("validar", { set: "adicionales" })).code).toBe(0);
    expect((await t.run("lotes", { set: "adicionales", sha: SHA, planHash: t.plan2 })).code).toBe(1); // sin ensayo
    expect(t.mem.pages.size).toBe(0);
    const e = await t.run("ensayo", { set: "adicionales", sha: SHA });
    expect(e.code).toBe(0);
    expect(e.out).toMatchObject({ huellaEnsayo: t.plan2, conjunto: "adicionales" });
    expect((await t.run("lotes", { set: "adicionales", sha: SHA, planHash: "f".repeat(64) })).code).toBe(1);
    const b = await t.run("lotes", { set: "adicionales", sha: SHA, planHash: t.plan2 });
    expect(b.out).toMatchObject({ lotes: 3, lotesCompletos: 3, ok: true });
    expect(t.mem.pages.size).toBe(23);
    expect(t.mem.published).toEqual([]);
    expect(Object.values(JSON.parse(JSON.stringify([...t.mem.pages.values()]))).every((p: { isPublished: boolean }) => !p.isPublished)).toBe(true);
    expect((await t.run("lotes", { set: "adicionales", sha: SHA, planHash: t.plan2 })).code).toBe(0); // repetir no duplica
    expect(t.mem.pages.size).toBe(23);
    const est = await t.run("estado", { set: "adicionales" });
    expect(est.out).toMatchObject({ lotesCompletos: 3, lotesTotales: 3, piloto: "no aplica" });
    expect((await t.run("verificar", { set: "adicionales", sha: SHA, planHash: t.plan2 })).code).toBe(0);
  });
  it("no admite piloto, y el piloto original queda intacto e independiente", async () => {
    const t = both();
    await t.run("preparar", { sourceRef: "abc1234", docsHash: t.docsHash });
    await t.run("preparar", { set: "adicionales", sourceRef: "abc1234", docsHash: t.docsHash2 });
    await t.run("ensayo", { sha: SHA });
    await t.run("ensayo", { set: "adicionales", sha: SHA });
    expect((await t.run("piloto", { set: "adicionales", sha: SHA, planHash: t.plan2, apply: true })).code).toBe(1);
    expect((await t.run("lotes", { sha: SHA, planHash: t.plan })).code).toBe(1); // original: exige su piloto
    await t.run("lotes", { set: "adicionales", sha: SHA, planHash: t.plan2 });
    expect(t.mem.pages.size).toBe(23);
    expect((await t.run("estado")).out).toMatchObject({ aplicadas: 0, piloto: "pendiente" });
    expect((await t.run("piloto", { sha: SHA, planHash: t.plan, apply: true })).code).toBe(0);
    expect(t.mem.pages.size).toBe(24);
    // revertir un lote de la segunda carpeta no toca el piloto ni su estado
    const r = await t.run("revertir", { set: "adicionales", sha: SHA, planHash: t.plan2, lote: "3", apply: true });
    expect(r.code).toBe(0);
    expect(t.mem.pages.size).toBe(24 - 7);
    expect((await t.run("estado")).out).toMatchObject({ piloto: "correcto" });
  });
  it("parar al primer error y reanudar sin duplicados", async () => {
    const t = both();
    await t.run("preparar", { set: "adicionales", sourceRef: "abc1234", docsHash: t.docsHash2 });
    await t.run("ensayo", { set: "adicionales", sha: SHA });
    t.mem.failUrl.add(`https://files.example.test/${slug2(NAMES2[10])}.png`);
    expect((await t.run("lotes", { set: "adicionales", sha: SHA, planHash: t.plan2 })).code).toBe(1);
    expect(t.mem.pages.size).toBeLessThan(23);
    t.mem.failUrl.clear();
    expect((await t.run("lotes", { set: "adicionales", sha: SHA, planHash: t.plan2 })).code).toBe(0);
    expect(t.mem.pages.size).toBe(23);
  });
  it("la salida pública no contiene contenido", async () => {
    const t = both();
    await t.run("preparar", { set: "adicionales", sourceRef: "abc1234", docsHash: t.docsHash2 });
    await t.run("ensayo", { set: "adicionales", sha: SHA });
    await t.run("lotes", { set: "adicionales", sha: SHA, planHash: t.plan2 });
    const text = JSON.stringify(t.lines);
    for (const bad of ["secreto-", "Titulo inedito", "ficha-adic", "files.example.test", ".json"]) expect(text, bad).not.toContain(bad);
  });
});
