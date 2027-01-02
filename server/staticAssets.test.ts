import express from "express";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { compressedAssets, IMMUTABLE } from "./_core/staticAssets";

const dist = fs.mkdtempSync(path.join(os.tmpdir(), "assets-"));
const source = "export const x = 'contenido de ejemplo';\n".repeat(200);
let server: http.Server;
let port = 0;

beforeAll(async () => {
  fs.mkdirSync(path.join(dist, "assets"));
  fs.writeFileSync(path.join(dist, "assets", "index-Ab12Cd34.js"), source);
  fs.writeFileSync(path.join(dist, "assets", "logo.js"), source);
  const app = express();
  app.use(compressedAssets(dist));
  app.use(express.static(dist));
  app.use((_req, res) => void res.status(404).end());
  server = app.listen(0);
  port = (server.address() as { port: number }).port;
});
afterAll(() => {
  server.close();
  fs.rmSync(dist, { recursive: true, force: true });
});

// `fetch` descomprime solo: se usa http para ver lo que viaja de verdad
const get = (url: string, headers: Record<string, string> = {}) =>
  new Promise<{ status: number; headers: http.IncomingHttpHeaders; body: Buffer }>((resolve, reject) => {
    http.get({ port, path: url, headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => resolve({ status: res.statusCode!, headers: res.headers, body: Buffer.concat(chunks) }));
    }).on("error", reject);
  });

describe("ficheros compilados: comprimidos y con caché larga", () => {
  it("brotli o gzip según el navegador, con el mismo contenido", async () => {
    for (const [accept, decode] of [["gzip, br", zlib.brotliDecompressSync], ["gzip", zlib.gunzipSync]] as const) {
      const r = await get("/assets/index-Ab12Cd34.js", { "accept-encoding": accept });
      expect(r.status).toBe(200);
      expect(r.headers["cache-control"]).toBe(IMMUTABLE);
      expect(r.headers.vary).toContain("Accept-Encoding");
      expect(r.body.length).toBeLessThan(source.length / 4);
      expect(decode(r.body).toString()).toBe(source);
    }
  });

  it("al arrancar prepara los compilados, y sin carpeta no falla", async () => {
    const handler = compressedAssets(dist);
    await handler.warmed;
    // Ya preparado: se sirve aunque el fichero desaparezca del disco
    const file = path.join(dist, "assets", "warm-Zz12Zz34.js");
    fs.writeFileSync(file, source);
    const warmed = compressedAssets(dist);
    await warmed.warmed;
    fs.rmSync(file);
    const app = express();
    app.use(warmed);
    const s = app.listen(0);
    try {
      const status = await new Promise<number>((resolve, reject) => {
        http.get({ port: (s.address() as { port: number }).port, path: "/assets/warm-Zz12Zz34.js", headers: { "accept-encoding": "br" } }, (res) => {
          res.resume();
          res.on("end", () => resolve(res.statusCode!));
        }).on("error", reject);
      });
      expect(status).toBe(200);
    } finally {
      s.close();
    }
    await expect(compressedAssets(path.join(dist, "no-existe")).warmed).resolves.toBeUndefined();
  });

  it("sin compresión, sin huella, inexistente o fuera de la carpeta: el camino de siempre", async () => {
    const plain = await get("/assets/index-Ab12Cd34.js");
    expect(plain.headers["content-encoding"]).toBeUndefined();
    expect(plain.body.toString()).toBe(source);
    expect((await get("/assets/logo.js", { "accept-encoding": "br" })).headers["cache-control"]).not.toBe(IMMUTABLE);
    expect((await get("/assets/no-existe-Ab12Cd34.js", { "accept-encoding": "br" })).status).toBe(404);
    expect((await get("/assets/..%2F..%2Fpackage-Ab12Cd34.js", { "accept-encoding": "br" })).status).toBe(404);
  });
});
