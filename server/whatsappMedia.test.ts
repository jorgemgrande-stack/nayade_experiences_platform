/**
 * WhatsApp Business · adjuntos (WA05). Sin red, sin Meta y sin IA reales: la Graph API, el antivirus y el almacenamiento
 * (disco temporal) se simulan. Cubre formatos y tamaños oficiales, tipo por contenido, antivirus fail-closed, aislamiento
 * entre empresas y entre conversaciones, enlaces firmados con caducidad, ventana de 24 h, envío y que la IA no lee adjuntos.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./_core/tenant", async (orig) => ({ ...(await orig<object>()), isMultiTenant: () => true }));

const { LocalObjectBackend } = await import("./_core/files/backend");
const { FileService, signedLink, verifySignedLink } = await import("./_core/files/service");
const { detectContentType } = await import("./_core/files/contentType");
const { MemoryObjectMetaStore } = await import("./storedObjectsDb");
const { runWithTenant } = await import("./_core/tenant");
const { MemoryWhatsappStore } = await import("./whatsappCloud/store");
const { WhatsappService, WhatsappError } = await import("./whatsappCloud/service");
const { WhatsappMedia, WA_MEDIA_OWNER } = await import("./whatsappCloud/media");
const { parseWebhook } = await import("./whatsappCloud/webhook");
const { checkMedia, mediaErrorCode, MEDIA_ERROR_TEXT, ATTACHMENT_LINK_TTL_SECONDS, META_MEDIA, INBOUND_VIDEO_MAX_BYTES } = await import("../shared/whatsappMedia");
const { CATEGORIES } = await import("./_core/files/categories");

type FileScanner = import("./_core/files/scan/scanner").FileScanner;

const MB = 1024 * 1024;
const NOW = new Date("2026-11-10T21:00:00Z");
const PHONE = "1098765432101";
const CREDS = { phoneNumberId: PHONE, wabaId: "2098765432102", accessToken: `EAAG${"x".repeat(24)}`, appSecret: "s".repeat(32), verifyToken: "v".repeat(30) };
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(200, 1)]);
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200, 2)]);
const PDF = Buffer.from("%PDF-1.7\n1 0 obj << >> endobj\n%%EOF\n");
const OGG = Buffer.concat([Buffer.from("OggS"), Buffer.alloc(100, 3)]);
const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from("ftypisom"), Buffer.alloc(100, 4)]);
const HTML = Buffer.from("<!doctype html><html><script>alert(1)</script></html>");
const EXE = Buffer.concat([Buffer.from("MZ"), Buffer.alloc(300, 0)]);

let dir: string;
const env = { ...process.env };
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "wa-media-"));
  process.env.TENANT_MODE = "multi";
  process.env.JWT_SECRET = "j".repeat(40);
  process.env.APP_URL = "https://empresa-a.example";
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
  process.env = { ...env };
});

const inA = <T,>(fn: () => Promise<T>) => runWithTenant("empresa-a", fn);

function fileService(ceiling = 25 * MB) {
  const svc = new FileService({ backend: () => new LocalObjectBackend(dir), meta: new MemoryObjectMetaStore(), retryDelayMs: 1 });
  return {
    svc,
    files: { put: (i: any) => svc.put(i), listByOwner: (t: string, id: string) => svc.listByOwner(t, id), delete: (id: string) => svc.delete(id), link: (id: string, ttl: number) => signedLink(id, ttl), ceilingBytes: () => ceiling },
  };
}

type Call = { url: string; method: string; auth: string | null; body?: any };
/** Meta simulada: datos del medio, descarga, subida y envío. */
function fakeMeta(o: { media?: Record<string, { data: Buffer; mime: string; sha?: string | null; size?: number; url?: string }>; failSend?: boolean; failDownload?: boolean } = {}) {
  const calls: Call[] = [];
  let n = 0;
  const fetch = async (url: string, init: { method: string; headers: Record<string, string>; body?: any }) => {
    calls.push({ url, method: init.method, auth: init.headers.Authorization ?? null, body: init.body });
    const json = (status: number, j: unknown) => ({ ok: status < 300, status, json: async () => j });
    const u = new URL(url);
    if (u.hostname === "graph.facebook.com") {
      const mediaId = u.pathname.split("/").pop()!;
      if (init.method === "GET" && o.media?.[mediaId]) {
        const m = o.media[mediaId];
        return json(200, { url: m.url ?? `https://lookaside.fb.com/whatsapp_business/attachments/?mid=${mediaId}`, mime_type: m.mime, sha256: m.sha === undefined ? crypto.createHash("sha256").update(m.data).digest("hex") : m.sha, file_size: m.size ?? m.data.length });
      }
      if (init.method === "POST" && u.pathname.endsWith("/media")) return o.failSend ? json(500, { error: { message: "caído" } }) : json(200, { id: "MEDIAUP1234" });
      if (init.method === "POST" && u.pathname.endsWith("/messages")) return o.failSend ? json(500, { error: { message: "caído" } }) : json(200, { messages: [{ id: `wamid.OUT${++n}` }] });
      return json(404, { error: { message: "no existe" } });
    }
    const hit = Object.values(o.media ?? {}).find((m) => (m.url ?? "").startsWith(url) || url.includes("lookaside.fb.com"));
    if (o.failDownload || !hit) return json(500, {});
    const id = u.searchParams.get("mid") ?? "";
    const m = o.media?.[id] ?? hit;
    return { ok: true, status: 200, json: async () => ({}), arrayBuffer: async () => m.data.buffer.slice(m.data.byteOffset, m.data.byteOffset + m.data.byteLength), headers: { get: (h: string) => (h.toLowerCase() === "content-length" ? String(m.data.length) : null) } };
  };
  return { calls, fetch: fetch as any };
}

