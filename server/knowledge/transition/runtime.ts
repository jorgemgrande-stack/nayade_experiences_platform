/** Lectura REAL (solo lectura) de lo que Reception guarda en la empresa en curso, para la vista previa de la transición. No escribe nada. */
import { ReceptionNotInstalled, TenantDbReceptionStore } from "../../receptionAi/store";
import { knowledgeService } from "../runtime";
import { planReceptionTransition, type TransitionPlan } from "./reception";

export async function receptionTransitionPreview(): Promise<{ installed: boolean; plan: TransitionPlan | null }> {
  try {
    const store = new TenantDbReceptionStore();
    const [items, settings, existing] = await Promise.all([store.knowledge(true), store.settings(), knowledgeService().list()]);
    return { installed: true, plan: planReceptionTransition({ items, settings, existing: existing.filter((e) => e.source !== "reception_legacy") }) };
  } catch (e) {
    if (e instanceof ReceptionNotInstalled) return { installed: false, plan: null };
    throw e;
  }
}
