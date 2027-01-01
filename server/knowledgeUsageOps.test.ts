/** Guardas de la operación de la 0121 (`backup-job knowledge-usage`), sin base de datos. */
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  KNOWLEDGE_USAGE_COPY_MAX_AGE_MS,
  KNOWLEDGE_USAGE_MIGRATION,
  KnowledgeUsageRefused,
  applyKnowledgeUsage,
  copyForKnowledgeUsage,
  requireKnowledgeUsageScope,
  requireVerifiedCopy,
  revertKnowledgeUsage,
} from "./_core/ops/knowledgeUsageOps";
import { heldTenantMigrations, tenantMigrations } from "./controlPlane/schemaVersions";
import { DRILL_ALLOWED, DRILL_WAITS_FOR_END, ORDINARY_PRODUCTION_ACTIONS, isAllowedDrill } from "../scripts/deploy/esRailwayLib";

const ROOT = path.resolve(__dirname, "..");
const BJ = "node dist-cp/backup-job.js knowledge-usage";
const ACTOR = "--actor gh:123:jorge";
const COPY = "20270101T101500Z-1a2b3c4d";
const OTHERS = ["quantum", "quantum-soulrise", "big-elephant-2", "bigelephant", "x-big-elephant"];

describe("0121: alcance", () => {
  it("en production solo big-elephant; en live, cualquiera; entorno declarado = real", () => {
    expect(requireKnowledgeUsageScope("production", "production", "big-elephant")).toEqual({ environment: "production", tenantId: "big-elephant" });
    expect(requireKnowledgeUsageScope("live", "live", "cms-prueba-a")).toMatchObject({ environment: "live" });
    for (const t of OTHERS) expect(() => requireKnowledgeUsageScope("production", "production", t), t).toThrow(/solo se trata en big-elephant/);
    for (const t of [undefined, "", "*", "big-elephant,quantum", "--apply"]) expect(() => requireKnowledgeUsageScope("live", "live", t), String(t)).toThrow(KnowledgeUsageRefused);
    for (const [a, b] of [[undefined, "live"], ["live", undefined], ["live", "production"], ["production", "live"], ["otro", "otro"]] as const)
      expect(() => requireKnowledgeUsageScope(a, b, "big-elephant"), `${a}/${b}`).toThrow(KnowledgeUsageRefused);
  });

  it("las escrituras se rechazan antes de abrir nada: otra empresa en production o sin operador", async () => {
    const untouched = new Proxy({}, { get: (_t, p) => { throw new Error(`se tocó ${String(p)}`); } }) as never;
    const operator = { type: "operator", id: "gh:1:a" } as const;
    const writes = (tenantId: string, actor: { type: "operator"; id: string }) => {
      const run = { tenantId, environment: "production", actualEnvironment: "production", actor };
      return [copyForKnowledgeUsage(untouched, run), applyKnowledgeUsage(untouched, { ...run, copyId: COPY }), revertKnowledgeUsage(untouched, run)];
    };
    for (const p of writes("quantum", operator)) await expect(p).rejects.toThrow(/solo se trata en big-elephant/);
    for (const p of writes("big-elephant", { type: "operator", id: "Usuario" })) await expect(p).rejects.toThrow(/Falta --actor/);
  });

  it("aplicar exige una copia anotada, de esa base y entorno, vigente, posterior al último cambio y en el almacenamiento", async () => {
    const at = new Date("2027-01-01T10:00:00Z");
    const taken = { id: 5, at, action: "knowledge_usage.copy_verified", details: { copyId: COPY, database: "es_be", environment: "production" } };
    const check = (o: { events?: unknown[]; copies?: unknown[]; copyId?: string; database?: string; environment?: string; ageMs?: number } = {}) =>
      requireVerifiedCopy(
        { events: async () => (o.events ?? [taken]) as never, copies: async () => (o.copies ?? [{ copyId: COPY, verified: true }]) as never, now: () => at.getTime() + (o.ageMs ?? 0) } as never,
        { tenantId: "big-elephant", environment: o.environment ?? "production", database: o.database ?? "es_be", copyId: "copyId" in o ? o.copyId : COPY },
      );
    await expect(check()).resolves.toBe(COPY);
    await expect(check({ copyId: undefined })).rejects.toThrow(/Indica la copia/);
    await expect(check({ copyId: "latest" })).rejects.toThrow(/Indica la copia/);
    await expect(check({ events: [] })).rejects.toThrow(/no consta/);
    await expect(check({ database: "es_otra" })).rejects.toThrow(/no consta/);
    await expect(check({ environment: "live" })).rejects.toThrow(/no consta/);
    for (const action of ["knowledge_usage.migration_applied", "knowledge_usage.revert_started"])
      await expect(check({ events: [taken, { ...taken, id: 6, action }] })).rejects.toThrow(/cambió después/);
    await expect(check({ ageMs: KNOWLEDGE_USAGE_COPY_MAX_AGE_MS + 1 })).rejects.toThrow(/24 horas/);
    await expect(check({ copies: [{ copyId: COPY, verified: false }] })).rejects.toThrow(/almacenamiento/);
  });
});

