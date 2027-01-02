/** La revisión antes de publicar avisa del tope del resumen HTML con la misma medida que usa la publicación. */
import { describe, expect, it } from "vitest";
import { createBlock, SUMMARY_HTML_MAX_BYTES, type PageBlock } from "../shared/pageBlocks";
import { prePublishIssues, SUMMARY_HTML_WARN_BYTES } from "../shared/studio/prePublish";
import { assertSummaryFits, blocksToHtml, normalizeBlocks } from "./_core/pageBlocks";
import { pageSummaryBytes } from "./pageBuilderDb";

const blocks = [{ ...createBlock("heading", { title: "Año — sesión" }), id: "h1" }] as PageBlock[];
const sizeIssues = (bytes?: number) => prePublishIssues(blocks, undefined, undefined, undefined, undefined, bytes).filter((i) => i.params?.max !== undefined && i.params.kb !== undefined);

describe("aviso de tamaño antes de publicar", () => {
  it("sin medida o lejos del tope no dice nada", () => {
    expect(sizeIssues()).toEqual([]);
    expect(sizeIssues(SUMMARY_HTML_WARN_BYTES)).toEqual([]);
  });

  it("cerca del tope avisa sin impedir publicar", () => {
    const [issue] = sizeIssues(SUMMARY_HTML_MAX_BYTES);
    expect(issue.blocking).toBeUndefined();
    expect(issue.params).toEqual({ kb: 64, max: 63 });
  });

  it("por encima impide publicar, igual que el servidor", () => {
    expect(sizeIssues(SUMMARY_HTML_MAX_BYTES + 1)[0].blocking).toBe(true);
    expect(() => assertSummaryFits("a".repeat(SUMMARY_HTML_MAX_BYTES))).not.toThrow();
    expect(() => assertSummaryFits("a".repeat(SUMMARY_HTML_MAX_BYTES + 1))).toThrow();
  });

  it("la medida son los bytes (no los caracteres) del resumen que se guardaría", async () => {
    const summary = blocksToHtml(normalizeBlocks(blocks));
    const { bytes } = await pageSummaryBytes(blocks);
    expect(bytes).toBe(Buffer.byteLength(summary, "utf8"));
    expect(bytes).toBeGreaterThan(summary.length);
  });
});
