import { useEffect, useState, type ReactNode } from "react";
import { CONSENT_EVENT } from "@shared/consent";
import { Button } from "@/components/ui/button";
import { useMarketingConsent } from "@/hooks/useMarketingConsent";
import { readGranted } from "@/lib/consent";

/** Quien pulsó para cargar algo deja de tenerlo cargado si después guarda una elección sin publicidad. */
export function useConsentWithdrawal(onWithdraw: () => void) {
  useEffect(() => {
    const check = () => {
      if (!readGranted().marketing) onWithdraw();
    };
    window.addEventListener(CONSENT_EVENT, check);
    return () => window.removeEventListener(CONSENT_EVENT, check);
  }, [onWithdraw]);
}

/**
 * Contenido de un tercero (mapa, vídeo): se carga con el consentimiento de publicidad o al pulsar en él. Mientras
 * tanto no sale ninguna petición al proveedor. En el editor se carga siempre.
 */
export function ThirdPartyEmbed({ children, notice, action, icon, editing }: { children: ReactNode; notice: string; action: string; icon?: ReactNode; editing?: boolean }) {
  const consent = useMarketingConsent();
  const [clicked, setClicked] = useState(false);
  const [reset] = useState(() => () => setClicked(false));
  useConsentWithdrawal(reset);
  if (editing || consent || clicked) return <>{children}</>;
  return (
    <div className="flex h-full min-h-[220px] w-full flex-col items-center justify-center gap-3 bg-muted p-4 text-center">
      {icon}
      <p className="max-w-md text-sm text-muted-foreground">{notice}</p>
      <Button type="button" onClick={() => setClicked(true)}>{action}</Button>
    </div>
  );
}