describe("0121: órdenes del drill y flujo", () => {
  it("admite solo UNA empresa, en production solo big-elephant, con operador al escribir", () => {
    const ok = [
      `${BJ} estado big-elephant --entorno production`,
      `${BJ} simular big-elephant --entorno production`,
      `${BJ} copia big-elephant --entorno production ${ACTOR}`,
      `${BJ} aplicar big-elephant --copia ${COPY} --entorno production ${ACTOR}`,
      `${BJ} revertir big-elephant --entorno production ${ACTOR}`,
      `${BJ} simular piloto --entorno live`,
      `${BJ} copia piloto --entorno live ${ACTOR}`,
      `${BJ} aplicar piloto --copia ${COPY} --entorno live ${ACTOR}`,
      `${BJ} revertir piloto --entorno live ${ACTOR}`,
    ];
    for (const c of ok) {
      expect(isAllowedDrill(c), c).toBe(true);
      expect(DRILL_WAITS_FOR_END.test(c), c).toBe(true);
    }
    const no = [
      ...OTHERS.flatMap((t) => [
        `${BJ} estado ${t} --entorno production`,
        `${BJ} simular ${t} --entorno production`,
        `${BJ} copia ${t} --entorno production ${ACTOR}`,
        `${BJ} aplicar ${t} --copia ${COPY} --entorno production ${ACTOR}`,
        `${BJ} revertir ${t} --entorno production ${ACTOR}`,
      ]),
      `${BJ} aplicar big-elephant --entorno production ${ACTOR}`,
      `${BJ} aplicar big-elephant --copia latest --entorno production ${ACTOR}`,
      `${BJ} aplicar big-elephant --copia ${COPY} --entorno production`,
      `${BJ} copia big-elephant --entorno production`,
      `${BJ} revertir big-elephant,quantum --entorno production ${ACTOR}`,
      `${BJ} aplicar * --copia ${COPY} --entorno live ${ACTOR}`,
      `${BJ} aplicar big-elephant --copia ${COPY} --entorno production ${ACTOR} --include-held 0119_payment_recovery`,
      "node dist-cp/backup-job.js migrate-tenants --include-held 0121_knowledge_usage --only big-elephant --apply",
    ];
    for (const c of no) expect(isAllowedDrill(c), c).toBe(false);
    expect(DRILL_ALLOWED.filter((r) => r.source.includes("knowledge-usage"))).toHaveLength(3);
  });

  it("el flujo: entorno protegido, solo big-elephant en production, copia obligatoria al aplicar", () => {
    const wf = fs.readFileSync(path.join(ROOT, ".github/workflows/deploy-elephant-source.yml"), "utf8");
    for (const a of ["estado", "simulacion", "copia", "aplicar", "revertir"]) {
      expect(wf).toContain(`- conocimiento-uso-${a}\n`.replace("\n", wf.includes("\r\n") ? "\r\n" : "\n"));
      expect(ORDINARY_PRODUCTION_ACTIONS as readonly string[]).not.toContain(`conocimiento-uso-${a}`);
    }
    expect(wf).toContain('if [ "${ES_ENV}" != "live" ] && ! { [ "${ES_ENV}" = "production" ] && [ "${ES_ONLY}" = "big-elephant" ]; }; then echo "La 0121 no se trata');
    expect(wf).toContain('drill "aplicar ${ES_ONLY} --copia ${ES_COPIA} --entorno ${ES_ENV} ${ACTOR}"');
    expect(wf).not.toContain("include-held");
  });

  it("0121 sigue retenida: no entra en el esquema esperado y sí en las que no cuentan como versión", () => {
    expect(tenantMigrations()).not.toContain(KNOWLEDGE_USAGE_MIGRATION);
    expect(heldTenantMigrations()).toContain(KNOWLEDGE_USAGE_MIGRATION);
  });
});
