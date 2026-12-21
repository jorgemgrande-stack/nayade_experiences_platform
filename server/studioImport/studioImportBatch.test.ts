/**
 * Importación por lotes de Studio: validación conjunta, ensayo, conflictos, piloto, parada ante error, reanudación,
 * idempotencia, verificación, solo borrador y aislamiento por tenant. Puertos en memoria, sin BD ni red, datos sintéticos.
 */
import { describe, expect, it } from "vitest";
import {
  applyBatch, batchReportToMarkdown, batchStatus, emptyState, rehearseBatch, validateBatch, verifyBatch,
  type BatchInput, type BatchState,
} from "./batch";
import type { Downloaded } from "./download";
import { sha256Hex, type ImportDeps, type ImportStore, type MediaManifestEntry, type PageGateway, type PageRecord, type PageState, type RunRecord } from "./engine";
import type { PageBlock } from "../../shared/pageBlocks";

const PNG = (tag: string) => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from(tag)]);

class Mem {
  media: MediaManifestEntry[] = [];
  records = new Map<string, PageRecord>();
  runs: RunRecord[] = [];
  pages = new Map<string, { title: string; metaTitle: string | null; metaDescription: string | null; isPublished: boolean; draft: PageBlock[] | null; published: PageBlock[] | null }>();
  published: string[] = [];
  downloads: string[] = [];
  failUrls = new Set<string>();
  constructor(readonly name: string) {}
  deps(): ImportDeps {
    let n = 0;
    const store: ImportStore = {
      findMediaBySha: async (s) => this.media.find((m) => m.sha256 === s) ?? null,
      findMediaBySourceUrl: async (u) => this.media.find((m) => m.sourceUrl === u) ?? null,
      insertMedia: async (m) => void this.media.push(m),
      getPageRecord: async (s) => this.records.get(s) ?? null,
      upsertPageRecord: async (r) => void this.records.set(r.slug, r),
      insertRun: async (r) => void this.runs.push(r),
    };
    const pages: PageGateway = {
      getState: async (slug) => {
        const p = this.pages.get(slug);
        return p ? ({ title: p.title, metaTitle: p.metaTitle, metaDescription: p.metaDescription, isPublished: p.isPublished, blocks: p.draft ?? p.published ?? [] } satisfies PageState) : null;
      },
      create: async ({ slug, title }) => void this.pages.set(slug, { title, metaTitle: title, metaDescription: null, isPublished: false, draft: [], published: null }),
      saveDraft: async (i) => void Object.assign(this.pages.get(i.slug)!, { title: i.title, metaTitle: i.metaTitle, metaDescription: i.metaDescription, draft: i.blocks }),
      publish: async (slug) => { this.published.push(slug); },
      setInMenu: async () => undefined,
    };
    const download = async (url: string): Promise<Downloaded> => {
      this.downloads.push(url);
      if (this.failUrls.has(url)) throw new Error("fallo de red simulado");
      const data = PNG(url);
      return { data, sha256: sha256Hex(data), sizeBytes: data.length, contentType: "image/png", filename: "x.png", finalUrl: url, redirects: 0 };
    };
    return {
      store, pages, download,
      storage: { put: async (i) => { const id = `${this.name}${String(++n).padStart(3, "0")}`.padEnd(26, "0"); return { objectId: id, url: `/files/${id}/${encodeURIComponent(i.originalName)}` }; } },
    };
  }
}

/** Una ficha sintética: 1 página en borrador y 1 medio propio. */
const ficha = (slug: string, extra: { status?: "draft" | "published"; mediaUrl?: string } = {}) => ({
  schemaVersion: 1,
  media: [{ id: "img", sourceUrl: extra.mediaUrl ?? `https://files.example.test/${slug}.png`, originalFilename: `${slug}.png`, alt: `Imagen ${slug}` }],
  pages: [{
    slug, title: `Ficha ${slug}`, status: extra.status ?? "draft",
    blocks: [{ type: "hero", data: { title: slug, subtitle: "", imageUrl: "media:img", imageAlt: "", buttonLabel: "", buttonUrl: "" } }],
  }],
});
const input = (slug: string, extra?: Parameters<typeof ficha>[1]): BatchInput => ({ file: `documento-${slug}.json`, raw: ficha(slug, extra) });
const SLUGS = ["ficha-a", "ficha-b", "ficha-c", "ficha-d"];
const all = () => SLUGS.map((s) => input(s));
const O = (t: Mem, o: Record<string, unknown> = {}) => ({ tenant: t.name, actor: "Operador de prueba", ...o });

