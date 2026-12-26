/**
 * Asistentes conectados. No existe todavía un endpoint que informe de qué asistente consume este conocimiento, así que
 * NO se afirma nada operativo: se muestra el conocimiento común como pendiente de integración. Licencia ≠ disponibilidad técnica.
 */
import { Bot, Headset, MessageCircle, Phone, Sparkles } from "lucide-react";
import { useI18n } from "@/i18n/I18nProvider";
import { Notice, StatusBadge } from "./ui";

export function AssistantsTab() {
  const { t } = useI18n();
  const items = [
    { key: "whatsapp", icon: <MessageCircle /> },
    { key: "reception", icon: <Headset /> },
    { key: "copilot", icon: <Sparkles /> },
    { key: "voice", icon: <Phone /> },
  ] as const;
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">{t("conocimiento.assistants.intro")}</p>
      <div className="rounded-xl border border-border bg-card p-4">
        <div className="flex flex-wrap items-center gap-2">
          <Bot className="h-5 w-5 text-primary" aria-hidden="true" />
          <h3 className="font-semibold text-foreground">{t("conocimiento.assistants.commonTitle")}</h3>
          <StatusBadge tone="neutral">{t("conocimiento.assistants.pending")}</StatusBadge>
        </div>
        <ul className="mt-3 grid gap-2 sm:grid-cols-2">
          {items.map((i) => (
            <li key={i.key} className="flex items-center gap-2 rounded-lg border border-border p-3 text-sm text-foreground [&_svg]:h-4 [&_svg]:w-4 [&_svg]:text-muted-foreground">
              <span aria-hidden="true">{i.icon}</span>
              {t(`conocimiento.assistants.${i.key}`)}
              <StatusBadge tone="neutral" className="ml-auto">{t("conocimiento.assistants.pending")}</StatusBadge>
            </li>
          ))}
        </ul>
      </div>
      <Notice tone="neutral">{t("conocimiento.assistants.note")}</Notice>
      <p className="text-xs text-muted-foreground">{t("conocimiento.assistants.reachHint")}</p>
    </div>
  );
}
