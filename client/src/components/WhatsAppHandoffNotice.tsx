/**
 * Aviso dentro del panel cuando una conversación de WhatsApp Business pasa a esperar a una persona (con mensajes sin
 * leer). El equipo recibe además un correo; este aviso es para quien ya tiene el panel abierto.
 */
import { useEffect, useRef } from "react";
import { toast } from "sonner";
import { useLocation } from "wouter";
import { trpc } from "@/lib/trpc";
import { NOTIF_POPUP_KEY } from "@/components/WhatsAppNotification";
import { WHATSAPP_INBOX_PATH } from "@shared/whatsappCloud";

export function WhatsAppHandoffNotice() {
  const [, navigate] = useLocation();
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
    toast.warning(waiting.length === 1 ? "Una conversación de WhatsApp espera a una persona" : `${waiting.length} conversaciones de WhatsApp esperan a una persona`, {
      id: "whatsapp-handoff",
      duration: 15_000,
      action: { label: "Abrir la bandeja", onClick: () => navigate(WHATSAPP_INBOX_PATH) },
    });
  }, [data, navigate]);
  return null;
}
