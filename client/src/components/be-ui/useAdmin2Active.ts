import { useEffect, useState } from "react";
import { ADMIN2_ATTRIBUTE } from "@shared/admin2";

/**
 * ¿Está activa la interfaz Admin 2.0 en este momento? Lee el atributo que `useAdmin2` (AdminLayout) pone en <html>
 * y lo sigue si cambia. Las pantallas lo usan para elegir marcado de presentación sin repetir la consulta de ajustes.
 */
export function useAdmin2Active(): boolean {
  const [active, setActive] = useState(() => typeof document !== "undefined" && document.documentElement.hasAttribute(ADMIN2_ATTRIBUTE));
  useEffect(() => {
    const root = document.documentElement;
    const sync = () => setActive(root.hasAttribute(ADMIN2_ATTRIBUTE));
    sync();
    const mo = new MutationObserver(sync);
    mo.observe(root, { attributes: true, attributeFilter: [ADMIN2_ATTRIBUTE] });
    return () => mo.disconnect();
  }, []);
  return active;
}