describe("validación del conjunto", () => {
  it("detecta slugs repetidos entre documentos, referencias rotas, documentos ilegibles y medios repetidos", () => {
    const broken = ficha("ficha-x");
    (broken.pages[0].blocks[0].data as Record<string, unknown>).imageUrl = "media:no-existe";
    const dupSlug = { ...ficha("ficha-a"), media: [] as never[], pages: [{ ...ficha("ficha-b").pages[0], slug: "ficha-z", blocks: [] }, { ...ficha("ficha-b").pages[0], slug: "ficha-a", blocks: [] }] };
    const r = validateBatch([input("ficha-a"), { file: "documento-dup.json", raw: dupSlug }, { file: "documento-x.json", raw: broken }, { file: "roto.json", raw: undefined, readError: "JSON inválido" }, input("ficha-b", { mediaUrl: "https://files.example.test/ficha-a.png" })], { tenant: "t" });
    const msgs = r.problems.map((p) => `${p.kind}:${p.message}`).join("\n");
    expect(r.ok).toBe(false);
    expect(msgs).toContain("duplicate_slug");
    expect(msgs).toContain("no existe");
    expect(msgs).toContain("unreadable");
    expect(r.warnings.map((w) => w.kind)).toContain("duplicate_media_source");
  });
  it("un conjunto correcto es válido y degrada a borrador un documento «published» con aviso", () => {
    const r = validateBatch([input("ficha-a"), input("ficha-b", { status: "published" })], { tenant: "t" });
    expect(r.ok).toBe(true);
    expect(r.warnings.map((w) => w.kind)).toEqual(["published_degraded"]);
  });
});

describe("ensayo general", () => {
  it("no escribe nada (ni páginas, ni registros, ni medios, ni auditoría) y consolida las fichas", async () => {
    const t = new Mem("a");
    const r = await rehearseBatch(all(), t.deps(), O(t));
    expect(r.ok).toBe(true);
    expect(r.mode).toBe("dry-run");
    expect(r.summary.documents).toBe(4);
    expect(r.summary.pages.created).toBe(4);
    expect(r.summary.docStatus.would_apply).toBe(4);
    expect(t.pages.size + t.records.size + t.media.length + t.runs.length).toBe(0);
    expect(batchReportToMarkdown(r)).toContain("ficha-a");
  });
  it("informa de un conflicto con una página existente que no creó la importación", async () => {
    const t = new Mem("a");
    t.pages.set("ficha-b", { title: "A mano", metaTitle: null, metaDescription: null, isPublished: false, draft: [], published: null });
    const r = await rehearseBatch(all(), t.deps(), O(t));
    expect(r.ok).toBe(false);
    expect(r.conflicts).toMatchObject([{ key: "ficha-b", reason: "exists_not_imported" }]);
  });
});