function mediaPayload(kind: "image" | "audio" | "video" | "document" | "sticker", id: string, extra: Record<string, unknown> = {}, wamid = `wamid.IN-${id}`) {
  return {
    object: "whatsapp_business_account",
    entry: [{ id: "x", changes: [{ field: "messages", value: { metadata: { phone_number_id: PHONE }, contacts: [{ wa_id: "34611222333", profile: { name: "Ana QA" } }], messages: [{ id: wamid, from: "34611222333", timestamp: String(Math.floor(NOW.getTime() / 1000) - 60), type: kind, [kind]: { id, mime_type: "x/y", ...extra } }] } }] }],
  };
}

function setup(o: { scanner?: FileScanner | null; meta?: ReturnType<typeof fakeMeta>; ceiling?: number; llm?: (m: any[]) => Promise<string>; now?: Date } = {}) {
  const store = new MemoryWhatsappStore(() => (o.now ?? NOW).getTime());
  const meta = o.meta ?? fakeMeta();
  const fs_ = fileService(o.ceiling);
  const logs: Array<{ event: string; data?: any }> = [];
  const media = new WhatsappMedia({ files: fs_.files, scanner: o.scanner ?? null, log: (event, data) => void logs.push({ event, data }) });
  const llmCalls: any[][] = [];
  const svc = new WhatsappService({
    store,
    credentials: async () => CREDS,
    fetch: meta.fetch,
    llm: async (m) => {
      llmCalls.push(m);
      return o.llm ? o.llm(m) : JSON.stringify({ decision: "respond", reply: "ok" });
    },
    knowledge: async () => "# Negocio",
    companyName: () => "Empresa QA",
    quota: { reserve: async () => true, release: async () => undefined },
    webhookUrl: () => "https://empresa-a.example/api/whatsapp/webhook",
    now: () => o.now ?? NOW,
    media,
  });
  return { svc, store, meta, media, files: fs_, logs, llmCalls };
}

/** Recibe un adjunto por el webhook y lo descarga (lo que hace la ruta tras responder a Meta). */
async function receive(s: ReturnType<typeof setup>, payload: unknown) {
  const r = await s.svc.handleWebhook(payload);
  await s.svc.handleMedia(r.media);
  return r;
}
const scanner = (verdict: any): FileScanner => ({ scan: async () => verdict, health: async () => ({ up: true, version: "t", signaturesAt: null }) });

