/** Plazo maximo para consultar Knowledge desde una llamada de voz o un chat: pasado el plazo se degrada, nunca se espera. */
export const KNOWLEDGE_TIMEOUT_MS = 1500;

/** Resuelve con `fallback` si `work` tarda mas de `ms` o lanza. No deja temporizadores vivos. */
export async function withTimeout<T>(work: Promise<T>, ms: number, fallback: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<T>((res) => { timer = setTimeout(() => res(fallback), ms); });
  try {
    return await Promise.race([work.catch(() => fallback), limit]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
