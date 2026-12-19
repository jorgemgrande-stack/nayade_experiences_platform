/**
 * Confirmar lo escrito sobre la página sin esperar a salir del campo.
 * Tras una pausa de escritura, `commit` pasa el texto al documento (y así lo recogen el guardado automático y el aviso
 * de cambios pendientes). Mientras hay texto sin confirmar se avisa con `onPending(true)`.
 */
export const LIVE_COMMIT_MS = 400;

export interface LiveCommit {
  /** Se ha tecleado: reinicia la pausa */
  schedule(): void;
  /** Se descarta la espera (el campo pierde el foco y confirma por su cuenta) */
  cancel(): void;
  /** Confirma ya, si había algo pendiente */
  flush(): void;
}

export function createLiveCommit(commit: () => void, onPending: (pending: boolean) => void, delay = LIVE_COMMIT_MS): LiveCommit {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stop = () => {
    if (timer === undefined) return false;
    clearTimeout(timer);
    timer = undefined;
    return true;
  };
  return {
    schedule() {
      if (!stop()) onPending(true);
      timer = setTimeout(() => {
        timer = undefined;
        commit();
        onPending(false);
      }, delay);
    },
    cancel() {
      if (stop()) onPending(false);
    },
    flush() {
      if (!stop()) return;
      commit();
      onPending(false);
    },
  };
}
