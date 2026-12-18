/**
 * Descarga del CSV ORIGINAL de un adjunto de soporte (puede contener fórmulas que una hoja de cálculo ejecutaría).
 * La versión segura es siempre la predeterminada; el original exige confirmar el aviso de riesgo con el diálogo común
 * del panel (`confirmAction`), no con `window.confirm`. Cancelar, cerrar o pulsar Esc no descarga nada.
 */
export interface ConfirmFn {
  (opts: { description: string; confirmLabel?: string; destructive?: boolean }): Promise<boolean>;
}

/** Pide confirmación (el botón dice «Descargar el original», no «Eliminar») y, solo si se acepta, inicia la descarga del original. Devuelve si se inició. */
export async function requestCsvOriginal(warning: string, confirmLabel: string, confirm: ConfirmFn, start: () => void): Promise<boolean> {
  const ok = await confirm({ description: warning, confirmLabel, destructive: true });
  if (!ok) return false;
  start();
  return true;
}