describe("aplicación por lotes", () => {
  it("se niega a aplicar con conflictos (y no escribe nada) y sin actor", async () => {
    const t = new Mem("a");
    t.pages.set("ficha-c", { title: "A mano", metaTitle: null, metaDescription: null, isPublished: false, draft: [], published: null });
    const r = await applyBatch(all(), t.deps(), O(t, { only: "ficha-a" }));
    expect(r.report.conflicts).toHaveLength(0); // el conflicto es de otra ficha
    const r2 = await applyBatch(all(), t.deps(), O(t, { state: emptyState("x", "a") }));
    expect(r2.report.conflicts).toHaveLength(1);
    expect(r2.report.refused.join()).toContain("conflictos");
    expect(t.runs).toHaveLength(1); // solo la ficha piloto de la primera llamada
    const t2 = new Mem("a");
    const r3 = await applyBatch(all(), t2.deps(), O(t2, { actor: "  " }));
    expect(r3.report.refused.join()).toContain("--actor");
    expect(t2.pages.size).toBe(0);
  });
  it("exige el piloto primero; con --only aplica solo esa ficha y luego deja aplicar el resto", async () => {
    const t = new Mem("a");
    const sin = await applyBatch(all(), t.deps(), O(t));
    expect(sin.report.refused.join()).toContain("piloto");
    expect(t.pages.size).toBe(0);
    const piloto = await applyBatch(all(), t.deps(), O(t, { only: "ficha-b" }));
    expect(piloto.report.ok).toBe(true);
    expect(t.pages.size).toBe(1);
    expect(piloto.state.docs["ficha-b"]).toMatchObject({ status: "done", pilot: true });
    const resto = await applyBatch(all(), t.deps(), O(t, { state: piloto.state }));
    expect(resto.report.ok).toBe(true);
    expect(t.pages.size).toBe(4);
    expect(resto.report.documents.find((d) => d.key === "ficha-b")!.status).toBe("done");
  });
  it("solo borradores: ignora publish/overwrite (no existen) y degrada «published»", async () => {
    const t = new Mem("a");
    const inputs = [input("ficha-a", { status: "published" })];
    const r = await applyBatch(inputs, t.deps(), { ...O(t), publish: true, overwrite: true } as never);
    expect(r.report.ok).toBe(true);
    expect(t.published).toEqual([]);
    expect(t.pages.get("ficha-a")!.isPublished).toBe(false);
    expect(JSON.parse(t.runs[0].flags)).toMatchObject({ publish: false, overwrite: false });
  });
  it("registra al operador y una marca de lote común en cada ejecución", async () => {
    const t = new Mem("a");
    const r = await applyBatch(all(), t.deps(), O(t, { only: "ficha-a" }));
    await applyBatch(all(), t.deps(), O(t, { state: r.state }));
    expect(t.runs).toHaveLength(4);
    expect(new Set(t.runs.map((x) => x.actor))).toEqual(new Set(["Operador de prueba"]));
    expect(t.runs.every((x) => x.runId.startsWith(r.report.batchId))).toBe(true);
  });
  it("lotes controlados: --batch-size limita la pasada y las pendientes se reanudan", async () => {
    const t = new Mem("a");
    const p = await applyBatch(all(), t.deps(), O(t, { only: "ficha-a" }));
    const s1 = await applyBatch(all(), t.deps(), O(t, { state: p.state, batchSize: 2 }));
    expect(t.pages.size).toBe(3);
    expect(s1.report.remaining).toEqual(["ficha-d"]);
    expect(s1.report.documents.find((d) => d.key === "ficha-d")!.status).toBe("pending");
    const s2 = await applyBatch(all(), t.deps(), O(t, { state: s1.state, batchSize: 2 }));
    expect(t.pages.size).toBe(4);
    expect(s2.report.remaining).toEqual([]);
  });
  it("para ante el primer error, persiste el estado y reanuda después sin repetir lo hecho", async () => {
    const t = new Mem("a");
    t.failUrls.add("https://files.example.test/ficha-c.png");
    const saved: string[] = [];
    const p = await applyBatch(all(), t.deps(), O(t, { only: "ficha-a" }));
    const r1 = await applyBatch(all(), t.deps(), O(t, { state: p.state, persist: (s: BatchState) => void saved.push(JSON.stringify(s)) }));
    expect(r1.report.ok).toBe(false);
    expect(r1.state.docs["ficha-b"].status).toBe("done");
    expect(r1.state.docs["ficha-c"].status).toBe("error");
    expect(r1.state.docs["ficha-d"]).toBeUndefined(); // parada: no se tocó
    expect(r1.report.remaining).toEqual(["ficha-c", "ficha-d"]);
    expect(saved).toHaveLength(2); // tras b y tras c
    // Se corrige la causa; se reanuda desde el estado persistido (reconstruido de JSON, como tras una interrupción)
    t.failUrls.clear();
    t.downloads.length = 0;
    const restored = JSON.parse(saved[saved.length - 1]) as BatchState;
    const r2 = await applyBatch(all(), t.deps(), O(t, { state: restored }));
    expect(r2.report.ok).toBe(true);
    expect(t.pages.size).toBe(4);
    expect(t.downloads.some((u) => u.includes("ficha-a") || u.includes("ficha-b"))).toBe(false); // lo hecho no se vuelve a tocar
    expect(r2.state.docs["ficha-c"].attempts).toBe(2);
  });
  it("--no-stop-on-error sigue con las demás fichas", async () => {
    const t = new Mem("a");
    t.failUrls.add("https://files.example.test/ficha-b.png");
    const r = await applyBatch(all(), t.deps(), O(t, { requirePilot: false, stopOnError: false }));
    expect(r.state.docs["ficha-b"].status).toBe("error");
    expect(r.state.docs["ficha-c"].status).toBe("done");
    expect(r.report.summary.docStatus.error).toBe(1);
  });
  it("idempotencia: repetir el lote sin estado deja todo «unchanged» y no duplica páginas ni medios", async () => {
    const t = new Mem("a");
    await applyBatch(all(), t.deps(), O(t, { requirePilot: false }));
    const media = t.media.length;
    const again = await applyBatch(all(), t.deps(), O(t, { requirePilot: false }));
    expect(again.report.ok).toBe(true);
    expect(again.report.summary.pages).toMatchObject({ created: 0, updated: 0, unchanged: 4 });
    expect(t.media.length).toBe(media);
    expect(t.pages.size).toBe(4);
  });
  it("un cambio en el documento tras la importación se aplica como actualización", async () => {
    const t = new Mem("a");
    const first = await applyBatch([input("ficha-a")], t.deps(), O(t));
    const changed = ficha("ficha-a");
    changed.pages[0].title = "Título corregido";
    const r = await applyBatch([{ file: "documento-ficha-a.json", raw: changed }], t.deps(), O(t, { state: first.state }));
    expect(r.report.summary.pages.updated).toBe(1);
  });
});