describe("límites oficiales de Meta y tipo por contenido", () => {
  it("acepta los formatos admitidos de cada familia", () => {
    for (const [type, kind] of [["image/jpeg", "image"], ["image/png", "image"], ["audio/ogg", "audio"], ["audio/amr", "audio"], ["audio/mpeg", "audio"], ["audio/mp4", "audio"], ["audio/aac", "audio"], ["video/mp4", "video"], ["video/3gpp", "video"], ["application/pdf", "document"], ["application/msword", "document"], ["application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "document"], ["application/vnd.ms-powerpoint", "document"], ["text/plain", "document"]] as const) {
      expect(checkMedia({ type, sizeBytes: 1000 })).toMatchObject({ ok: true, kind });
    }
  });
  it("rechaza tipos no admitidos y vacíos", () => {
    for (const type of ["image/webp", "image/gif", "image/svg+xml", "text/html", "application/zip", "application/octet-stream", "application/x-ole-storage", "video/webm"]) {
      expect(checkMedia({ type, sizeBytes: 1000 })).toMatchObject({ ok: false, problem: "unsupported_type" });
    }
    expect(checkMedia({ type: "image/png", sizeBytes: 0 })).toMatchObject({ ok: false, problem: "empty" });
  });
  it("tamaño por familia: 5 MB imagen, 16 MB audio y vídeo, 100 MB documento; y el techo de la plataforma", () => {
    expect(META_MEDIA.image.maxBytes).toBe(5 * MB);
    expect(checkMedia({ type: "image/png", sizeBytes: 5 * MB })).toMatchObject({ ok: true });
    expect(checkMedia({ type: "image/png", sizeBytes: 5 * MB + 1 })).toMatchObject({ ok: false, problem: "too_large" });
    expect(checkMedia({ type: "audio/ogg", sizeBytes: 16 * MB + 1 })).toMatchObject({ ok: false, problem: "too_large" });
    expect(checkMedia({ type: "video/mp4", sizeBytes: 16 * MB })).toMatchObject({ ok: true });
    expect(checkMedia({ type: "application/pdf", sizeBytes: 100 * MB })).toMatchObject({ ok: true });
    expect(checkMedia({ type: "application/pdf", sizeBytes: 100 * MB + 1 })).toMatchObject({ ok: false, problem: "too_large" });
    expect(checkMedia({ type: "application/pdf", sizeBytes: 30 * MB, ceilingBytes: 25 * MB })).toMatchObject({ ok: false, problem: "too_large", maxBytes: 25 * MB });
  });
  it("la familia declarada debe coincidir con el contenido", () => {
    expect(checkMedia({ type: "application/pdf", sizeBytes: 10, expected: "image" })).toMatchObject({ ok: false, problem: "kind_mismatch" });
  });
  it("detecta por contenido notas de voz Ogg, AMR, AAC y 3GP, sin fiarse del tipo declarado", () => {
    expect(detectContentType(OGG, "image/png")).toBe("audio/ogg");
    expect(detectContentType(Buffer.from("#!AMR\n....."))).toBe("audio/amr");
    expect(detectContentType(Buffer.from([0xff, 0xf1, 0x50, 0x80, 0x01, 0x00]))).toBe("audio/aac");
    expect(detectContentType(Buffer.concat([Buffer.from([0, 0, 0, 20]), Buffer.from("ftyp3gp4"), Buffer.alloc(20)]))).toBe("video/3gpp");
    expect(detectContentType(MP4)).toBe("video/mp4");
    expect(detectContentType(EXE, "application/pdf")).toBe("application/octet-stream");
  });
  it("la categoría de almacenamiento es privada, con el permiso del CRM, y no admite HTML, SVG ni ejecutables", () => {
    const c = CATEGORIES["whatsapp-media"];
    expect(c.visibility).toBe("private");
    expect(c.permission).toBe("crm.view");
    for (const t of ["text/html", "image/svg+xml", "application/zip", "application/octet-stream", "application/x-ole-storage"]) expect((c.types as readonly string[]).includes(t)).toBe(false);
  });
  it("cada mensaje de error del servidor tiene código y se reconoce en el panel", () => {
    for (const [code, text] of Object.entries(MEDIA_ERROR_TEXT)) expect(mediaErrorCode(text)).toBe(code);
    expect(mediaErrorCode("otro mensaje")).toBeNull();
  });
});

describe("webhook: adjuntos", () => {
  it("extrae el id del archivo de imagen, audio, vídeo y documento; el sticker y un id raro, no", () => {
    for (const k of ["image", "audio", "video", "document"] as const) {
      const p = parseWebhook(mediaPayload(k, "MEDIA12345", k === "document" ? { filename: "contrato.pdf" } : {}), PHONE);
      expect(p.messages[0].media).toMatchObject({ kind: k, mediaId: "MEDIA12345" });
    }
    expect(parseWebhook(mediaPayload("document", "MEDIA12345", { filename: "contrato.pdf" }), PHONE).messages[0].media?.fileName).toBe("contrato.pdf");
    expect(parseWebhook(mediaPayload("sticker", "MEDIA12345"), PHONE).messages[0].media).toBeUndefined();
    expect(parseWebhook(mediaPayload("image", "../x"), PHONE).messages[0].media).toBeUndefined();
    // El marcador de texto sigue ahí como alternativa
    expect(parseWebhook(mediaPayload("image", "MEDIA12345", { caption: "mira" }), PHONE).messages[0].text).toBe("[Imagen] mira");
  });
});

describe("recepción", () => {
  it("foto: se descarga con la clave de la empresa, se guarda y se asocia al mensaje y al cliente", async () => {
    await inA(async () => {
      const meta = fakeMeta({ media: { MEDIAIMG01: { data: JPEG, mime: "image/jpeg" } } });
      const s = setup({ meta });
      const r = await receive(s, mediaPayload("image", "MEDIAIMG01", { caption: "Mi DNI" }));
      expect(r.media).toHaveLength(1);
      const d = await s.svc.conversation(1);
      expect(d.attachments).toHaveLength(1);
      expect(d.attachments[0]).toMatchObject({ kind: "image", contentType: "image/jpeg", sizeBytes: JPEG.length, previewable: true, messageId: d.messages[0].id });
      expect(JSON.stringify(d.attachments)).not.toMatch(/storageKey|t\/empresa-a/);
      expect(d.messages[0].errorCode).toBeNull();
      // Misma conversación y cliente que el mensaje
      expect(d.conversation.waId).toBe("34611222333");
      // La clave solo va en la cabecera y la descarga solo va a servidores de Meta
      expect(meta.calls.every((c) => c.auth === `Bearer ${CREDS.accessToken}` && !c.url.includes(CREDS.accessToken))).toBe(true);
      expect(meta.calls.some((c) => c.url.startsWith("https://lookaside.fb.com/"))).toBe(true);
      // El archivo está en el espacio de la empresa y no es público
      const rows = await s.files.svc.listByOwner(WA_MEDIA_OWNER, String(d.messages[0].id));
      expect(rows[0]).toMatchObject({ category: "whatsapp-media", visibility: "private", ownerType: WA_MEDIA_OWNER });
      expect(rows[0].storageKey.startsWith("t/empresa-a/o/whatsapp-media/")).toBe(true);
    });
  });

  it("documento PDF, nota de voz y vídeo: tipo y tamaño identificados", async () => {
    await inA(async () => {
      const s = setup({ meta: fakeMeta({ media: { MEDIADOC001: { data: PDF, mime: "application/pdf" }, MEDIAAUD001: { data: OGG, mime: "audio/ogg; codecs=opus" }, MEDIAVID001: { data: MP4, mime: "video/mp4" } } }) });
      await receive(s, mediaPayload("document", "MEDIADOC001", { filename: "presupuesto.pdf" }, "wamid.A"));
      await receive(s, mediaPayload("audio", "MEDIAAUD001", { voice: true }, "wamid.B"));
      await receive(s, mediaPayload("video", "MEDIAVID001", {}, "wamid.C"));
      const a = (await s.svc.conversation(1)).attachments;
      expect(a.map((x) => [x.kind, x.contentType, x.sizeBytes])).toEqual([["document", "application/pdf", PDF.length], ["audio", "audio/ogg", OGG.length], ["video", "video/mp4", MP4.length]]);
      expect(a[0].fileName).toBe("presupuesto.pdf");
      expect(a.every((x) => x.previewable)).toBe(true);
    });
  });

  it("Meta anuncia un tamaño excedido: no se descarga nada y el mensaje lo indica", async () => {
    await inA(async () => {
      const meta = fakeMeta({ media: { MEDIAIMG02: { data: JPEG, mime: "image/jpeg", size: 6 * MB } } });
      const s = setup({ meta });
      await receive(s, mediaPayload("image", "MEDIAIMG02"));
      const d = await s.svc.conversation(1);
      expect(d.attachments).toHaveLength(0);
      expect(d.messages[0].errorCode).toBe("media_too_large");
      expect(d.messages[0].errorTitle).toBeNull();
      expect(meta.calls.some((c) => c.url.includes("lookaside"))).toBe(false);
      // El marcador de texto sigue siendo la alternativa
      expect(d.messages[0].body).toBe("[Imagen]");
    });
  });

  it("tamaño real mayor que el anunciado: se rechaza igualmente", async () => {
    await inA(async () => {
      const big = Buffer.concat([JPEG, Buffer.alloc(5 * MB)]);
      const s = setup({ meta: fakeMeta({ media: { MEDIAIMG03: { data: big, mime: "image/jpeg", size: 1000, sha: null } } }) });
      await receive(s, mediaPayload("image", "MEDIAIMG03"));
      const d = await s.svc.conversation(1);
      expect(d.attachments).toHaveLength(0);
      expect(d.messages[0].errorCode).toBe("media_too_large");
    });
  });

  describe("vídeos entrantes de hasta 64 MB (el envío sigue en 16 MB)", () => {
    const video = (mb: number) => Buffer.concat([MP4, Buffer.alloc(mb * MB, 5)]);

    it("un vídeo de 30 MB (más que el envío y que el techo general de 25 MB) se descarga, se analiza y se guarda", async () => {
      await inA(async () => {
        const scans: number[] = [];
        const scanner: FileScanner = { scan: async (d: Buffer) => (scans.push(d.length), { verdict: "clean" as const }), health: async () => ({ up: true, version: null, signaturesAt: null }) } as any;
        const s = setup({ scanner, meta: fakeMeta({ media: { MEDIAVID30: { data: video(30), mime: "video/mp4" } } }) });
        await receive(s, mediaPayload("video", "MEDIAVID30"));
        const d = await s.svc.conversation(1);
        expect(d.messages[0].errorCode).toBeNull();
        expect(d.attachments).toHaveLength(1);
        expect(d.attachments[0]).toMatchObject({ kind: "video", contentType: "video/mp4", previewable: true });
        expect(d.attachments[0].sizeBytes).toBeGreaterThan(30 * MB);
        expect(scans).toHaveLength(1); // el antivirus sigue analizándolo
      });
    });

    it("un vídeo infectado de 30 MB no se guarda", async () => {
      await inA(async () => {
        const scanner = { scan: async () => ({ verdict: "infected" as const, signature: "Test.Sig" }), health: async () => ({ up: true, version: null, signaturesAt: null }) } as any;
        const s = setup({ scanner, meta: fakeMeta({ media: { MEDIAVID31: { data: video(30), mime: "video/mp4" } } }) });
        await receive(s, mediaPayload("video", "MEDIAVID31"));
        const d = await s.svc.conversation(1);
        expect(d.attachments).toHaveLength(0);
        expect(d.messages[0].errorCode).toBe("media_infected");
      });
    });

    it("más de 64 MB anunciados por Meta: no se descarga y el mensaje lo explica", async () => {
      await inA(async () => {
        const meta = fakeMeta({ media: { MEDIAVID70: { data: MP4, mime: "video/mp4", size: 70 * MB } } });
        const s = setup({ meta });
        await receive(s, mediaPayload("video", "MEDIAVID70"));
        const d = await s.svc.conversation(1);
        expect(d.attachments).toHaveLength(0);
        expect(d.messages[0].errorCode).toBe("media_too_large");
        expect(meta.calls.some((c) => c.url.includes("lookaside"))).toBe(false);
      });
    });

    it("más de 64 MB reales aunque Meta anuncie menos: se rechaza", async () => {
      await inA(async () => {
        const s = setup({ meta: fakeMeta({ media: { MEDIAVID71: { data: video(65), mime: "video/mp4", size: 1000, sha: null } } }) });
        await receive(s, mediaPayload("video", "MEDIAVID71"));
        const d = await s.svc.conversation(1);
        expect(d.attachments).toHaveLength(0);
        expect(d.messages[0].errorCode).toBe("media_too_large");
      });
    });

    it("el resto de tipos conserva su límite: un documento de 30 MB con techo de 25 MB sigue rechazado", async () => {
      await inA(async () => {
        const doc = Buffer.concat([PDF, Buffer.alloc(30 * MB, 32)]);
        const s = setup({ meta: fakeMeta({ media: { MEDIADOC30: { data: doc, mime: "application/pdf" } } }) });
        await receive(s, mediaPayload("document", "MEDIADOC30"));
        const d = await s.svc.conversation(1);
        expect(d.attachments).toHaveLength(0);
        expect(d.messages[0].errorCode).toBe("media_too_large");
      });
    });

    it("el ENVÍO de vídeo no cambia: más de 16 MB se rechaza", async () => {
      await inA(async () => {
        expect(checkMedia({ type: "video/mp4", sizeBytes: 16 * MB + 1 })).toMatchObject({ ok: false, problem: "too_large", maxBytes: 16 * MB });
        expect(checkMedia({ type: "video/mp4", sizeBytes: 40 * MB, limitBytes: INBOUND_VIDEO_MAX_BYTES })).toMatchObject({ ok: true });
        const s = setup();
        await s.svc.handleWebhook(mediaPayload("image", "MEDIAIMGX01"));
        await expect(s.svc.sendAttachment(1, { fileName: "grande.mp4", data: video(17) }, 7)).rejects.toMatchObject({ code: "invalid_input", message: MEDIA_ERROR_TEXT.too_large });
      });
    });
  });

  it("tipo no permitido o que no corresponde a lo declarado: no se guarda", async () => {
    await inA(async () => {
      const s = setup({ meta: fakeMeta({ media: { MEDIAHTML01: { data: HTML, mime: "image/jpeg" }, MEDIAEXE001: { data: EXE, mime: "application/pdf" }, MEDIAPDF001: { data: PDF, mime: "image/jpeg" } } }) });
      await receive(s, mediaPayload("image", "MEDIAHTML01", {}, "wamid.1"));
      await receive(s, mediaPayload("document", "MEDIAEXE001", {}, "wamid.2"));
      await receive(s, mediaPayload("image", "MEDIAPDF001", {}, "wamid.3"));
      const d = await s.svc.conversation(1);
      expect(d.attachments).toHaveLength(0);
      expect(d.messages.map((m) => m.errorCode)).toEqual(["media_unsupported_type", "media_unsupported_type", "media_kind_mismatch"]);
    });
  });

  it("antivirus: un archivo infectado no se guarda; si el análisis no está disponible no se muestra y se puede reintentar", async () => {
    await inA(async () => {
      const infected = setup({ scanner: scanner({ verdict: "infected", signature: "Eicar" }), meta: fakeMeta({ media: { MEDIAIMG04: { data: JPEG, mime: "image/jpeg" } } }) });
      await receive(infected, mediaPayload("image", "MEDIAIMG04"));
      expect((await infected.svc.conversation(1)).attachments).toHaveLength(0);
      expect((await infected.svc.conversation(1)).messages[0].errorCode).toBe("media_infected");

      let up = false;
      const flaky: FileScanner = { scan: async () => (up ? { verdict: "clean" } : { verdict: "error", reason: "timeout" }), health: async () => ({ up, version: null, signaturesAt: null }) };
      const s = setup({ scanner: flaky, meta: fakeMeta({ media: { MEDIAIMG05: { data: JPEG, mime: "image/jpeg" } } }) });
      await receive(s, mediaPayload("image", "MEDIAIMG05"));
      let d = await s.svc.conversation(1);
      expect(d.attachments).toHaveLength(0);
      expect(d.messages[0]).toMatchObject({ errorCode: "media_scan_unavailable", errorTitle: "MEDIAIMG05" });
      up = true;
      expect(await s.svc.retryMedia(d.messages[0].id)).toEqual({ outcome: "stored" });
      d = await s.svc.conversation(1);
      expect(d.attachments).toHaveLength(1);
      expect(d.messages[0].errorCode).toBeNull();
      // Lo que ya está guardado no se puede «reintentar»
      await expect(s.svc.retryMedia(d.messages[0].id)).rejects.toThrow(WhatsappError);
    });
  });

  it("sin antivirus configurado el archivo se guarda y queda constancia en el registro", async () => {
    await inA(async () => {
      const s = setup({ meta: fakeMeta({ media: { MEDIAIMG06: { data: JPEG, mime: "image/jpeg" } } }) });
      await receive(s, mediaPayload("image", "MEDIAIMG06"));
      expect((await s.svc.conversation(1)).attachments).toHaveLength(1);
      expect(s.logs.some((l) => l.event === "attachment_unscanned")).toBe(true);
    });
  });

  it("huella distinta de la que anuncia Meta: se descarta", async () => {
    await inA(async () => {
      const s = setup({ meta: fakeMeta({ media: { MEDIAIMG07: { data: JPEG, mime: "image/jpeg", sha: "a".repeat(64) } } }) });
      await receive(s, mediaPayload("image", "MEDIAIMG07"));
      expect((await s.svc.conversation(1)).messages[0].errorCode).toBe("media_integrity");
    });
  });

  it("una dirección de descarga que no es de Meta no se visita nunca", async () => {
    await inA(async () => {
      for (const url of ["https://evil.example/x.jpg", "http://lookaside.fb.com/x", "https://lookaside.fb.com.evil.example/x", "https://user:pw@lookaside.fb.com/x"]) {
        const meta = fakeMeta({ media: { MEDIAIMG08: { data: JPEG, mime: "image/jpeg", url } } });
        const s = setup({ meta });
        await receive(s, mediaPayload("image", "MEDIAIMG08"));
        expect((await s.svc.conversation(1)).messages[0].errorCode).toBe("media_download_failed");
        expect(meta.calls.some((c) => new URL(c.url).hostname !== "graph.facebook.com")).toBe(false);
      }
    });
  });

  it("el mismo webhook repetido no duplica el archivo", async () => {
    await inA(async () => {
      const s = setup({ meta: fakeMeta({ media: { MEDIAIMG09: { data: JPEG, mime: "image/jpeg" } } }) });
      await receive(s, mediaPayload("image", "MEDIAIMG09"));
      const again = await receive(s, mediaPayload("image", "MEDIAIMG09"));
      expect(again.media).toHaveLength(0);
      expect((await s.svc.conversation(1)).attachments).toHaveLength(1);
    });
  });

  it("sin descarga posible, el mensaje conserva su marcador de texto", async () => {
    await inA(async () => {
      const s = setup({ meta: fakeMeta({ media: { MEDIAIMG10: { data: JPEG, mime: "image/jpeg" } }, failDownload: true }) });
      await receive(s, mediaPayload("image", "MEDIAIMG10", { caption: "foto" }));
      const d = await s.svc.conversation(1);
      expect(d.messages[0]).toMatchObject({ kind: "image", body: "[Imagen] foto", errorCode: "media_download_failed", errorTitle: "MEDIAIMG10" });
    });
  });
});

describe("entrega: enlaces firmados, permisos y aislamiento", () => {
  async function withImage() {
    const s = setup({ meta: fakeMeta({ media: { MEDIAIMG11: { data: JPEG, mime: "image/jpeg" } } }) });
    await receive(s, mediaPayload("image", "MEDIAIMG11"));
    const d = await s.svc.conversation(1);
    return { s, att: d.attachments[0] };
  }

  it("el enlace es firmado, de pocos minutos y caduca", async () => {
    await inA(async () => {
      const { s, att } = await withImage();
      const l = await s.svc.attachmentLink(1, att.messageId, att.objectId);
      const u = new URL(l.url);
      expect(u.pathname).toBe(`/api/files/${att.objectId}`);
      expect(ATTACHMENT_LINK_TTL_SECONDS).toBeLessThanOrEqual(900);
      const exp = u.searchParams.get("exp");
      const sig = u.searchParams.get("sig");
      expect(verifySignedLink(att.objectId, exp, sig)).toBe("valid");
      expect(verifySignedLink(att.objectId, exp, sig, Date.now() + (ATTACHMENT_LINK_TTL_SECONDS + 5) * 1000)).toBe("expired");
      expect(verifySignedLink(att.objectId, Number(exp) + 3600, sig)).toBe("invalid");
      expect(l.download).toBe(false);
    });
  });

  it("el enlace de otra empresa no vale", async () => {
    const { l, att } = await inA(async () => {
      const { s, att } = await withImage();
      return { l: await s.svc.attachmentLink(1, att.messageId, att.objectId), att };
    });
    const u = new URL(l.url);
    expect(runWithTenant("empresa-b", () => verifySignedLink(att.objectId, u.searchParams.get("exp"), u.searchParams.get("sig")))).toBe("invalid");
  });

  it("un archivo de otra conversación o de otro mensaje no se puede abrir con esta conversación", async () => {
    await inA(async () => {
      const s = setup({ meta: fakeMeta({ media: { MEDIAIMG12: { data: JPEG, mime: "image/jpeg" }, MEDIAIMG13: { data: PNG, mime: "image/png" } } }) });
      await receive(s, mediaPayload("image", "MEDIAIMG12", {}, "wamid.X1"));
      // Otro cliente, otra conversación
      const other = mediaPayload("image", "MEDIAIMG13", {}, "wamid.X2");
      (other.entry[0].changes[0].value.messages[0] as any).from = "34699888777";
      (other.entry[0].changes[0].value as any).contacts = [{ wa_id: "34699888777", profile: { name: "Luis QA" } }];
      await receive(s, other);
      const a1 = (await s.svc.conversation(1)).attachments[0];
      const a2 = (await s.svc.conversation(2)).attachments[0];
      expect(a1.messageId).not.toBe(a2.messageId);
      // Su propio archivo, sí; el del otro cliente por esta conversación, no; ni con el mensaje del otro
      await expect(s.svc.attachmentLink(1, a1.messageId, a1.objectId)).resolves.toBeTruthy();
      await expect(s.svc.attachmentLink(1, a1.messageId, a2.objectId)).rejects.toMatchObject({ code: "not_found" });
      await expect(s.svc.attachmentLink(1, a2.messageId, a2.objectId)).rejects.toMatchObject({ code: "not_found" });
      await expect(s.svc.attachmentLink(2, a1.messageId, a1.objectId)).rejects.toMatchObject({ code: "not_found" });
      await expect(s.svc.attachmentLink(999, a1.messageId, a1.objectId)).rejects.toMatchObject({ code: "not_found" });
    });
  });

  it("aislamiento entre empresas: la empresa B no ve ni encuentra los archivos de la A", async () => {
    const { s, att } = await inA(withImage);
    // La misma tienda de objetos (peor caso) consultada desde B: la clave no es de B
    const asB = await runWithTenant("empresa-b", async () => ({
      list: await s.files.svc.listByOwner(WA_MEDIA_OWNER, String(att.messageId)),
      found: await s.files.svc.find(att.objectId),
      views: await s.media.viewsFor([{ id: att.messageId, kind: "image" }]),
    }));
    expect(asB.list).toHaveLength(0);
    expect(asB.found).toBeNull();
    expect(asB.views).toHaveLength(0);
    await runWithTenant("empresa-b", async () => {
      await expect(s.media.link({ id: att.messageId }, att.objectId)).rejects.toMatchObject({ code: "not_found" });
    });
  });

  it("la eliminación del contacto borra también sus archivos", async () => {
    await inA(async () => {
      const { s, att } = await withImage();
      const msgs = await s.store.messages(1, 100);
      expect(await s.media.purge(msgs)).toBe(1);
      expect(await s.files.svc.find(att.objectId)).toBeNull();
      expect((await s.svc.conversation(1)).attachments).toHaveLength(0);
    });
  });
});

describe("envío del equipo", () => {
  const outbound = (graph: ReturnType<typeof fakeMeta>) => graph.calls.filter((c) => c.method === "POST");

  async function openWindow(s: ReturnType<typeof setup>) {
    await s.svc.handleWebhook({ object: "whatsapp_business_account", entry: [{ changes: [{ field: "messages", value: { metadata: { phone_number_id: PHONE }, contacts: [{ wa_id: "34611222333", profile: { name: "Ana QA" } }], messages: [{ id: "wamid.IN0", from: "34611222333", timestamp: String(Math.floor(NOW.getTime() / 1000) - 60), type: "text", text: { body: "hola" } }] } }] }] });
  }

  it("foto con texto: se sube a Meta, se envía el medio y queda guardada en la conversación", async () => {
    await inA(async () => {
      const s = setup();
      await openWindow(s);
      const m = await s.svc.sendAttachment(1, { fileName: "foto.png", data: PNG, caption: "Aquí tienes" }, 7);
      expect(m).toMatchObject({ direction: "out", kind: "image", body: "Aquí tienes", status: "sent", sentBy: 7, origin: "agent" });
      const posts = outbound(s.meta);
      expect(posts[0].url).toMatch(/\/media$/);
      expect(posts[0].body).toBeInstanceOf(FormData);
      expect((posts[0].body as FormData).get("messaging_product")).toBe("whatsapp");
      expect(posts[1].url).toMatch(/\/messages$/);
      expect(JSON.parse(posts[1].body)).toMatchObject({ to: "34611222333", type: "image", image: { id: "MEDIAUP1234", caption: "Aquí tienes" } });
      expect(posts.every((c) => c.auth === `Bearer ${CREDS.accessToken}`)).toBe(true);
      const d = await s.svc.conversation(1);
      expect(d.attachments).toEqual([expect.objectContaining({ kind: "image", contentType: "image/png", messageId: m.id })]);
    });
  });

  it("documento: lleva el nombre del archivo; el audio no lleva texto", async () => {
    await inA(async () => {
      const s = setup();
      await openWindow(s);
      await s.svc.sendAttachment(1, { fileName: "oferta.pdf", data: PDF, caption: "Adjunto" }, 7);
      await s.svc.sendAttachment(1, { fileName: "nota.ogg", data: OGG, caption: "no vale" }, 7);
      const sends = outbound(s.meta).filter((c) => c.url.endsWith("/messages")).map((c) => JSON.parse(c.body));
      expect(sends[0].document).toMatchObject({ filename: "oferta.pdf", caption: "Adjunto" });
      expect(sends[1].audio).toEqual({ id: "MEDIAUP1234" });
    });
  });

  it("fuera de la ventana de 24 h no se sube ni se guarda nada", async () => {
    await inA(async () => {
      const s = setup({ now: new Date(NOW.getTime() + 25 * 3600_000) });
      await openWindow(s);
      await expect(s.svc.sendAttachment(1, { fileName: "foto.png", data: PNG }, 7)).rejects.toMatchObject({ code: "outside_window" });
      expect(outbound(s.meta)).toHaveLength(0);
      expect(await s.files.files.listByOwner(WA_MEDIA_OWNER, "1")).toHaveLength(0);
      expect((await s.store.messages(1, 10)).filter((m) => m.direction === "out")).toHaveLength(0);
    });
  });

  it("tipo no permitido, vacío o demasiado grande: error y nada sale", async () => {
    await inA(async () => {
      const s = setup();
      await openWindow(s);
      await expect(s.svc.sendAttachment(1, { fileName: "virus.exe", data: EXE }, 7)).rejects.toMatchObject({ code: "invalid_input", message: MEDIA_ERROR_TEXT.unsupported_type });
      await expect(s.svc.sendAttachment(1, { fileName: "web.jpg", data: HTML }, 7)).rejects.toMatchObject({ code: "invalid_input" });
      await expect(s.svc.sendAttachment(1, { fileName: "vacio.pdf", data: Buffer.alloc(0) }, 7)).rejects.toMatchObject({ code: "invalid_input", message: MEDIA_ERROR_TEXT.no_file });
      await expect(s.svc.sendAttachment(1, { fileName: "grande.png", data: Buffer.concat([PNG, Buffer.alloc(5 * MB)]) }, 7)).rejects.toMatchObject({ code: "invalid_input", message: MEDIA_ERROR_TEXT.too_large });
      expect(outbound(s.meta)).toHaveLength(0);
      expect((await s.store.messages(1, 10)).filter((m) => m.direction === "out")).toHaveLength(0);
    });
  });

  it("un archivo infectado no se envía", async () => {
    await inA(async () => {
      const s = setup({ scanner: scanner({ verdict: "infected", signature: "Eicar" }) });
      await openWindow(s);
      await expect(s.svc.sendAttachment(1, { fileName: "foto.png", data: PNG }, 7)).rejects.toMatchObject({ message: MEDIA_ERROR_TEXT.infected });
      expect(outbound(s.meta)).toHaveLength(0);
    });
  });

  it("si Meta falla, el mensaje queda «No entregado» y el archivo guardado; no hay reintento automático", async () => {
    await inA(async () => {
      const s = setup({ meta: fakeMeta({ failSend: true }) });
      await openWindow(s);
      await expect(s.svc.sendAttachment(1, { fileName: "foto.png", data: PNG }, 7)).rejects.toBeInstanceOf(WhatsappError);
      const out = (await s.store.messages(1, 10)).filter((m) => m.direction === "out");
      expect(out).toHaveLength(1);
      expect(out[0].status).toBe("failed");
      expect(outbound(s.meta)).toHaveLength(1);
    });
  });

  it("sin la conexión del número o con otro número, no se envía", async () => {
    await inA(async () => {
      const s = setup();
      await openWindow(s);
      const c = s.store.convs[0];
      c.phoneNumberId = "999999999";
      await expect(s.svc.sendAttachment(1, { fileName: "foto.png", data: PNG }, 7)).rejects.toMatchObject({ code: "invalid_input" });
    });
  });
});

describe("la IA no lee los adjuntos", () => {
  it("con un adjunto en la conversación, la IA solo recibe el texto del mensaje: nunca el archivo ni una llamada a Meta por él", async () => {
    await inA(async () => {
      const s = setup({ meta: fakeMeta({ media: { MEDIAIMG14: { data: JPEG, mime: "image/jpeg" } } }) });
      s.store.s = { ...s.store.s, aiMode: "suggest" };
      await receive(s, mediaPayload("image", "MEDIAIMG14", { caption: "mira esto" }));
      const callsBefore = s.meta.calls.length;
      const r = await s.svc.suggest(1, 7);
      expect(r.reply).toBe("ok");
      const sent = JSON.stringify(s.llmCalls);
      expect(sent).toContain("mira esto");
      expect(sent).not.toContain(JPEG.toString("base64").slice(0, 20));
      expect(sent).not.toMatch(/image_url|input_audio|file_data|data:image|MEDIAIMG14|objectId/);
      // Sugerir no toca Meta ni el almacenamiento
      expect(s.meta.calls.length).toBe(callsBefore);
    });
  });

  it("la respuesta automática tampoco: mismo texto, sin archivo", async () => {
    await inA(async () => {
      const s = setup({ meta: fakeMeta({ media: { MEDIAIMG15: { data: JPEG, mime: "image/jpeg" } } }) });
      s.store.s = { ...s.store.s, aiMode: "auto", autoHours: [{ day: 2, from: "00:00", to: "23:59" }] as any, autoDailyLimit: 50 };
      const r = await receive(s, mediaPayload("image", "MEDIAIMG15"));
      await s.svc.handleInbound(r.inbound);
      expect(JSON.stringify(s.llmCalls)).not.toMatch(/image_url|input_audio|file_data|data:image|MEDIAIMG15/);
    });
  });

  it("el módulo de adjuntos no importa nada de la IA", () => {
    const src = fs.readFileSync(path.join(__dirname, "whatsappCloud", "media.ts"), "utf8") + fs.readFileSync(path.join(__dirname, "../shared/whatsappMedia.ts"), "utf8");
    expect(src).not.toMatch(/from "\.\.\/(ai|_core\/llm)|invokeLLM|resolveAiProvider/);
  });
});

describe("ruta del webhook", () => {
  it("firma válida con adjunto: responde a Meta y la descarga se hace después, en diferido", async () => {
    await inA(async () => {
      const { whatsappEventsHandler } = await import("./whatsappCloud/httpRoute");
      const s = setup({ meta: fakeMeta({ media: { MEDIAIMG20: { data: JPEG, mime: "image/jpeg" } } }) });
      const raw = Buffer.from(JSON.stringify(mediaPayload("image", "MEDIAIMG20")));
      const later: Array<() => Promise<unknown>> = [];
      const res: any = { statusCode: 0, body: undefined };
      res.status = (c: number) => ((res.statusCode = c), res);
      res.json = (b: unknown) => ((res.body = b), res);
      const sig = `sha256=${crypto.createHmac("sha256", CREDS.appSecret).update(raw).digest("hex")}`;
      await whatsappEventsHandler({ credentials: async () => CREDS, licensed: async () => true, service: () => s.svc, defer: (fn) => void later.push(fn) })({ body: raw, headers: { "x-hub-signature-256": sig } } as any, res);
      expect(res.statusCode).toBe(200);
      // Nada descargado todavía: primero se responde a Meta
      expect((await s.svc.conversation(1)).attachments).toHaveLength(0);
      expect(later.length).toBeGreaterThanOrEqual(1);
      for (const fn of later) await fn();
      expect((await s.svc.conversation(1)).attachments).toHaveLength(1);
    });
  });
});

describe("textos del panel ES y DE", () => {
  it("los dos idiomas tienen las mismas claves y cubren todos los códigos de error y de aviso", async () => {
    const es = (await import("../shared/i18n/locales/es/whatsappMedia")).default as Record<string, any>;
    const de = (await import("../shared/i18n/locales/de/whatsappMedia")).default as Record<string, any>;
    const flat = (o: any, p = ""): string[] => Object.entries(o).flatMap(([k, v]) => (typeof v === "object" ? flat(v, `${p}${k}.`) : [`${p}${k}`]));
    expect(flat(de).sort()).toEqual(flat(es).sort());
    for (const c of Object.keys(MEDIA_ERROR_TEXT)) expect(es.error[c] && de.error[c]).toBeTruthy();
    for (const n of ["media_too_large", "media_unsupported_type", "media_kind_mismatch", "media_infected", "media_integrity", "media_not_configured", "media_download_failed", "media_scan_unavailable", "media_storage_unavailable"]) expect(es.note[n] && de.note[n]).toBeTruthy();
    expect(JSON.stringify(de)).toMatch(/Datei/);
  });
});
