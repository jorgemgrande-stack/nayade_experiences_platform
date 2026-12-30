/**
 * Ficheros compilados con huella en el nombre (`/assets/nombre-huella.js|css`): se sirven comprimidos y con caché larga.
 * Su contenido no cambia nunca bajo el mismo nombre (una versión nueva trae nombres nuevos y el HTML se revalida siempre).
 * Sin dependencias: comprime con zlib una sola vez por fichero y guarda el resultado en memoria; al arrancar va preparando
 * en segundo plano la versión brotli de todos, para que la primera visita tras publicar no espere. Todo lo demás (otros
 * ficheros, peticiones por tramos, navegadores sin compresión) sigue su camino en `express.static`.
 */
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import zlib from "node:zlib";
import type { RequestHandler } from "express";

const HASHED = /^\/assets\/([A-Za-z0-9._-]+-[A-Za-z0-9_-]{8}\.(js|css))$/;
const TYPES: Record<string, string> = { js: "text/javascript; charset=utf-8", css: "text/css; charset=utf-8" };
export const IMMUTABLE = "public, max-age=31536000, immutable";

const gzip = promisify(zlib.gzip);
const brotli = promisify(zlib.brotliCompress);

export function compressedAssets(distPath: string): RequestHandler & { warmed: Promise<void> } {
  const cache = new Map<string, Promise<Buffer>>();
  const compressed = (encoding: "br" | "gzip", name: string) => {
    const key = `${encoding}:${name}`;
    let body = cache.get(key);
    if (!body) {
      body = fs.promises.readFile(path.join(distPath, "assets", name)).then((raw) =>
        encoding === "br" ? brotli(raw, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 9, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: raw.length } }) : gzip(raw, { level: 9 }));
      cache.set(key, body);
      body.catch(() => cache.delete(key));
    }
    return body;
  };

  // De uno en uno (queda libre el resto del grupo de hilos) y primero la entrada, que es lo que se pide antes
  const warm = async () => {
    const names = (await fs.promises.readdir(path.join(distPath, "assets"))).filter((n) => HASHED.test(`/assets/${n}`));
    const first = (n: string) => (n.startsWith("index-") ? 0 : 1);
    for (const name of names.sort((a, b) => first(a) - first(b))) await compressed("br", name).catch(() => {});
  };

  const handler: RequestHandler = async (req, res, next) => {
    const match = (req.method === "GET" || req.method === "HEAD") && !req.headers.range ? HASHED.exec(req.path) : null;
    if (!match) return next();
    const accepted = String(req.headers["accept-encoding"] ?? "");
    const encoding = /\bbr\b/.test(accepted) ? "br" : /\bgzip\b/.test(accepted) ? "gzip" : null;
    if (!encoding) return next();
    const [, name, ext] = match;
    try {
      const data = await compressed(encoding, name);
      res.set({ "Content-Type": TYPES[ext], "Content-Encoding": encoding, "Cache-Control": IMMUTABLE, "Content-Length": String(data.length) });
      res.vary("Accept-Encoding");
      res.end(req.method === "HEAD" ? undefined : data);
    } catch {
      next(); // inexistente o ilegible: que responda el camino de siempre
    }
  };
  return Object.assign(handler, { warmed: warm().catch(() => {}) });
}
