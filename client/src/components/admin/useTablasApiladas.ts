import { useEffect } from "react";

/**
 * Tablas propias del panel que no caben en su hueco (estilos en `index.css`, bloques «Tablas apiladas» y «Tablas
 * ajustadas»). En móvil se muestran como fichas «columna: valor»; en pantallas mayores se aprietan en dos pasos
 * (menos relleno y cabeceras partidas; después, celdas partidas). Cubre las que no usan `PanelDataList` ni
 * `EconomyTable` y las anchas que sí, también dentro de diálogos.
 * Las rejillas donde la columna es el dato (calendarios, planning) se excluyen con `data-matriz`.
 */
export function useTablasApiladas() {
  useEffect(() => {
    const estrecha = window.matchMedia("(max-width: 639px)");
    let pendiente = 0;

    const etiquetar = (tabla: HTMLTableElement) => {
      const filaCabecera = tabla.tHead?.rows[tabla.tHead.rows.length - 1];
      if (!filaCabecera) return;
      const titulos: string[] = [];
      for (const th of Array.from(filaCabecera.cells)) {
        for (let i = 0; i < th.colSpan; i++) titulos.push((th.textContent ?? "").trim());
      }
      for (const fila of Array.from(tabla.querySelectorAll<HTMLTableRowElement>("tbody > tr, tfoot > tr"))) {
        let columna = 0;
        for (const celda of Array.from(fila.cells)) {
          const titulo = celda.colSpan > 1 ? "" : titulos[columna] ?? "";
          if (celda.getAttribute("data-label") !== titulo) celda.setAttribute("data-label", titulo);
          columna += celda.colSpan;
        }
      }
    };

    const noCabe = (tabla: HTMLTableElement) => {
      const hueco = tabla.parentElement;
      return !!tabla.offsetWidth && !!hueco && tabla.scrollWidth > hueco.clientWidth + 1;
    };

    const tablas = () =>
      Array.from(document.querySelectorAll<HTMLTableElement>("main table:not([data-matriz]), [role=dialog] table:not([data-matriz])"));

    const revisar = () => {
      pendiente = 0;
      for (const tabla of tablas()) {
        if (estrecha.matches) {
          if (!tabla.hasAttribute("data-apilada")) {
            if (!tabla.tHead || !noCabe(tabla)) continue;
            tabla.setAttribute("data-apilada", "");
          }
          etiquetar(tabla);
        } else {
          for (let paso = Number(tabla.dataset.ajuste ?? 0); paso < 2 && noCabe(tabla); paso++) {
            tabla.dataset.ajuste = String(paso + 1);
          }
        }
      }
    };
    const programar = () => {
      if (!pendiente) pendiente = window.requestAnimationFrame(revisar);
    };
    // Al cambiar el ancho se mide de nuevo desde la tabla sin ajustar
    const redimensionar = () => {
      for (const tabla of tablas()) delete tabla.dataset.ajuste;
      programar();
    };

    const observador = new MutationObserver(programar);
    observador.observe(document.body, { childList: true, subtree: true, characterData: true });
    window.addEventListener("resize", redimensionar);
    estrecha.addEventListener("change", programar);
    programar();
    return () => {
      observador.disconnect();
      window.removeEventListener("resize", redimensionar);
      estrecha.removeEventListener("change", programar);
      if (pendiente) window.cancelAnimationFrame(pendiente);
    };
  }, []);
}
