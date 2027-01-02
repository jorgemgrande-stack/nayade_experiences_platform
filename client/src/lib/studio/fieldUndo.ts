/**
 * Deshacer / rehacer en los campos de texto del panel de Elephant Studio, de una o varias líneas (punto 149). Mientras queda
 * algo tecleado en ese campo desde que se entró en él, manda el historial del navegador; agotado, el de la página. La tecla se
 * cancela SIEMPRE: con la pila nativa vacía Chrome escribiría una «z». Los diálogos y ventanas flotantes conservan el suyo.
 *
 * No se usa `queryCommandEnabled`: la pila del navegador es del documento entero y desharía lo escrito en otro campo. Se lleva
 * la cuenta por campo: si se ha tecleado desde que se entró y si el valor sigue siendo distinto del de entonces.
 */
import { undoKeyAction, type UndoKeyEvent } from "./undoKeys";

const TEXT_TYPES = new Set(["text", "url", "email", "tel", "number"]);

let rewinding = false;
/** ¿El cambio que llega ahora es el navegador deshaciendo lo tecleado? El historial de la página no lo apunta como paso nuevo. */
export const isRewinding = (): boolean => rewinding;

export interface UndoField {
  tagName: string;
  type: string;
  value: string;
  readOnly: boolean;
  disabled: boolean;
  blur: () => void;
  closest: (selector: string) => unknown;
  ownerDocument: { execCommand: (command: string) => boolean };
}

export interface FieldKeyEvent extends UndoKeyEvent {
  target: unknown;
  defaultPrevented: boolean;
  preventDefault: () => void;
}

function asField(target: unknown): UndoField | null {
  const el = target as UndoField | null;
  if (!el || !(el.tagName === "TEXTAREA" || (el.tagName === "INPUT" && TEXT_TYPES.has(el.type))) || el.readOnly || el.disabled) return null;
  // Manda el antepasado más cercano: un diálogo dentro del editor no pasa al historial de la página
  const zone = el.closest("[data-studio-inspector],[data-studio-fields],[role=dialog],[role=alertdialog]") as { getAttribute?: (name: string) => string | null } | null;
  return zone && !zone.getAttribute?.("role")?.endsWith("dialog") ? el : null;
}

interface Typed {
  /** Valor al entrar (sin definir si no se vio entrar) */
  base?: string;
  typed: boolean;
  undone: boolean;
}

export function createFieldUndo(onPage: (redo: boolean) => void) {
  const fields = new WeakMap<object, Typed>();
  const run = (el: UndoField, command: "undo" | "redo"): boolean => {
    const before = el.value;
    rewinding = command === "undo";
    try {
      el.ownerDocument.execCommand(command);
    } finally {
      rewinding = false;
    }
    return el.value !== before;
  };
  return {
    focus(target: unknown): void {
      const el = asField(target);
      if (el) fields.set(el, { base: el.value, typed: false, undone: false });
    },
    input(target: unknown, inputType?: string): void {
      const el = asField(target);
      if (!el || inputType?.startsWith("history")) return;
      fields.set(el, { base: fields.get(el)?.base, typed: true, undone: false });
    },
    /** true si la tecla era de deshacer o rehacer en un campo del panel (ya atendida). */
    keydown(e: FieldKeyEvent): boolean {
      const el = asField(e.target);
      if (!el || e.defaultPrevented) return false;
      const action = undoKeyAction(e, { undo: true, redo: true });
      if (!action) return false;
      e.preventDefault();
      const redo = action === "native-redo";
      const state = fields.get(el);
      if (state && (redo ? state.undone : state.typed && el.value !== state.base) && run(el, redo ? "redo" : "undo")) {
        if (!redo) state.undone = true;
        return true;
      }
      // Agotado lo tecleado: se confirma lo pendiente del campo y sigue el historial de la página
      fields.delete(el);
      el.blur();
      onPage(redo);
      return true;
    },
  };
}
