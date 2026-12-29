import { useEffect } from "react";
import { trpc } from "@/lib/trpc";
import { detectModelContext, registerStudioWebMcp } from "./webMcp";

/** ES-049: registra las herramientas de Studio en WebMCP mientras el editor está abierto (con sesión). No hace nada si el navegador no lo ofrece. */
export function useStudioWebMcp(): void {
  const utils = trpc.useUtils();
  useEffect(() => {
    if (!detectModelContext()) return;
    let off: (() => void) | null = null;
    let cancelled = false;
    void registerStudioWebMcp({
      catalog: async () => (await utils.client.studioAgent.tools.query()).herramientas,
      execute: async (kind, name, args) => (kind === "read" ? await utils.client.studioAgent.read.query({ name, args }) : await utils.client.studioAgent.write.mutate({ name, args })) as { ok: boolean },
    }).then((u) => { if (cancelled) u?.(); else off = u; });
    return () => { cancelled = true; off?.(); };
  }, [utils]);
}
