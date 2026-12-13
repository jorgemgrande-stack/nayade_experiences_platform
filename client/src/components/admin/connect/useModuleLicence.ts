import { usePanelSubscription } from "@/hooks/usePanelSubscription";
import type { ModuleLicence } from "@shared/connectModuleState";

/**
 * Licencia del módulo en curso, para presentar su pantalla. «loading» mientras no se sabe: la pantalla no lanza todavía
 * consultas que con la licencia pendiente el servidor rechazaría. Sin licencias por capacidad, o si no se puede
 * consultar (lo gestiona el guardián de rutas), «active».
 */
export function useModuleLicence(capability: string): ModuleLicence | "loading" {
  const sub = usePanelSubscription();
  if (sub.mode === "loading") return "loading";
  if (sub.mode !== "tasks") return "active";
  if (sub.setupPending(capability)) return "pending_setup";
  return sub.capabilityState(capability) === "read_only" ? "read_only" : "active";
}
