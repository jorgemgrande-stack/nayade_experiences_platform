/**
 * Análisis antivirus de archivos — módulo GENÉRICO reutilizable por cualquier módulo con documentos.
 *
 * `FileScanner` es la interfaz; `ClamdScanner` habla con un servicio ClamAV (clamd) por TCP con el protocolo INSTREAM.
 * Regla de oro: FAIL-CLOSED. Solo el veredicto explícito «limpio» habilita algo; cualquier error, timeout, respuesta
 * rara o servicio caído es «error» (nunca «limpio»).
 */
import net from "node:net";

export type ScanVerdict = { verdict: "clean" } | { verdict: "infected"; signature: string } | { verdict: "error"; reason: string };
export interface ScannerHealth { up: boolean; version: string | null; signaturesAt: number | null; reason?: string }

export interface FileScanner {
  scan(data: Buffer): Promise<ScanVerdict>;
  health(): Promise<ScannerHealth>;
}

export interface ClamdOptions {
  host: string;
  port: number;
  /** Tiempo máximo de un análisis completo (por defecto 30 s). */
  timeoutMs?: number;
  /** Tamaño máximo que se envía a clamd (por defecto 25 MB); más grande = error, nunca «limpio». */
  maxBytes?: number;
}

const CHUNK = 64 * 1024;

/** Una orden de clamd por conexión: `zCOMMAND\0`. Devuelve la respuesta completa (clamd cierra al terminar). */
function exchange(o: ClamdOptions, timeoutMs: number, write: (s: net.Socket) => void): Promise<string> {
  return new Promise((resolve, reject) => {
    const s = net.connect({ host: o.host, port: o.port });
    const chunks: Buffer[] = [];
    let done = false;
    const finish = (err: Error | null, out?: string) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      s.destroy();
      err ? reject(err) : resolve(out ?? "");
    };
    const timer = setTimeout(() => finish(new Error("timeout")), timeoutMs);
    s.on("connect", () => write(s));
    s.on("data", (d) => {
      chunks.push(d);
      // la respuesta de clamd termina en NUL (modo z) o en salto de línea
      const buf = Buffer.concat(chunks);
      if (buf.includes(0)) finish(null, buf.toString("utf8"));
    });
    s.on("end", () => finish(null, Buffer.concat(chunks).toString("utf8")));
    s.on("error", (e) => finish(e));
  });
}

export class ClamdScanner implements FileScanner {
  constructor(private o: ClamdOptions) {}

  async scan(data: Buffer): Promise<ScanVerdict> {
    const max = this.o.maxBytes ?? 25 * 1024 * 1024;
    if (data.length === 0) return { verdict: "error", reason: "archivo_vacio" };
    if (data.length > max) return { verdict: "error", reason: "demasiado_grande" };
    let res: string;
    try {
      res = await exchange(this.o, this.o.timeoutMs ?? 30_000, (s) => {
        s.write("zINSTREAM\0");
        for (let i = 0; i < data.length; i += CHUNK) {
          const part = data.subarray(i, i + CHUNK);
          const len = Buffer.alloc(4);
          len.writeUInt32BE(part.length);
          s.write(len);
          s.write(part);
        }
        s.write(Buffer.alloc(4)); // longitud 0 = fin del flujo
      });
    } catch (e) {
      return { verdict: "error", reason: e instanceof Error ? e.message.slice(0, 80) : "error" };
    }
    const text = res.replace(/\0+$/, "").trim();
    if (/^stream:\s*OK$/i.test(text)) return { verdict: "clean" };
    const found = /^stream:\s*(.+?)\s+FOUND$/i.exec(text);
    if (found) return { verdict: "infected", signature: found[1].slice(0, 120) };
    return { verdict: "error", reason: `respuesta_inesperada:${text.slice(0, 60)}` };
  }

  async health(): Promise<ScannerHealth> {
    try {
      const pong = await exchange(this.o, 5_000, (s) => s.write("zPING\0"));
      if (!/PONG/.test(pong)) return { up: false, version: null, signaturesAt: null, reason: "sin_pong" };
      const v = await exchange(this.o, 5_000, (s) => s.write("zVERSION\0")).catch(() => "");
      // «ClamAV 1.4.1/27500/Tue Dec 16 08:25:00 2026»
      const m = /^ClamAV\s+([^/]+)\/(\d+)\/(.+?)\0*$/.exec(v.trim());
      const at = m ? Date.parse(m[3]) : NaN;
      return { up: true, version: m ? `${m[1]}/${m[2]}` : v.trim().slice(0, 60) || null, signaturesAt: Number.isFinite(at) ? at : null };
    } catch (e) {
      return { up: false, version: null, signaturesAt: null, reason: e instanceof Error ? e.message.slice(0, 80) : "error" };
    }
  }
}

export function clamdFromEnv(env: NodeJS.ProcessEnv = process.env, o: { maxBytes?: number; minTimeoutMs?: number } = {}): ClamdScanner | null {
  const host = (env.CLAMD_HOST ?? "").trim();
  const port = Number(env.CLAMD_PORT ?? 3310);
  if (!host || !Number.isInteger(port) || port <= 0) return null;
  return new ClamdScanner({ host, port, timeoutMs: Math.max(Number(env.CLAMD_TIMEOUT_MS ?? 30_000) || 30_000, o.minTimeoutMs ?? 0), ...(o.maxBytes ? { maxBytes: o.maxBytes } : {}) });
}
