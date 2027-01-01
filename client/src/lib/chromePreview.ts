/**
 * Cabecera y pie que se están preparando en borrador: solo la vista previa y el lienzo de Studio dan valor a este
 * contexto (con datos de un procedimiento de administración). En la web pública no hay proveedor y nada cambia.
 */
import { createContext, useContext } from "react";
import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "../../../server/routers";

type Preview = inferRouterOutputs<AppRouter>["studioChromeDraft"]["preview"];
export type ChromePreview = Extract<Preview, { active: true }>;

export const ChromePreviewContext = createContext<ChromePreview | null>(null);
export const useChromePreview = () => useContext(ChromePreviewContext);
