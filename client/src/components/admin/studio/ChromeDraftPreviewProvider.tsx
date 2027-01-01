/** Vista previa y lienzo: pinta la cabecera y el pie del borrador, si lo hay. */
import type { ReactNode } from "react";
import { trpc } from "@/lib/trpc";
import { ChromePreviewContext } from "@/lib/chromePreview";
import { chromeCss } from "@shared/studio/chrome";
import { chromeAdvCss, chromeForPath } from "@shared/studio/chromeAdvanced";

export function ChromeDraftPreviewProvider({ locale, path, partStyles = true, children }: { locale?: string | null; path: string; /** El lienzo pinta las partes con sus cambios sin guardar: no se repiten aquí */ partStyles?: boolean; children: ReactNode }) {
  const q = trpc.studioChromeDraft.preview.useQuery(locale ? { locale } : {}, { retry: false, refetchOnWindowFocus: true, refetchOnMount: "always", staleTime: 0 });
  const value = q.data?.active ? q.data : null;
  const css = value
    ? `${partStyles ? chromeCss(value.theme.chromeParts ?? undefined) : ""}${chromeAdvCss(chromeForPath(value.theme.siteUi?.chrome, path))}`
    : "";
  return (
    <ChromePreviewContext.Provider value={value}>
      {css && <style data-chrome-draft>{css}</style>}
      {children}
    </ChromePreviewContext.Provider>
  );
}
