/**
 * 048: selector de Pestañas en móvil como tira horizontal deslizable (`data.mobileSelector = "scroll"`). Solo CSS y solo en el
 * tamaño móvil del sitio; vale para el selector arriba, debajo o lateral y para cualquier estilo.
 */
import { DEVICE_MEDIA } from "./responsive";

export function tabStripCss(uid: string): string {
  const root = `[data-tabs="${uid.replace(/["\\\]<>]/g, "")}"]`;
  const list = `${root}>div>[role="tablist"]`;
  const tab = `${list}>[role="tab"]`;
  return `@media ${DEVICE_MEDIA.mobile}{`
    // En la disposición lateral la rejilla no debe ensancharse hasta lo que mide la tira
    + `${root}>div:has(>[role="tablist"]){grid-template-columns:minmax(0,1fr)!important}`
    + `${list}{flex-direction:row!important;flex-wrap:nowrap!important;justify-content:flex-start!important;overflow-x:auto;overflow-y:hidden;min-width:0;max-width:100%;overscroll-behavior-x:contain;scroll-snap-type:x proximity}`
    + `${tab}{flex:0 0 auto!important;width:auto!important;white-space:nowrap;scroll-snap-align:start}`
    // Centrado o al final solo mientras cabe: con márgenes automáticos nunca queda nada fuera del alcance
    + `${list}.justify-center>:first-child,${list}.justify-end>:first-child{margin-left:auto}`
    + `${list}.justify-center>:last-child{margin-right:auto}`
    // El anillo de foco por dentro: la tira recorta lo que sobresale
    + `${tab}:focus-visible{outline:2px solid var(--ring);outline-offset:-2px}`
    + "}";
}
