import { describe, expect, it } from "vitest";
import { NumbersService } from "./numbers";
import { SipCredentialsService, sipLogin, sipProblems } from "./sipCredentials";
import { voiceBridgePlan } from "./voiceBridge";
import { makeKit, makeWorld } from "./testkit";

// Valores ficticios que no son claves reales de nadie
const KEY_A = "ci-only-placeholder-not-a-secret-key";
const SEC_A = "ci-only-placeholder-not-a-secret-1";
const KEY_B = "ci-only-placeholder-not-a-secret-kb";
const SEC_B = "ci-only-placeholder-not-a-secret-2";
const SIP_A = { pbxId: "100200", extension: "101", password: "Sip-Ficticia-A-0001" };
const SIP_B = { pbxId: "300400", extension: "102", password: "Sip-Ficticia-B-0002" };

async function linked(tenant: string, world = makeWorld(), key = KEY_A, sec = SEC_A) {
  const k = makeKit({ distributor: false, tenant, world });
  await new NumbersService(k.deps).connectExistingAccount({ userKey: key, userSecret: sec });
  return { k, sip: new SipCredentialsService(k.deps) };
}

describe("credenciales SIP de la extensión (separadas de las claves de la API)", () => {
  it("validación: centralita y extensión numéricas, contraseña visible sin espacios", () => {
    expect(sipProblems(SIP_A)).toEqual([]);
    expect(sipProblems({ pbxId: "abc", extension: "1", password: "corta" }).length).toBe(3);
    expect(sipProblems({ ...SIP_A, password: "con espacio 1234" }).length).toBe(1);
    expect(sipLogin(SIP_A)).toBe("100200-101");
  });

  it("exige la cuenta conectada; guarda aparte de las claves de la API y el estado nunca lleva la contraseña", async () => {
    const k = makeKit({ distributor: false });
    const sip = new SipCredentialsService(k.deps);
    await expect(sip.save(SIP_A, "user:1")).rejects.toThrow(/conecta tu cuenta/);
    await new NumbersService(k.deps).connectExistingAccount({ userKey: KEY_A, userSecret: SEC_A });
    const st = await sip.save(SIP_A, "user:1");
    expect(st).toEqual({ configured: true, login: "100200-101", extension: "101" });
    expect(JSON.stringify(st)).not.toContain(SIP_A.password);
    // Las claves de la API siguen siendo las suyas: no se mezclan con las del SIP
    expect(k.creds()).toEqual({ userKey: KEY_A, userSecret: SEC_A });
    expect(JSON.stringify(k.creds())).not.toContain(SIP_A.password);
    expect((await k.deps.sip.get())?.password).toBe(SIP_A.password);
  });

  it("revocar quita las credenciales SIP y es idempotente; la cuenta de la API sigue conectada", async () => {
    const { k, sip } = await linked("empresa-uno");
    await sip.save(SIP_A, "user:1");
    expect((await sip.clear("user:1")).configured).toBe(false);
    expect((await sip.clear("user:1")).configured).toBe(false);
    expect(await k.deps.hasCredentials()).toBe(true);
  });

  it("desconectar la cuenta retira también las credenciales SIP de esa cuenta", async () => {
    const { k, sip } = await linked("empresa-uno");
    await sip.save(SIP_A, "user:1");
    await new NumbersService(k.deps).disconnectAccount("user:1");
    expect(await k.deps.hasCredentials()).toBe(false);
    expect((await sip.status()).configured).toBe(false);
  });

  it("aislamiento entre dos empresas: cada una ve y usa solo las suyas", async () => {
    const world = makeWorld();
    const a = await linked("empresa-uno", world, KEY_A, SEC_A);
    const b = await linked("empresa-dos", world, KEY_B, SEC_B);
    await a.sip.save(SIP_A, "user:1");
    expect((await b.sip.status()).configured).toBe(false);
    await b.sip.save(SIP_B, "user:2");
    expect((await a.sip.status()).login).toBe("100200-101");
    expect((await b.sip.status()).login).toBe("300400-102");
    await a.sip.clear("user:1");
    expect((await b.sip.status()).configured).toBe(true);
  });

  it("el plan de Vapi toma el usuario SIP y nunca la contraseña", async () => {
    const { sip } = await linked("empresa-uno");
    const st = await sip.save(SIP_A, "user:1");
    const plan = voiceBridgePlan({ number: "+34910000011", assistantId: null, sipLogin: st.login, transferTo: null, transferMessage: null });
    expect(JSON.stringify(plan)).toContain("100200-101");
    expect(JSON.stringify(plan)).not.toContain(SIP_A.password);
  });
});
