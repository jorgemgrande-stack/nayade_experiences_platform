/**
 * Aviso dentro del panel cuando una conversación de WhatsApp Business pasa a esperar a una persona (con mensajes sin
 * leer). El equipo recibe además un correo; este aviso es para quien ya tiene el panel abierto.
 */
import { useEffect, useRef } from "react";
import { toast } from "sonner";
import { useLocation } from "wouter";
import { trpc } from "@/lib/trpc";
import { useI18n } from "@/i18n/I18nProvider";
import { NOTIF_POPUP_KEY } from "@/components/WhatsAppNotification";
import { WHATSAPP_INBOX_PATH } from "@shared/whatsappCloud";

export function WhatsAppHandoffNotice() {
  const [, navigate] = useLocation();
  const { t } = useI18n();
  const seen = useRef(new Set<number>());
  const { data } = trpc.whatsappCloud.conversations.useQuery(
    { needsHuman: true, limit: 100 },
    // Con un rol sin acceso a la bandeja no se vuelve a preguntar
    { retry: false, refetchInterval: (q) => (q.state.error ? false : 20_000), staleTime: 15_000 },
  );
  useEffect(() => {
    if (!data) return;
    const waiting = data.rows.filter((c) => c.unreadCount > 0).map((c) => c.id);
    const fresh = waiting.filter((id) => !seen.current.has(id));
    seen.current = new Set(waiting);
    if (!fresh.length || localStorage.getItem(NOTIF_POPUP_KEY) === "true") return;
    toast.warning(waiting.length === 1 ? t("whatsappCloud.handoffNotice.one") : t("whatsappCloud.handoffNotice.many", { count: waiting.length }), {
      id: "whatsapp-handoff",
      duration: 15_000,
      action: { label: t("whatsappCloud.handoffNotice.open"), onClick: () => navigate(WHATSAPP_INBOX_PATH) },
    });
  }, [data, navigate, t]);
  return null;
}
