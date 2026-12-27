import { describe, expect, it } from "vitest";
import { classifyLlmFailure, llmFailureLog } from "./llmDiagnostics";

// Valores ficticios de baja entropía (no son claves de ningún servicio)
const KEY = "K".repeat(30);
const provider = { source: "central" as const, chatUrl: `https://ai.example.test/v1/chat/completions?k=${KEY}`, model: "modelo-prueba" };

describe("classifyLlmFailure", () => {
  it.each([
    [401, "auth"],
    [403, "auth"],
    [404, "not_found"],
    [400, "bad_request"],
    [422, "bad_request"],
    [429, "rate_limited"],
    [500, "provider_error"],
    [503, "provider_error"],
    [418, "http_other"],
  ])("HTTP %i → %s", (status, category) => {
    const e = new Error(`LLM invoke failed: ${status} Texto – {"error":"detalle sensible ${KEY}"}`);
    expect(classifyLlmFailure(e)).toMatchObject({ category, status });
  });

  it("red: TypeError de fetch, tiempo agotado y códigos de sistema", () => {
    expect(classifyLlmFailure(new TypeError("fetch failed")).category).toBe("network");
    const abort = Object.assign(new Error("x"), { name: "AbortError" });
    expect(classifyLlmFailure(abort).category).toBe("network");
    const dns = Object.assign(new Error("x"), { cause: { code: "ENOTFOUND" } });
    expect(classifyLlmFailure(dns).category).toBe("network");
  });

  it("respuesta que no es JSON → bad_response; cupo → quota; resto → other", () => {
    expect(classifyLlmFailure(new SyntaxError("Unexpected token")).category).toBe("bad_response");
    const q = Object.assign(new Error("x"), { name: "QuotaExceededError" });
    expect(classifyLlmFailure(q).category).toBe("quota");
    expect(classifyLlmFailure(new Error("otra cosa")).category).toBe("other");
    expect(classifyLlmFailure("texto").category).toBe("other");
  });
});

describe("llmFailureLog", () => {
  it("lleva origen, host, modelo, categoría y código; nunca la clave, la ruta ni el texto del proveedor", () => {
    const e = new Error(`LLM invoke failed: 401 Unauthorized – {"message":"Incorrect API key ${KEY}","cliente":"mensaje privado"}`);
    const line = llmFailureLog(e, provider);
    expect(line).toEqual({ ctx: "LLM", event: "llm_call_failed", source: "central", host: "ai.example.test", model: "modelo-prueba", category: "auth", status: 401, error: "Error" });
    const text = JSON.stringify(line);
    expect(text).not.toContain(KEY);
    expect(text).not.toContain("mensaje privado");
    expect(text).not.toContain("/v1/chat");
  });

  it("dirección mal formada: anota «invalid» y no lanza", () => {
    expect(llmFailureLog(new Error("x"), { ...provider, chatUrl: "no es una url" }).host).toBe("invalid");
  });
});
