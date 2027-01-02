/** El historial de la página, para los editores de texto del panel de Elephant Studio (ver undoKeys.ts). */
import { createContext } from "react";

export const StudioUndoContext = createContext<((redo: boolean) => void) | undefined>(undefined);
