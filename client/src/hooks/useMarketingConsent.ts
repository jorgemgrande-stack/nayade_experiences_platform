import { useEffect, useState } from "react";
import { CONSENT_EVENT, NOTHING_GRANTED, type Granted } from "@shared/consent";
import { readGranted } from "@/lib/consent";

/** Lo que el visitante permite ahora: se actualiza al guardar la elección y si cambia en otra pestaña. */
export function useConsent(): Granted {
  const [granted, setGranted] = useState<Granted>(NOTHING_GRANTED);
  useEffect(() => {
    const read = () => {
      const next = readGranted();
      setGranted((g) => (g.analytics === next.analytics && g.marketing === next.marketing && g.preferences === next.preferences ? g : next));
    };
    read();
    window.addEventListener("storage", read);
    window.addEventListener(CONSENT_EVENT, read);
    return () => {
      window.removeEventListener("storage", read);
      window.removeEventListener(CONSENT_EVENT, read);
    };
  }, []);
  return granted;
}

export const useMarketingConsent = (): boolean => useConsent().marketing;
export const useAnalyticsConsent = (): boolean => useConsent().analytics;
