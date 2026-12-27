import { useEffect, useState } from "react";

/**
 * Pista de «este bloque dinámico estaba vacío la última vez» (solo un 1/0 por bloque, en este navegador, sin datos personales).
 * Sirve para no reservar un esqueleto que luego se colapsaría (salto de diseño) cuando el bloque ya se sabe vacío y sin mensaje.
 * Si deja de estar vacío se corrige sola en la misma visita. Sin pista, el comportamiento es el de siempre (esqueleto acotado).
 */
const PREFIX = "be.emptyHint.";

function read(key: string): boolean {
  try { return window.localStorage.getItem(PREFIX + key) === "1"; } catch { return false; }
}
function write(key: string, empty: boolean) {
  try { if (empty) window.localStorage.setItem(PREFIX + key, "1"); else window.localStorage.removeItem(PREFIX + key); } catch { /* sin almacenamiento: sin pista */ }
}

/** `settled`: la consulta ya terminó con éxito; `empty`: terminó sin elementos. Devuelve si la pista previa decía «vacío». */
export function useCatalogEmptyHint(key: string, settled: boolean, empty: boolean): boolean {
  const [hint] = useState(() => (typeof window === "undefined" ? false : read(key)));
  useEffect(() => { if (settled) write(key, empty); }, [key, settled, empty]);
  return hint;
}
