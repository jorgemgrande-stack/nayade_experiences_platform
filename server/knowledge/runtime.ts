/** Ensamblado de Elephant Knowledge en el proceso: almacén en la BD de la empresa en curso. Sin licencia propia. */
import { liveTariffs } from "./commercial";
import { semanticSearch } from "./semantic/runtime";
import { KnowledgeService } from "./service";
import { TenantDbKnowledgeStore } from "./store";

let svc: KnowledgeService | null = null;
export function knowledgeService(): KnowledgeService {
  return (svc ??= new KnowledgeService(new TenantDbKnowledgeStore(), Date.now, liveTariffs, semanticSearch));
}
