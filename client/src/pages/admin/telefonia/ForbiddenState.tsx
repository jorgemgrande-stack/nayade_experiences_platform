import { Link } from "wouter";
import { PhoneCall } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PanelEmpty } from "@/components/admin/PanelStates";
import { useI18n } from "@/i18n/I18nProvider";
import { UPGRADE_PATH } from "@shared/adminNav";
import { offersPlans, type ForbiddenCause } from "./forbidden";

/** Estado «sin acceso» de telefonía: explica la causa real y ofrece planes SOLO cuando la causa es el plan. */
export function ForbiddenState({ cause }: { cause: ForbiddenCause }) {
  const { t } = useI18n();
  return (
    <PanelEmpty icon={<PhoneCall className="h-5 w-5" />} title={t("telefoniaA.panel.forbidden.title")} description={t(`telefoniaA.panel.forbidden.${cause}`)}>
      {offersPlans(cause) && <Button asChild variant="outline" size="sm"><Link href={UPGRADE_PATH}>{t("telefoniaA.panel.forbidden.seePlans")}</Link></Button>}
    </PanelEmpty>
  );
}
