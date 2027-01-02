/**
 * Adaptador del proveedor de vectores: cualquier servicio con la interfaz `/embeddings` de OpenAI. Sin las tres variables no
 * existe proveedor y no se puede hacer ninguna llamada. La clave nunca se registra ni sale de aquí.
 */
import type { EmbeddingProvider } from "./engine";

type Env = Record<string, string | undefined>;

export function embeddingProviderFromEnv(env: Env = process.env, fetchFn: typeof fetch = fetch): EmbeddingProvider | null {
  const url = (env.ES_KNOWLEDGE_SEMANTIC_URL ?? "").trim().replace(/\/+$/, "");
  const key = (env.ES_KNOWLEDGE_SEMANTIC_KEY ?? "").trim();
  const model = (env.ES_KNOWLEDGE_SEMANTIC_MODEL ?? "").trim();
  if (!url.startsWith("https://") || !key || !model) return null;
  return {
    model,
    async embed(texts, signal) {
      const res = await fetchFn(`${url}/embeddings`, {
        method: "POST",
        signal,
        headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
        body: JSON.stringify({ model, input: texts }),
      });
      // El cuerpo del error puede repetir lo enviado: solo se conserva el código
      if (!res.ok) throw new Error(`el proveedor de vectores respondió ${res.status}`);
      const body = (await res.json()) as { data?: Array<{ index?: number; embedding?: number[] }>; usage?: { total_tokens?: number } };
      const rows = [...(body.data ?? [])].sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
      const vectors = rows.map((r) => r.embedding ?? []);
      if (vectors.length !== texts.length || vectors.some((v) => v.length === 0)) throw new Error("respuesta incompleta del proveedor");
      const tokens = body.usage?.total_tokens;
      return { vectors, tokens: typeof tokens === "number" ? tokens : Math.ceil(texts.join("").length / 4) };
    },
  };
}
