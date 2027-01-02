/** Proveedor de PRUEBAS: determinista y sin red. Dos textos se parecen si hablan de los mismos conceptos declarados. */
import { normalizeText } from "../../../shared/knowledge";
import type { EmbeddingProvider, SemanticMeter } from "./engine";

export class FakeEmbeddingProvider implements EmbeddingProvider {
  readonly model = "fake-1";
  readonly sent: string[][] = [];
  fail = false;
  hang = false;
  /** Cada concepto es una lista de palabras equivalentes; la última dimensión recoge lo que no es ninguno. */
  constructor(private readonly concepts: readonly (readonly string[])[]) {}
  async embed(texts: readonly string[]) {
    this.sent.push([...texts]);
    if (this.fail) throw new Error("proveedor caído");
    if (this.hang) await new Promise(() => undefined);
    const vectors = texts.map((t) => {
      const words = normalizeText(t).split(" ");
      const v = this.concepts.map((c) => words.filter((w) => c.includes(w)).length);
      return [...v, v.some((n) => n > 0) ? 0 : 1];
    });
    return { vectors, tokens: texts.join(" ").split(/\s+/).length };
  }
}

export class FakeMeter implements SemanticMeter {
  readonly spent: Array<{ tenant: string; tokens: number }> = [];
  exhausted = false;
  async reserve(tenant: string) {
    if (this.exhausted) throw new Error("sin saldo");
    return { settle: (tokens: number) => { this.spent.push({ tenant, tokens }); } };
  }
}
