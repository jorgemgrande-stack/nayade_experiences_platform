/** Canal firmado para pedir el enlace de socio: firma, tipo de token y cierre ante fallos. Valores ficticios. */
import { describe, it, expect } from "vitest";
import { SignJWT } from "jose";
import { PartnerLinkUnavailable, httpPartnerLinkClient, signPartnerLinkRequest, simulatedPartnerLinkIssuer, verifyPartnerLinkRequest } from "./partnerLink";

const SECRET = "secreto-ficticio-de-prueba-con-mas-de-32-caracteres";

describe("firma", () => {
  it("ida y vuelta", async () => {
    const c = await verifyPartnerLinkRequest(await signPartnerLinkRequest(SECRET, "empresa-a"), SECRET);
    expect(c?.tid).toBe("empresa-a");
  });
  it("rechaza otro secreto, otro tipo de token y basura", async () => {
    expect(await verifyPartnerLinkRequest(await signPartnerLinkRequest(SECRET, "empresa-a"), "otro-secreto-de-prueba-con-mas-de-32-caracteres")).toBeNull();
    const other = await new SignJWT({ typ: "es_provider_account_claim", tid: "empresa-a" }).setProtectedHeader({ alg: "HS256" }).setJti("x").setExpirationTime("60s").sign(new TextEncoder().encode(SECRET));
    expect(await verifyPartnerLinkRequest(other, SECRET)).toBeNull();
    expect(await verifyPartnerLinkRequest("basura", SECRET)).toBeNull();
    expect(await verifyPartnerLinkRequest(await signPartnerLinkRequest(SECRET, "empresa-a"), "corto")).toBeNull();
  });
});

describe("cliente del Core", () => {
  const reply = (status: number, body: unknown): typeof fetch => (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;
  it("entrega la dirección https", async () => {
    expect(await httpPartnerLinkClient({ secret: SECRET, fetchImpl: reply(200, { url: "https://my.zadarma.com/x" }) }).issue("empresa-a")).toEqual({ url: "https://my.zadarma.com/x" });
  });
  it("falla cerrado: sin secreto, 409, 500, red caída o dirección no https", async () => {
    await expect(httpPartnerLinkClient({ secret: "", fetchImpl: reply(200, { url: "https://a.b" }) }).issue("e")).rejects.toBeInstanceOf(PartnerLinkUnavailable);
    await expect(httpPartnerLinkClient({ secret: SECRET, fetchImpl: reply(409, { error: "not_available" }) }).issue("e")).rejects.toMatchObject({ reason: "closed" });
    await expect(httpPartnerLinkClient({ secret: SECRET, fetchImpl: reply(500, {}) }).issue("e")).rejects.toMatchObject({ reason: "unreachable" });
    await expect(httpPartnerLinkClient({ secret: SECRET, fetchImpl: (async () => { throw new Error("red"); }) as unknown as typeof fetch }).issue("e")).rejects.toBeInstanceOf(PartnerLinkUnavailable);
    await expect(httpPartnerLinkClient({ secret: SECRET, fetchImpl: reply(200, { url: "http://x" }) }).issue("e")).rejects.toBeInstanceOf(PartnerLinkUnavailable);
  });
  it("el simulado no lleva a ninguna web real", async () => {
    expect((await simulatedPartnerLinkIssuer.issue("e")).url).toContain("example.invalid");
  });
});
