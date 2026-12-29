import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("../../_core/dbRegistry", () => ({
  getTenantDatabase: async () => ({ execute: async () => { throw Object.assign(new Error("Table 'x.knowledge_documents' doesn't exist"), { code: "ER_NO_SUCH_TABLE" }); } }),
}));

import { KnowledgeNotInstalled } from "../store";
import { CoreFileStore, TenantDbDocumentStore, toDocument } from "./sqlStore";

describe("adaptador SQL de documentos", () => {
  it("convierte una fila: JSON de ids, nulos y estado desconocido → error", () => {
    const d = toDocument({ id: 3, name: "a.txt", mime: "text/plain", size_bytes: "10", sha256: "x", file_key: "k", state: "pending_review", attempts: 1, next_attempt_at: null, entry_ids: "[4,5]", sections: 2, created_at: "100", updated_at: 200, revoked_at: null });
    expect(d).toMatchObject({ id: 3, size: 10, entryIds: [4, 5], nextAttemptAt: null, revokedAt: null, createdAt: 100, state: "pending_review" });
    expect(toDocument({ id: 1, state: "raro", entry_ids: "no-json" })).toMatchObject({ state: "error", entryIds: [] });
  });

  it("sin la migración 0113 falla de forma controlada (KnowledgeNotInstalled)", async () => {
    const s = new TenantDbDocumentStore();
    await expect(s.list()).rejects.toBeInstanceOf(KnowledgeNotInstalled);
    await expect(s.get(1)).rejects.toThrow(/todavía no está preparada/);
    await expect(s.saveSections(1, [])).rejects.toBeInstanceOf(KnowledgeNotInstalled);
  });

  it("el almacén de archivos escribe y borra en el backend de objetos del Core (disco local de prueba)", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kdfs-"));
    const prev = { ...process.env };
    process.env.LOCAL_STORAGE_PATH = dir;
    for (const k of ["S3_ACCESS_KEY", "S3_SECRET_KEY", "BUILT_IN_FORGE_API_URL", "BUILT_IN_FORGE_API_KEY"]) delete process.env[k];
    try {
      const f = new CoreFileStore();
      await f.put("knowledge-documents/abc", Buffer.from("hola"));
      expect((await f.get("knowledge-documents/abc"))?.toString()).toBe("hola");
      await f.delete("knowledge-documents/abc");
      expect(await f.get("knowledge-documents/abc")).toBeNull();
    } finally { process.env = prev; fs.rmSync(dir, { recursive: true, force: true }); }
  });
});
