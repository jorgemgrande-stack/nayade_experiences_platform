/**
 * Migas de la página que se está pintando. Las rellenan la web pública (TenantPage, dentro de `getTenantPage`), el lienzo y
 * la vista previa; los bloques solo las leen.
 */
import { createContext, useContext } from "react";
import type { Crumb } from "@shared/studio/pageSeo";

export interface PageCrumbs {
  crumbs: Crumb[] | null;
  ariaLabel: string;
  /** La portada no lleva migas (aviso en el editor) */
  home?: boolean;
}

const Ctx = createContext<PageCrumbs | null>(null);
export const PageCrumbsProvider = Ctx.Provider;
export const usePageCrumbs = (): PageCrumbs | null => useContext(Ctx);
