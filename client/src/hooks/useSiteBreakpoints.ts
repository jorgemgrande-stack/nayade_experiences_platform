import { useEffect, useSyncExternalStore } from "react";
import { trpc } from "@/lib/trpc";
import { getActiveBreakpoints, setActiveBreakpoints, subscribeBreakpoints, type SiteBreakpoints } from "@shared/studio/siteBreakpoints";

/** Cortes del sitio que se están usando para pintar (ES-047). Se vuelve a pintar si cambian. */
export function useActiveBreakpoints(): SiteBreakpoints {
  return useSyncExternalStore(subscribeBreakpoints, getActiveBreakpoints, getActiveBreakpoints);
}

/** Carga los puntos de ruptura del sitio (público: es solo la forma de pintar) y los deja activos para el renderizador. */
export function useApplySiteBreakpoints(): void {
  const q = trpc.public.getSiteBreakpoints.useQuery(undefined, { staleTime: 60_000, retry: 1 });
  useEffect(() => {
    if (q.data) setActiveBreakpoints(q.data);
  }, [q.data]);
}
