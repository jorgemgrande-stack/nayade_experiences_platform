/**
 * Cola en serie: cada tarea empieza cuando la anterior ha terminado (bien o mal). La usa el guardado del Studio para que
 * nunca haya dos guardados en vuelo con la misma base (un segundo autoguardado propio chocaría con el primero).
 */
export function createSerialQueue<T>(): (task: () => Promise<T>) => Promise<T> {
  let tail: Promise<unknown> = Promise.resolve();
  return (task) => {
    const next = tail.then(task, task);
    tail = next.catch(() => undefined);
    return next;
  };
}
