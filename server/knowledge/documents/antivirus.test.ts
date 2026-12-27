/**
 * Antivirus real de la biblioteca documental: el cliente clamd REAL (INSTREAM) contra un servidor TCP local simulado que habla el
 * protocolo (sin red externa), el adaptador fail-closed y la integración con el servicio. EICAR solo si hay un clamd local configurado.
 */
import net from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { ClamdScanner } from "../../_core/files/scan/scanner";
import { documentScannerEnabled } from "./runtime";
import { FileScannerAdapter } from "./scannerAdapter";
import { DefaultTextExtractor } from "./extractors";
import { MemoryDocumentStore, MemoryFileStore, MemoryKnowledgeStore } from "./memory";
import { DocumentService } from "./service";

type Mode = "ok" | "found" | "garbage" | "hang" | "down";
const servers: net.Server[] = [];
afterEach(() => { servers.splice(0).forEach((s) => s.close()); });

/** Servidor clamd mínimo: PING→PONG, VERSION, INSTREAM→veredicto según el modo. */
function fakeClamd(mode: Mode): Promise<number> {
  return new Promise((resolve) => {
    const srv = net.createServer((sock) => {
      let buf = Buffer.alloc(0);
      sock.on("data", (d) => {
        buf = Buffer.concat([buf, d]);
        if (buf.toString("latin1").startsWith("zPING")) { sock.end("PONG\0"); return; }
        if (buf.toString("latin1").startsWith("zVERSION")) { sock.end("ClamAV 1.4.1/27500/Tue Dec 16 08:25:00 2026\0"); return; }
        if (buf.toString("latin1").startsWith("zINSTREAM") && buf.subarray(buf.length - 4).equals(Buffer.alloc(4))) {
          if (mode === "hang") return;
          sock.end(mode === "ok" ? "stream: OK\0" : mode === "found" ? "stream: Eicar-Test-Signature FOUND\0" : "stream: INSTREAM size limit exceeded. ERROR\0");
        }
      });
      sock.on("error", () => undefined);
    });
    servers.push(srv);
    srv.listen(0, "127.0.0.1", () => resolve((srv.address() as net.AddressInfo).port));
  });
}

const TXT = Buffer.from("POLITICA DE CANCELACION\nLas reservas se pueden cancelar hasta 48 horas antes sin coste alguno.\n", "utf8");

describe("cliente clamd real contra servidor simulado", () => {
  it("limpio, infectado, respuesta rara y timeout (fail-closed)", async () => {
    const ok = new ClamdScanner({ host: "127.0.0.1", port: await fakeClamd("ok") });
    expect((await ok.scan(TXT)).verdict).toBe("clean");
    const bad = new ClamdScanner({ host: "127.0.0.1", port: await fakeClamd("found") });
    expect(await bad.scan(TXT)).toEqual({ verdict: "infected", signature: "Eicar-Test-Signature" });
    const odd = new ClamdScanner({ host: "127.0.0.1", port: await fakeClamd("garbage") });
    expect((await odd.scan(TXT)).verdict).toBe("error");
    const hang = new ClamdScanner({ host: "127.0.0.1", port: await fakeClamd("hang"), timeoutMs: 150 });
    expect(await hang.scan(TXT)).toMatchObject({ verdict: "error", reason: "timeout" });
  });
  it("sin servicio escuchando: error, nunca limpio; vacío y sobre el límite también", async () => {
    const dead = new ClamdScanner({ host: "127.0.0.1", port: 1, timeoutMs: 500 });
    expect((await dead.scan(TXT)).verdict).toBe("error");
    expect(await new ClamdScanner({ host: "127.0.0.1", port: 1, maxBytes: 10 }).scan(TXT)).toMatchObject({ verdict: "error", reason: "demasiado_grande" });
    expect(await dead.scan(Buffer.alloc(0))).toMatchObject({ verdict: "error", reason: "archivo_vacio" });
  });
});

