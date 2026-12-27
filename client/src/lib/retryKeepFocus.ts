/**
 * «Reintentar» de un bloque dinámico: el botón desaparece cuando la carga sale bien (el bloque pasa a mostrar elementos, el
 * mensaje de vacío o a no mostrarse). Para que el foco de teclado no caiga en <body>, al acabar bien se lleva a la sección
 * del bloque o, si el bloque ya no existe, al contenido principal. Si vuelve a fallar, el botón sigue ahí y conserva el foco.
 */
export function retryKeepFocus(trigger: HTMLElement | null, refetch: () => Promise<{ isError: boolean }>): void {
  const host = trigger?.closest<HTMLElement>("section") ?? null;
  void refetch().then((r) => {
    if (r.isError) return;
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const target = host && host.isConnected ? host : document.querySelector<HTMLElement>("main");
      if (!target) return;
      if (!target.hasAttribute("tabindex")) target.setAttribute("tabindex", "-1");
      target.focus({ preventScroll: true });
    }));
  });
}
