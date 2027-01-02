/**
 * Pegado en un texto con formato: conserva el formato seguro (shared/studio/pasteHtml.ts). Ctrl+Mayús+V (⌘+Mayús+V) pega
 * sin formato, como siempre.
 */
import { pasteRichHtml } from "@shared/studio/pasteHtml";

let plainNext = 0;

export function markPlainPaste(e: { key: string; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }) {
  if (e.shiftKey && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "v") plainNext = Date.now();
}

export function pasteKeepingFormat(e: { preventDefault: () => void; clipboardData: { getData: (type: string) => string } }, doc: Document) {
  e.preventDefault();
  const plain = Date.now() - plainNext < 1000;
  plainNext = 0;
  const html = plain ? "" : pasteRichHtml(e.clipboardData.getData("text/html"));
  if (html) doc.execCommand("insertHTML", false, html);
  else doc.execCommand("insertText", false, e.clipboardData.getData("text/plain"));
}
