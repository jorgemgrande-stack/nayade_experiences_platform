/**
 * Elephant Studio · «Probar formulario» (ST-18). Ejecuta el recorrido REAL de un envío (misma validación, mismos textos,
 * mismo mensaje de confirmación) contra el formulario BORRADOR, pero con dependencias de simulación:
 *   - no crea ni anota oportunidades, no registra envíos, no guarda ni borra archivos;
 *   - no avisa al propietario ni a nadie (solo informa de si lo haría, sin direcciones);
 *   - no consume el límite por visitante ni llama a Turnstile (se comprobará en la web real).
 * Devuelve lo que ocurriría y una validación de lo que el CRM recibiría. Nada de esto toca datos del negocio.
 */
import type { BlockDataMap } from "../../shared/pageBlocks";
import { processStudioSubmission, StudioSubmitError, type OwnerNotice, type SubmitDeps } from "./studioFormsSubmit";

export interface SimulationInput {
  slug: string;
  blockId: string;
  values: Record<string, string | string[] | boolean>;
  consent?: boolean;
}

export type SimulationResult =
  | { ok: false; errors: Record<string, string> }
  | {
      ok: true;
      simulated: true;
      confirmationMessage: string;
      redirectUrl: string;
      /** Lo que recibiría el CRM (la persona de prueba es quien escribe: no se expone nada de la empresa) */
      lead: { name: string; email: string; phone?: string; message: string };
      crm: { valid: boolean; issues: string[] };
      ownerWouldBeNotified: boolean;
      attachments: number;
      notes: string[];
    };

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** Lo que el CRM exige a una oportunidad nueva (mismas reglas que el formulario de contacto de la web). */
export function crmIssues(lead: { name: string; email: string; message: string }): string[] {
  const issues: string[] = [];
  if (lead.name.trim().length < 2) issues.push("El CRM necesita un nombre de al menos 2 caracteres: asigna a un campo el uso «Nombre».");
  if (!EMAIL.test(lead.email)) issues.push("El CRM necesita un correo válido: asigna a un campo el uso «Correo».");
  if (!lead.message.trim()) issues.push("La oportunidad llegaría sin mensaje.");
  return issues;
}

export async function simulateStudioSubmission(
  input: SimulationInput,
  form: BlockDataMap["form"],
  hiddenEverywhere: boolean,
): Promise<SimulationResult> {
  let captured: { lead: { name: string; email: string; phone?: string; message: string }; files: number } | null = null;
  const deps: SubmitDeps = {
    tenantId: "simulacion",
    now: () => Date.now(),
    allow: () => true,
    getForm: async (slug) => ({ slug, data: { ...form, captcha: "off" }, localized: null }),
    captchaConfig: async () => null,
    verifyCaptcha: async () => true,
    findRecent: async () => null,
    createLead: async (lead) => {
      captured = { lead: { name: lead.name, email: lead.email, phone: lead.phone, message: lead.message }, files: captured?.files ?? 0 };
      return 0;
    },
    addLeadNote: async () => {},
    recordSubmission: async () => {},
    notifyOwner: async (_n: OwnerNotice) => {},
    saveFiles: async (files) => { captured = { lead: captured?.lead ?? { name: "", email: "", message: "" }, files: files.length }; return []; },
    attachFiles: async () => {},
    discardFiles: async () => {},
    lock: (_k, fn) => fn(),
    ipSecret: "simulacion",
  };
  let r;
  try {
    // elapsedMs alto: la prueba la hace una persona, no es un envío automático
    r = await processStudioSubmission({ slug: input.slug, blockId: input.blockId, values: input.values, consent: input.consent, elapsedMs: 60_000, website: "" }, "simulacion", deps);
  } catch (e) {
    if (e instanceof StudioSubmitError) return { ok: false, errors: { form: e.message } };
    throw e;
  }
  if (!r.ok) return { ok: false, errors: r.errors };
  const c = captured as { lead: { name: string; email: string; phone?: string; message: string }; files: number } | null;
  const lead = c?.lead ?? { name: "", email: "", message: "" };
  const issues = crmIssues(lead);
  const notes = ["Prueba sin efectos: no se ha creado ninguna oportunidad, no se ha enviado ningún aviso y no se ha guardado ningún archivo."];
  if (form.captcha === "on") notes.push("Este formulario usa verificación antirrobots: solo se comprueba en la web real.");
  if (hiddenEverywhere) notes.push("El formulario está oculto en todos los dispositivos: no admitirá envíos en la web hasta que lo muestres.");
  if (form.notifyOwner !== "on") notes.push("El aviso al propietario está desactivado.");
  return {
    ok: true,
    simulated: true,
    confirmationMessage: r.message,
    redirectUrl: r.redirectUrl,
    lead: { ...lead, message: lead.message.slice(0, 1200) },
    crm: { valid: issues.length === 0, issues },
    ownerWouldBeNotified: form.notifyOwner === "on",
    attachments: c?.files ?? 0,
    notes,
  };
}
