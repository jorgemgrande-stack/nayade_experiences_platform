/**
 * Pestaña «Conocimiento» de WhatsApp AI sobre el servicio común de Elephant Knowledge.
 * Así la empresa gestiona su conocimiento sin contratar Reception AI. Las filas de Reception («r:<n>») siguen
 * editándose desde su propio panel; aquí solo se listan y gestionan las entradas del conocimiento común.
 * Una alta hecha a mano aquí es una acción humana explícita: nace publicada, comercial y solo para WhatsApp.
 */
import { usageOf } from "../../shared/knowledge";
import { knowledgeService } from "./runtime";
import { KnowledgeError } from "./service";

export interface WhatsappKnowledgeRow { id: number; kind: "faq" | "service" | "info"; question: string; answer: string; archived: boolean }
const KINDS = ["faq", "service", "info"] as const;
const mapKind = (k: string): WhatsappKnowledgeRow["kind"] => ((KINDS as readonly string[]).includes(k) ? (k as WhatsappKnowledgeRow["kind"]) : "info");

export async function listForWhatsapp(): Promise<WhatsappKnowledgeRow[]> {
  const entries = await knowledgeService().list();
  return entries
    // El entrenamiento y lo confidencial se gestionan solo en «Conocimiento de mi empresa»
    .filter((e) => /^k:\d+$/.test(e.id) && e.source !== "reception_legacy" && usageOf(e) === "information")
    .map((e) => ({ id: Number(e.id.slice(2)), kind: mapKind(e.kind), question: e.question ?? e.title, answer: e.answer ?? e.content ?? "", archived: e.status === "archived" }));
}

export async function addForWhatsapp(input: { kind: "faq" | "service" | "info"; question: string; answer: string }, actor: number | null) {
  const { id } = await knowledgeService().create({ kind: input.kind, title: input.question.slice(0, 200), question: input.question, answer: input.answer, level: "commercial", channels: ["whatsapp"] }, actor);
  await knowledgeService().setStatus(id, "published", actor);
  return { id };
}

/** La pestaña de WhatsApp no toca entrenamiento ni confidencial, aunque le llegue su identificador. */
async function assertInformation(id: number) {
  const e = (await knowledgeService().list()).find((x) => x.id === `k:${id}`);
  if (e && usageOf(e) !== "information") throw new KnowledgeError("invalid_input", "Esta entrada se gestiona en «Conocimiento de mi empresa».");
}

export async function updateForWhatsapp(id: number, input: { kind: "faq" | "service" | "info"; question: string; answer: string }, actor: number | null) {
  await assertInformation(id);
  await knowledgeService().update(id, { kind: input.kind, title: input.question.slice(0, 200), question: input.question, answer: input.answer, level: "commercial", channels: ["whatsapp"] }, actor);
}

export async function archiveForWhatsapp(id: number, archived: boolean, actor: number | null) {
  await assertInformation(id);
  await knowledgeService().setStatus(id, archived ? "archived" : "published", actor);
}
