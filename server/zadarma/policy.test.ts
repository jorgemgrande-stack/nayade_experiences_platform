import { describe, expect, it } from "vitest";
import { DEFAULT_CENTRAL_CONFIG, effectivePolicy, orderRule, type CentralTelephonyConfig, type TelephonyEnvLimits } from "../../shared/zadarmaPolicy";
import { numberConflicts, processState, type ProcessFacts } from "../../shared/zadarmaProcess";
import { DocumentsService } from "./documents";
import { NumbersService } from "./numbers";
import { DOC_HOLDER, HOLDER, PNG_B64, makeKit } from "./testkit";
import { parseCentralConfig, loadCentralConfig, setCentralReader } from "./centralConfig";

const env = (o: Partial<TelephonyEnvLimits> = {}): TelephonyEnvLimits => ({ mode: "live", modalities: ["existing_account"], orderingCountries: [], realActions: false, pilotTenants: [], partnerCredentials: false, ...o });
const central = (o: Partial<CentralTelephonyConfig> = {}): CentralTelephonyConfig => ({ ...DEFAULT_CENTRAL_CONFIG, mode: "live", ...o });

describe("política de aprovisionamiento", () => {
  it("por defecto no se contrata en ningún país", () => {
    const p = effectivePolicy(env(), null);
    for (const [c, n] of [["ES", "+34910000001"], ["PT", "+351210000001"], ["ZZ", "+999123456"]]) expect(orderRule(p, c!, n!).orderable).toBe(false);
  });
  it("España sigue bloqueada aunque el entorno y el panel la abran", () => {
    const p = effectivePolicy(env({ orderingCountries: ["ES", "PT"] }), central({ orderingCountries: ["ES", "PT"] }));
    expect(p.orderingCountries).not.toContain("ES");
    expect(orderRule(p, "ES", "+34910000001").orderable).toBe(false);
  });
  it("declarar otro país no permite pedir un número español, ni un prefijo que no corresponde", () => {
    const p = effectivePolicy(env({ orderingCountries: ["PT"] }), central({ orderingCountries: ["PT"] }));
    expect(orderRule(p, "PT", "+34910000001").orderable).toBe(false);
    expect(orderRule(p, "PT", "+33100000001").orderable).toBe(false);
    expect(orderRule(p, "PT", "+351210000001").orderable).toBe(true);
  });
  it("el panel nunca amplía lo que permite el entorno", () => {
    const p = effectivePolicy(env({ mode: "simulated" }), central({ orderingCountries: ["PT"], modalities: ["existing_account", "partner_link"] }));
    expect(p.mode).toBe("simulated");
    expect(p.orderingCountries).toEqual([]);
    expect(p.modalities).toEqual(["existing_account"]);
  });
  it("si la configuración central no se puede leer, se cierra", () => {
    const p = effectivePolicy(env({ orderingCountries: ["PT"], modalities: ["existing_account", "partner_link"] }), "unavailable");
    expect(p.orderingCountries).toEqual([]);
    expect(p.modalities).toEqual(["existing_account"]);
  });
  it("lee la configuración central descartando valores desconocidos", () => {
    expect(parseCentralConfig('{"mode":"total","modalities":["x","partner_link"],"orderingCountries":["pt","portugal"]}')).toMatchObject({ mode: "off", modalities: ["partner_link"], orderingCountries: ["PT"] });
  });
  it("relee la configuración al caducar la caché", async () => {
    let n = 0;
    setCentralReader(async () => (++n === 1 ? null : "unavailable"));
    expect(await loadCentralConfig(1_000)).toBeNull();
    expect(await loadCentralConfig(2_000)).toBeNull();
    expect(await loadCentralConfig(100_000)).toBe("unavailable");
    setCentralReader(null);
  });
});

describe("estado del proceso", () => {
  const facts = (o: Partial<ProcessFacts> = {}): ProcessFacts => ({ account: "none", invitationSent: false, waitingForNumber: false, activeNumbers: 0, pendingNumbers: 0, assignments: 0, blockingIssues: 0, wanted: 0, ready: 0, ...o });
  it("sin cuenta: pendiente de registro", () => expect(processState(facts())).toBe("registration_pending"));
  it("conflictos al compartir un número", () => {
    expect(numberConflicts(["voice", "pbx"]).some((c) => c.severity === "blocking")).toBe(true);
    expect(numberConflicts(["whatsapp"])).toEqual([]);
  });
});

describe("la restricción se aplica en el servidor", () => {
  const spainLocked = () => effectivePolicy(env({ mode: "simulated", orderingCountries: ["ES", "PT"] }), central({ mode: "simulated", orderingCountries: ["ES", "PT"], modalities: ["existing_account"] }));

  async function activeKit() {
    const k = makeKit();
    k.sim.scenario.registration = "created";
    await new NumbersService(k.deps).registerAccount(HOLDER);
    return k;
  }

  it("llamar directamente a orderNumber con un número español falla y no crea pedido", async () => {
    const k = await activeKit();
    k.flags.policy = spainLocked();
    for (const country of [undefined, "PT"]) {
      await expect(new NumbersService(k.deps).orderNumber({ directionId: "34-91", numberId: "sim-34910000001", e164: "+34910000001", country, actor: 1 })).rejects.toThrow();
    }
    expect(await k.store.numberByE164("+34910000001")).toBeNull();
  });
  it("tampoco se recoge ni se sube documentación", async () => {
    const k = await activeKit();
    k.flags.policy = spainLocked();
    await expect(new DocumentsService(k.deps).create("34-91", DOC_HOLDER, 1, "ES")).rejects.toThrow();
    k.flags.policy = effectivePolicy(env({ mode: "simulated", orderingCountries: ["ES"] }), central({ mode: "simulated", orderingCountries: ["ES"] }));
    await expect(new DocumentsService(k.deps).upload(1, "passport", "a.png", PNG_B64)).rejects.toThrow(/Zadarma/);
  });
  it("sin la modalidad de distribuidor no hay alta desde Elephant", async () => {
    const k = makeKit();
    k.flags.policy = spainLocked();
    await expect(new NumbersService(k.deps).registerAccount(HOLDER)).rejects.toThrow(/no está habilitada/);
  });
});

describe("modalidades por defecto: el distribuidor oficial está aplazado", () => {
  it("en simulación solo se abren las del recorrido principal; el distribuidor exige nombrarlo", async () => {
    const { envLimits } = await import("./runtime");
    const keep = { m: process.env.ZADARMA_MODE, l: process.env.ZADARMA_MODALITIES };
    try {
      process.env.ZADARMA_MODE = "simulated";
      delete process.env.ZADARMA_MODALITIES;
      expect(envLimits().modalities).toEqual(["existing_account", "partner_link"]);
      process.env.ZADARMA_MODALITIES = "existing_account,reseller_api";
      expect(envLimits().modalities).toEqual(["existing_account", "reseller_api"]);
      process.env.ZADARMA_MODE = "live";
      delete process.env.ZADARMA_MODALITIES;
      expect(envLimits().modalities).toEqual(["existing_account"]);
    } finally {
      if (keep.m === undefined) delete process.env.ZADARMA_MODE; else process.env.ZADARMA_MODE = keep.m;
      if (keep.l === undefined) delete process.env.ZADARMA_MODALITIES; else process.env.ZADARMA_MODALITIES = keep.l;
    }
  });
});
