/**
 * Elemento (diapositiva, imagen, tarjeta…) en el que se está trabajando dentro de un bloque: el inspector y el lienzo
 * comparten esta posición, para que lo que se edita sea lo que se ve.
 */
import { createContext } from "react";

export type ItemFocus = { blockId: string; index: number };

export const ItemFocusContext = createContext<{ focus: ItemFocus | null; setFocus: (f: ItemFocus) => void }>({ focus: null, setFocus: () => {} });
