/**
 * Deshacer / rehacer dentro de los textos en línea del lienzo de Studio (EditableText, EditableRich, EditableRichTitle).
 *
 * Problema que resuelve: al agotarse la pila NATIVA del contenteditable, un Ctrl+Z sin defaultPrevented hace que Chrome
 * inserte una «z» literal. Además, el historial global de Studio nunca recibía Ctrl+Z desde dentro de un texto.
 * Regla: SIEMPRE se cancela la tecla; si el navegador aún puede deshacer/rehacer lo tecleado, se usa su pila; si no,
 * se delega en el historial global de Studio.
 */

export type UndoKeyAction = "native-undo" | "native-redo" | "global-undo" | "global-redo";

export interface UndoKeyEvent {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  altKey?: boolean;
}

/** Decide qué hacer con una tecla: null si no es de deshacer/rehacer (no se toca). */
export function undoKeyAction(e: UndoKeyEvent, can: { undo: boolean; redo: boolean }): UndoKeyAction | null {
  if (!(e.ctrlKey || e.metaKey) || e.altKey) return null;
  const k = e.key.toLowerCase();
  let redo: boolean;
  if (k === "z") redo = e.shiftKey;
  else if (k === "y" && !e.shiftKey) redo = true;
  else return null;
  if (redo) return can.redo ? "native-redo" : "global-redo";
  return can.undo ? "native-undo" : "global-undo";
}

/**
 * Para el onKeyDown de un texto editable. Devuelve true si la tecla era de deshacer/rehacer (ya cancelada y atendida).
 * `onGlobal(redo)` envía la tecla al historial de Studio; antes se hace blur() para confirmar lo pendiente del campo.
 */
export function handleUndoKey(e: React.KeyboardEvent<HTMLElement>, onGlobal?: (redo: boolean) => void): boolean {
  const el = e.currentTarget;
  const doc = el.ownerDocument;
  const can = (cmd: string) => {
    try {
      return doc.queryCommandEnabled(cmd);
    } catch {
      return false;
    }
  };
  const action = undoKeyAction(e, { undo: can("undo"), redo: can("redo") });
  if (!action) return false;
  e.preventDefault();
  if (action === "native-undo") doc.execCommand("undo");
  else if (action === "native-redo") doc.execCommand("redo");
  else if (onGlobal) {
    el.blur();
    onGlobal(action === "global-redo");
  }
  return true;
}
