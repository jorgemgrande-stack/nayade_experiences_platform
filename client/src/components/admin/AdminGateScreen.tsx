/** Pantallas del guardián de rutas del panel (carga diferida: no pesan en la web pública). */
import AdminLayout from "@/components/AdminLayout";
import { Clock, Sparkles } from "lucide-react";
import { Link } from "wouter";
import { PanelEmpty, PanelError, PanelNotIncluded } from "@/components/admin/PanelStates";
import { Button } from "@/components/ui/button";
import { AMPLIAR_PATH, fichaPath, productForCapability } from "@/components/connect/LockedFeature";
import { useConnectCatalog } from "@/components/connect/useConnect";
import { useI18n } from "@/i18n/I18nProvider";
import { KNOWLEDGE_GRANTING_CAPABILITIES } from "@shared/knowledgeAccess";

/** Ficha de Elephant Connect del primer producto que concede alguna capacidad de la ruta; si no hay, «Amplía tu empresa». */
function NotIncluded({ canUpgrade, capabilities }: { canUpgrade: boolean; capabilities: string[] }) {
  const { items } = useConnectCatalog();
  // Conocimiento no se vende aparte: en lugar de «comprar esta pantalla» se explica qué productos de IA lo incluyen
  if (KNOWLEDGE_GRANTING_CAPABILITIES.every((c) => capabilities.includes(c))) return <KnowledgeNotIncluded items={items} canUpgrade={canUpgrade} />;
  const product = capabilities.map((c) => productForCapability(items, c)).find((p) => p !== null) ?? null;
  return <PanelNotIncluded canUpgrade={canUpgrade} href={product ? fichaPath(product.key) : AMPLIAR_PATH} />;
}

function KnowledgeNotIncluded({ items, canUpgrade }: { items: ReturnType<typeof useConnectCatalog>["items"]; canUpgrade: boolean }) {
  const { t } = useI18n();
  const products = Array.from(new Map(["whatsapp-ai", "reception-ai"].flatMap((c) => {
    const p = productForCapability(items, c);
    return p ? [[p.key, p] as const] : [];
  })).values());
  return (
    <PanelEmpty icon={<Sparkles className="h-5 w-5" />} title={t("panelStates.knowledge.title")} description={t(canUpgrade ? "panelStates.knowledge.body" : "panelStates.knowledge.bodyTeam")}>
      {products.map((p) => (
        <Button key={p.key} asChild variant="outline">
          <Link href={fichaPath(p.key)}>{p.name}</Link>
        </Button>
      ))}
      {canUpgrade && (
        <Button asChild>
          <Link href={AMPLIAR_PATH}>{t("panelStates.knowledge.products")}</Link>
        </Button>
      )}
      <Button asChild variant="ghost">
        <Link href="/admin">{t("panelStates.notIncluded.home")}</Link>
      </Button>
    </PanelEmpty>
  );
}

export default function AdminGateScreen({
  kind,
  error,
  onRetry,
  canUpgrade,
  capabilities,
}: {
  kind: "error" | "not_included" | "pending_activation";
  error?: unknown;
  onRetry: () => void;
  canUpgrade: boolean;
  capabilities: string[];
}) {
  const { t } = useI18n();
  if (kind === "error") {
    return (
      <AdminLayout title={t("help.gate.panel")} titleAsHeading>
        <PanelError title={t("help.gate.loadError")} error={error} onRetry={onRetry} />
      </AdminLayout>
    );
  }
  if (kind === "pending_activation") {
    return (
      <AdminLayout title={t("panelStates.module.activationTitle")} titleAsHeading>
        <PanelEmpty
          icon={<Clock className="h-5 w-5" />}
          title={t("panelStates.module.activationTitle")}
          description={t("panelStates.module.activationBody")}
        >
          <Button asChild>
            <Link href="/admin/soporte">{t("panelStates.module.support")}</Link>
          </Button>
        </PanelEmpty>
      </AdminLayout>
    );
  }
  return (
    <AdminLayout title={t("help.gate.notIncluded")} titleAsHeading>
      <NotIncluded canUpgrade={canUpgrade} capabilities={capabilities} />
    </AdminLayout>
  );
}
