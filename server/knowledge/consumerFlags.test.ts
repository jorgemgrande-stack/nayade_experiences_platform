/** Empresa sin las tablas de Knowledge: drizzle envuelve el error y el 1146 llega en `cause`. */
import { describe, expect, it, vi } from "vitest";
import { DrizzleQueryError } from "drizzle-orm/errors";

const execute = vi.fn();
vi.mock("../_core/dbRegistry", () => ({ getTenantDatabase: async () => ({ execute }) }));

import { listConsumerFlags, readConsumerSettings, setConsumerFlag } from "./consumerFlags";
import { KnowledgeNotInstalled } from "./store";

const missingTable = () =>
  new DrizzleQueryError("SELECT source FROM knowledge_sources", [], Object.assign(new Error("Table 'x.knowledge_sources' doesn't exist"), { code: "ER_NO_SUCH_TABLE", errno: 1146 }));

describe("ajustes de asistentes en una empresa sin preparar", () => {
  it("leer los ajustes deja todo apagado", async () => {
    execute.mockRejectedValue(missingTable());
    await expect(readConsumerSettings()).resolves.toEqual({});
  });

  it("listar y cambiar dicen que no está preparada, sin detalles internos", async () => {
    execute.mockRejectedValue(missingTable());
    for (const run of [() => listConsumerFlags(), () => setConsumerFlag("elea", true, 1)]) {
      const e = await run().catch((x) => x);
      expect(e).toBeInstanceOf(KnowledgeNotInstalled);
      expect(e.message).toMatch(/todavía no está preparado/);
      expect(e.message).not.toMatch(/knowledge_|0111|SELECT/);
    }
  });

  it("otro fallo de base de datos no se disfraza", async () => {
    execute.mockRejectedValue(new DrizzleQueryError("SELECT 1", [], new Error("connect ECONNREFUSED")));
    await expect(listConsumerFlags()).rejects.not.toBeInstanceOf(KnowledgeNotInstalled);
    await expect(readConsumerSettings()).rejects.toThrow();
  });
});