describe("adaptador y servicio con el cliente real", () => {
  async function run(mode: Mode | "none") {
    const port = mode === "none" || mode === "down" ? 1 : await fakeClamd(mode);
    const scanner = new FileScannerAdapter(mode === "none" ? null : new ClamdScanner({ host: "127.0.0.1", port, timeoutMs: mode === "hang" ? 150 : 2000 }));
    const documents = new MemoryDocumentStore(), files = new MemoryFileStore(), knowledge = new MemoryKnowledgeStore();
    const svc = new DocumentService({ documents, files, scanner, extractor: new DefaultTextExtractor(), knowledge });
    const { id } = await svc.register({ name: "a.txt", data: TXT, actor: 1 });
    return { doc: await svc.process(id), knowledge, files };
  }
  it("limpio → pendiente de revisión", async () => {
    const r = await run("ok");
    expect(r.doc.state).toBe("pending_review");
  });
  it("infectado → cuarentena visible, archivo borrado y nada extraído", async () => {
    const r = await run("found");
    expect(r.doc).toMatchObject({ state: "quarantined", reason: "infectado", scanSignature: "Eicar-Test-Signature" });
    expect(r.files.files.size).toBe(0);
    expect((await r.knowledge.list()).length).toBe(0);
  });
  it("sin escáner configurado o caído → pending_scan, nada extraído", async () => {
    for (const m of ["none", "down"] as const) { const r = await run(m); expect(r.doc.state).toBe("pending_scan"); expect((await r.knowledge.list()).length).toBe(0); }
  });
  it("respuesta anómala o timeout → análisis fallido (reintento), nunca extraído", async () => {
    for (const m of ["garbage", "hang"] as const) {
      const r = await run(m);
      expect(r.doc.state).toBe("pending_scan");
      expect(r.doc.reason).toBe("analisis_fallido");
      expect(r.doc.attempts).toBe(1);
      expect((await r.knowledge.list()).length).toBe(0);
    }
  });
});

const REAL = (process.env.KNOWLEDGE_TEST_CLAMD_HOST ?? "").trim();
describe.skipIf(!REAL)("clamd local real (opt-in: KNOWLEDGE_TEST_CLAMD_HOST)", () => {
  it("detecta la cadena EICAR de prueba y deja pasar un texto limpio", async () => {
    const s = new ClamdScanner({ host: REAL, port: Number(process.env.KNOWLEDGE_TEST_CLAMD_PORT ?? 3310) });
    const eicar = "X5O!P%@AP[4\\PZX54(P^)7CC)7}$" + "EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*";
    expect((await s.scan(Buffer.from(eicar))).verdict).toBe("infected");
    expect((await s.scan(TXT)).verdict).toBe("clean");
  });
});

describe("activación del antivirus de documentos", () => {
  it("reutiliza el antivirus del Core (CLAMD_HOST) sin variables nuevas, salvo apagado expreso; sin nada, no hay antivirus", () => {
    expect(documentScannerEnabled({})).toBe(false);
    expect(documentScannerEnabled({ CLAMD_HOST: "clamav" })).toBe(true);
    expect(documentScannerEnabled({ KNOWLEDGE_DOCUMENTS_SCAN: "clamd" })).toBe(true);
    expect(documentScannerEnabled({ CLAMD_HOST: "clamav", KNOWLEDGE_DOCUMENTS_SCAN: "off" })).toBe(false);
    expect(documentScannerEnabled({ CLAMD_HOST: "  " })).toBe(false);
  });
  it("EICAR sintético: un clamd que lo detecta deja el documento en cuarentena y nada llega al conocimiento", async () => {
    const scanner = new FileScannerAdapter(new ClamdScanner({ host: "127.0.0.1", port: await fakeClamd("found"), timeoutMs: 2000 }));
    const documents = new MemoryDocumentStore(), files = new MemoryFileStore(), knowledge = new MemoryKnowledgeStore();
    const svc = new DocumentService({ documents, files, scanner, extractor: new DefaultTextExtractor(), knowledge });
    const eicar = Buffer.from("X5O!P%@AP[4\\PZX54(P^)7CC)7}$" + "EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*");
    const { id } = await svc.register({ name: "eicar.txt", data: eicar, actor: 1 });
    const doc = await svc.process(id);
    expect(doc.state).toBe("quarantined");
    expect((await knowledge.list()).length).toBe(0);
  });
});
