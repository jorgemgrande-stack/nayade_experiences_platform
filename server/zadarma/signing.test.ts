import crypto from "node:crypto";
import { describe, expect, it } from "vitest";
import { authorizationHeader, paramsString, signRequest, webhookSignatureValid, webhookSignatures } from "./signing";

describe("firma de peticiones (algoritmo de la documentación oficial)", () => {
  it("ordena los parámetros y usa RFC 1738 (espacio = +)", () => {
    expect(paramsString({ b: "2", a: "x y", c: null, d: undefined })).toBe("a=x+y&b=2");
    expect(paramsString({ flag: true, off: false })).toBe("flag=1&off=0");
  });
  it("firma = base64( HMAC-SHA1 en hexadecimal de ruta + parámetros + md5(parámetros) )", () => {
    const { query, sign } = signRequest("/v1/sip/", { from: "a", to: "b" }, "secreto");
    const md5 = crypto.createHash("md5").update(query).digest("hex");
    const hex = crypto.createHmac("sha1", "secreto").update(`/v1/sip/${query}${md5}`).digest("hex");
    expect(sign).toBe(Buffer.from(hex).toString("base64"));
    expect(authorizationHeader("clave", sign)).toBe(`clave:${sign}`);
  });
  it("sin parámetros firma ruta + md5 de la cadena vacía", () => {
    const { query, sign } = signRequest("/v1/info/balance/", {}, "s");
    expect(query).toBe("");
    const hex = crypto.createHmac("sha1", "s").update(`/v1/info/balance/${crypto.createHash("md5").update("").digest("hex")}`).digest("hex");
    expect(sign).toBe(Buffer.from(hex).toString("base64"));
  });
});

describe("firma de avisos", () => {
  const secret = "secreto-de-la-cuenta";
  const start = { event: "NOTIFY_START", caller_id: "34600111222", called_did: "34910000011", call_start: "2026-12-12 10:00:00", pbx_call_id: "in_x" };
  it("NOTIFY_START firma caller_id + called_did + call_start (ambas codificaciones aceptadas hasta confirmarlo con un aviso real)", () => {
    const [hexVariant, binVariant] = webhookSignatures("NOTIFY_START", start, secret);
    expect(hexVariant).not.toBe(binVariant);
    expect(webhookSignatureValid("NOTIFY_START", start, hexVariant, secret)).toBe(true);
    expect(webhookSignatureValid("NOTIFY_START", start, binVariant, secret)).toBe(true);
  });
  it("cada evento firma sus campos: ANSWER usa destination; OUT usa internal + destination; RECORD usa pbx_call_id + call_id_with_rec", () => {
    const ans = { caller_id: "1", destination: "2", call_start: "t" };
    const exp = crypto.createHmac("sha1", secret).update("12t").digest("base64");
    expect(webhookSignatures("NOTIFY_ANSWER", ans, secret)).toContain(exp);
    expect(webhookSignatures("NOTIFY_OUT_END", { internal: "100", destination: "34600", call_start: "t" }, secret)).toContain(crypto.createHmac("sha1", secret).update("10034600t").digest("base64"));
    expect(webhookSignatures("NOTIFY_RECORD", { pbx_call_id: "p", call_id_with_rec: "c" }, secret)).toContain(crypto.createHmac("sha1", secret).update("pc").digest("base64"));
  });
  it("rechaza firma ajena, ausente, sin secreto o evento sin fórmula documentada", () => {
    const ok = webhookSignatures("NOTIFY_START", start, secret)[0];
    expect(webhookSignatureValid("NOTIFY_START", start, ok, "otro-secreto")).toBe(false);
    expect(webhookSignatureValid("NOTIFY_START", { ...start, caller_id: "9" }, ok, secret)).toBe(false);
    expect(webhookSignatureValid("NOTIFY_START", start, undefined, secret)).toBe(false);
    expect(webhookSignatureValid("NOTIFY_START", start, ok, undefined)).toBe(false);
    expect(webhookSignatureValid("SPEECH_RECOGNITION", start, ok, secret)).toBe(false);
  });
  it("SMS firma el campo result completo", () => {
    const body = { event: "SMS", result: { caller_id: "1", caller_did: "2", text: "hola" } };
    const sig = webhookSignatures("SMS", body, secret)[0];
    expect(webhookSignatureValid("SMS", body, sig, secret)).toBe(true);
  });
});