describe("estado y verificación", () => {
  it("status da el resultado individual por ficha", async () => {
    const t = new Mem("a");
    const r = await applyBatch(all(), t.deps(), O(t, { only: "ficha-a" }));
    const s = batchStatus(r.state, "ficha-a");
    expect(s.documents[0]).toMatchObject({ key: "ficha-a", status: "done", pilot: true, pages: [{ slug: "ficha-a", status: "created" }] });
    expect(batchStatus(r.state, "no-existe").refused).toHaveLength(1);
  });
  it("verify confirma lo escrito y detecta una página alterada a mano, borrada o publicada", async () => {
    const t = new Mem("a");
    const r = await applyBatch(all(), t.deps(), O(t, { requirePilot: false }));
    const ok = await verifyBatch(r.state, t.deps(), { tenant: "a" });
    expect(ok.ok).toBe(true);
    expect(ok.verified).toBe(4);
    t.pages.get("ficha-b")!.draft = [];
    t.pages.delete("ficha-c");
    t.pages.get("ficha-d")!.isPublished = true;
    const bad = await verifyBatch(r.state, t.deps(), { tenant: "a" });
    expect(bad.ok).toBe(false);
    expect(bad.discrepancies.map((d) => `${d.slug}:${d.kind}`).sort()).toEqual(["ficha-b:modified", "ficha-c:missing", "ficha-d:published"]);
    expect(batchReportToMarkdown(bad)).toContain("Discrepancias");
  });
});

describe("aislamiento por tenant", () => {
  it("dos empresas con el mismo lote no se mezclan; un estado de otra empresa se rechaza", async () => {
    const a = new Mem("a");
    const b = new Mem("b");
    const [ra, rb] = await Promise.all([
      applyBatch(all(), a.deps(), O(a, { requirePilot: false })),
      applyBatch([input("ficha-a")], b.deps(), O(b, { tenant: "b" })),
    ]);
    expect(a.pages.size).toBe(4);
    expect(b.pages.size).toBe(1);
    expect(b.runs.every((x) => x.runId.startsWith(rb.report.batchId))).toBe(true);
    expect(ra.report.batchId).not.toBe(rb.report.batchId);
    await expect(applyBatch(all(), b.deps(), O(b, { tenant: "b", state: ra.state }))).rejects.toThrow(/empresa/);
    // La página de la empresa a no cuenta como conflicto en la empresa b
    const c = await rehearseBatch([input("ficha-b")], b.deps(), O(b, { tenant: "b" }));
    expect(c.conflicts).toHaveLength(0);
  });
});
