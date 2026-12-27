import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { catalogFromModules, flatCatalog, type Messages } from "../shared/i18n/core";
import {
  AI_LOG_OUTCOMES,
  AI_LOG_OUTCOME_LABELS,
  HANDOFF_REASON_LABELS,
  MESSAGE_ORIGIN_LABELS,
  MESSAGE_STATUS_LABELS,
  MESSAGE_STATUSES,
  WHATSAPP_AI_MODES,
  WHATSAPP_AI_MODE_LABELS,
} from "../shared/whatsappCloud";
import { KNOWLEDGE_KINDS, KNOWLEDGE_KIND_LABELS, WEEKDAY_LABELS } from "../shared/receptionAi";

/** Panel de WhatsApp: textos en es/de sin cambiar el español vigente, y aviso honesto de adjuntos. */
const modules = import.meta.glob("../shared/i18n/locales/*/*.ts", { eager: true }) as Record<string, { default: Messages }>;
const flat = flatCatalog(catalogFromModules(modules));
const SOURCE = readFileSync(join(__dirname, "..", "client", "src", "pages", "admin", "commercial", "WhatsAppCloud.tsx"), "utf8");

describe("WhatsApp: diccionario del panel", () => {
  it("el español reproduce exactamente las etiquetas compartidas que antes se pintaban", () => {
    for (const o of AI_LOG_OUTCOMES) expect(flat.es[`whatsappCloud.outcome.${o}`]).toBe(AI_LOG_OUTCOME_LABELS[o]);
    for (const [k, v] of Object.entries(HANDOFF_REASON_LABELS)) expect(flat.es[`whatsappCloud.handoffReason.${k}`]).toBe(v);
    for (const [k, v] of Object.entries(MESSAGE_ORIGIN_LABELS)) expect(flat.es[`whatsappCloud.origin.${k}`]).toBe(v);
    for (const s of MESSAGE_STATUSES) expect(flat.es[`whatsappCloud.msgStatus.${s}`]).toBe(MESSAGE_STATUS_LABELS[s]);
    for (const m of WHATSAPP_AI_MODES) expect(flat.es[`whatsappCloud.aiMode.${m}`]).toBe(WHATSAPP_AI_MODE_LABELS[m]);
    for (const k of KNOWLEDGE_KINDS) expect(flat.es[`whatsappCloud.knowledgeKind.${k}`]).toBe(KNOWLEDGE_KIND_LABELS[k]);
    WEEKDAY_LABELS.forEach((label, i) => expect(flat.es[`whatsappCloud.weekday.${i}`]).toBe(label));
  });

  it("todas las claves del espacio tienen traducción alemana distinta del español (salvo nombres propios)", () => {
    const same = Object.keys(flat.es)
      .filter((k) => k.startsWith("whatsappCloud."))
      .filter((k) => flat.de[k] === flat.es[k] && !["whatsappCloud.requirements.entity.other"].includes(k));
    expect(same).toEqual([]);
  });

  it("el componente solo usa claves que existen, también las construidas con prefijo", () => {
    const literal = [...SOURCE.matchAll(/\bt\(\s*["'](whatsappCloud\.[\w.]+)["']/g)].map((m) => m[1]);
    expect(literal.length).toBeGreaterThan(80);
    expect(literal.filter((k) => !(k in flat.es) || !(k in flat.de))).toEqual([]);
    for (const prefix of [...SOURCE.matchAll(/`(whatsappCloud\.[\w.]+)\.\$\{/g)].map((m) => m[1])) {
      expect(Object.keys(flat.es).some((k) => k.startsWith(prefix + ".")), prefix).toBe(true);
    }
  });

  it("no quedan textos en español sueltos en el componente", () => {
    const code = SOURCE.split("\n").filter((l) => !/^\s*(\/\/|\*|\/\*|\{\/\*)/.test(l)).join("\n");
    expect(code).not.toMatch(/>\s*(Guardar|Enviar|Bandeja|Conocimiento|Archivar|Añadir|Quitar)\s*</);
    expect(code).not.toMatch(/(?:label|title|description|placeholder|aria-label)="[^"{]*[áéíóúñ¿][^"]*"/);
  });
});

describe("WhatsApp: adjuntos recibidos", () => {
  it("avisa de que la descarga no está disponible y solo para adjuntos entrantes", () => {
    expect(flat.es["whatsappCloud.conversation.attachmentNotice"]).toBe("Adjunto recibido: la descarga de archivos aún no está disponible en este panel.");
    expect(flat.de["whatsappCloud.conversation.attachmentNotice"]).toMatch(/Anhang/);
    expect(SOURCE).toMatch(/m\.direction === "in" && ATTACHMENT_KINDS\.has\(m\.kind\)/);
    expect(SOURCE).toMatch(/new Set\(\["image", "video", "document", "audio", "sticker"\]\)/);
  });

  it("no ofrece adjuntar archivos al enviar", () => {
    expect(SOURCE).not.toMatch(/type="file"/);
    expect(SOURCE).not.toMatch(/Paperclip[^\n]*<Button|<Button[^\n]*Paperclip/);
    expect(SOURCE).not.toMatch(/\bupload\b|\battach\(/i);
  });
});
