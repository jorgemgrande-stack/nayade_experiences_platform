/**
 * Devuelve el foco al control que abrió un diálogo o panel cuando se cierra (ST-08). Radix lo hace solo si el diálogo se
 * abre con su propio «Trigger»; los que se abren desde un estado (la mayoría de los de Studio, el visor de imágenes…)
 * dejaban el foco en <body>, y quien usa teclado o lector de pantalla perdía su sitio.
 */
import { useRef } from "react";

type Handlers = { onOpenAutoFocus?: (e: Event) => void; onCloseAutoFocus?: (e: Event) => void };

export function useReturnFocus({ onOpenAutoFocus, onCloseAutoFocus }: Handlers) {
  const opener = useRef<HTMLElement | null>(null);
  return {
    onOpenAutoFocus: (e: Event) => {
      const a = document.activeElement;
      opener.current = a instanceof HTMLElement && a !== document.body ? a : null;
      onOpenAutoFocus?.(e);
    },
    onCloseAutoFocus: (e: Event) => {
      onCloseAutoFocus?.(e);
      if (e.defaultPrevented) return;
      const el = opener.current;
      opener.current = null;
      if (el && el.isConnected) {
        e.preventDefault();
        el.focus();
      }
    },
  };
}
