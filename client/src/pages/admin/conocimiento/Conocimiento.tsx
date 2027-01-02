/**
 * «Conocimiento de mi empresa» (/admin/conocimiento): la información que la empresa comparte con sus asistentes.
 * Elephant Knowledge: incluido en las soluciones con IA (sin SKU). Un solo repositorio por empresa; `?canal=` (acceso desde un
 * producto) abre la prueba de ese canal. Derecho y rol de administración los aplica el servidor.
 */
import { useCallback, useEffect, useState } from "react";
import { useSearch } from "wouter";
import { BookOpen } from "lucide-react";
import AdminLayout from "@/components/AdminLayout";
import { useI18n } from "@/i18n/I18nProvider";
import { PanelPageHeader, Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/admin/conocimiento/ui";
import { SummaryTab } from "@/components/admin/conocimiento/SummaryTab";
import { EntriesTab } from "@/components/admin/conocimiento/EntriesTab";
import { SourcesTab } from "@/components/admin/conocimiento/SourcesTab";
import { DocumentsTab } from "@/components/admin/conocimiento/DocumentsTab";
import { SimulatorTab } from "@/components/admin/conocimiento/SimulatorTab";
import type { SimChannelId } from "@/components/admin/conocimiento/logic";
import { ImprovementsTab } from "@/components/admin/conocimiento/ImprovementsTab";
import { AssistantsTab } from "@/components/admin/conocimiento/AssistantsTab";
import { GuidesTab } from "@/components/admin/conocimiento/GuidesTab";
import { DiscountRulesTab } from "@/components/admin/conocimiento/DiscountRulesTab";
import type { KnowledgeKind } from "../../../../../shared/knowledge";

const CANAL: Readonly<Record<string, SimChannelId>> = { whatsapp: "whatsapp_ai", voice: "reception_ai", web_chat: "web_chat", copilot: "copilot" };

export default function Conocimiento() {
  const { t } = useI18n();
  const canal = CANAL[new URLSearchParams(useSearch()).get("canal") ?? ""];
  const [tab, setTab] = useState(canal ? "test" : "summary");
  useEffect(() => { if (canal) setTab("test"); }, [canal]);
  const [create, setCreate] = useState<KnowledgeKind | null>(null);
  const handled = useCallback(() => setCreate(null), []);
  return (
    <AdminLayout title={t("conocimiento.title")}>
      <div data-be="knowledge" className="mx-auto max-w-6xl space-y-6">
        <PanelPageHeader className="mb-0" icon={<BookOpen />} title={t("conocimiento.title")} description={<span className="block max-w-3xl">{t("conocimiento.description")}</span>} />
        <Tabs value={tab} onValueChange={setTab}>
          <TabsList className="h-auto flex-wrap">
            <TabsTrigger value="summary">{t("conocimiento.tab.summary")}</TabsTrigger>
            <TabsTrigger value="entries">{t("conocimiento.tab.entries")}</TabsTrigger>
            <TabsTrigger value="sources">{t("conocimiento.tab.sources")}</TabsTrigger>
            <TabsTrigger value="documents">{t("conocimiento.tab.documents")}</TabsTrigger>
            <TabsTrigger value="improvements">{t("conocimiento.tab.improvements")}</TabsTrigger>
            <TabsTrigger value="guides">{t("conocimiento.tab.guides")}</TabsTrigger>
            <TabsTrigger value="discounts">{t("conocimiento.tab.discounts")}</TabsTrigger>
            <TabsTrigger value="test">{t("conocimiento.tab.test")}</TabsTrigger>
            <TabsTrigger value="assistants">{t("conocimiento.tab.assistants")}</TabsTrigger>
          </TabsList>
          <TabsContent value="summary" className="pt-4">
            <SummaryTab onAdd={(k) => { setCreate(k); setTab("entries"); }} onTest={() => setTab("test")} onOpenEntries={() => setTab("entries")} onOpenSources={() => setTab("sources")} />
          </TabsContent>
          <TabsContent value="entries" className="pt-4"><EntriesTab createRequest={create} onCreateHandled={handled} /></TabsContent>
          <TabsContent value="sources" className="pt-4"><SourcesTab onOpenEntries={() => setTab("entries")} /></TabsContent>
          <TabsContent value="documents" className="pt-4"><DocumentsTab /></TabsContent>
          <TabsContent value="improvements" className="pt-4"><ImprovementsTab /></TabsContent>
          <TabsContent value="guides" className="pt-4"><GuidesTab /></TabsContent>
          <TabsContent value="discounts" className="pt-4"><DiscountRulesTab /></TabsContent>
          <TabsContent value="test" className="pt-4"><SimulatorTab key={canal ?? "general"} initialChannel={canal} /></TabsContent>
          <TabsContent value="assistants" className="pt-4"><AssistantsTab /></TabsContent>
        </Tabs>
      </div>
    </AdminLayout>
  );
}
