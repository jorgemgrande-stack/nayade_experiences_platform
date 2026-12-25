/**
 * Acción compartida «Llamar con Elephant Voice» para otros módulos (WhatsApp, CRM, Reception AI, presupuestos, reservas).
 *
 *   const { status, start } = useStartCall();
 *   if (status === "ready") start({ number: "+34600111222", name: "Ana", contactId: 12, source: "whatsapp" });
 *
 * NUNCA llama sola: prepara el número en el marcador oficial (se abre el teléfono y el empleado pulsa llamar). No abre ninguna
 * conexión telefónica propia: reutiliza el teléfono web único del panel (phoneService), con su bloqueo entre pestañas.
 * Respeta la licencia (capacidad "phone"), el permiso del empleado (staffFor("pbx") en el servidor) y el aislamiento por empresa
 * (la sesión del teléfono es de la empresa en curso). Las capacidades y rutas internas no cambian.
 */
import { trpc } from "@/lib/trpc";
import { usePanelSubscription } from "@/hooks/usePanelSubscription";
import { resolveStartCallStatus, type StartCallStatus } from "@shared/phoneStartCall";
import { cleanDialNumber, prefillDialer, showDialer, usePhone } from "./phoneService";

export type StartCallInput = {
  /** Número del cliente (cualquier formato; se normaliza, «00» = «+»). */
  number: string;
  name?: string | null;
  company?: string | null;
  /** Identificador del contacto en el CRM (opcional). */
  contactId?: number | null;
  /** Módulo de origen, para el seguimiento posterior. */
  source: "whatsapp" | "crm" | "reception-ai" | "quote" | "booking" | "voice" | (string & {});
};

export type StartCallResult = { ok: boolean; number: string; prefilled: boolean; reason?: "invalid_number" | "not_ready" };

/** Prepara el número en el marcador oficial. No pulsa «llamar». Si el widget no admite rellenarlo, devuelve prefilled=false (copiar el número). */
export function startCallNow(input: StartCallInput): StartCallResult {
  const number = cleanDialNumber(input.number);
  if (number.replace(/\D/g, "").length < 6) return { ok: false, number, prefilled: false, reason: "invalid_number" };
  showDialer(true);
  const prefilled = prefillDialer(number);
  if (!prefilled) void navigator.clipboard?.writeText(number).catch(() => undefined);
  return { ok: true, number, prefilled };
}

export function useStartCall() {
  const sub = usePanelSubscription();
  const phone = usePhone();
  const contracted = sub.mode === "loading" ? "loading" : sub.can("phone");
  const q = trpc.zadarma.webPhoneSession.useQuery(undefined, { retry: false, refetchOnWindowFocus: false, staleTime: 6 * 3600_000, enabled: contracted === true });
  const status = resolveStartCallStatus({ contracted, session: q.data as { available: boolean; reason?: string } | undefined, sessionError: (q.error as { data?: { code?: string } } | null)?.data ?? null });
  return {
    status,
    /** El teléfono del navegador ya está cargado en esta pestaña (si está abierto en otra, el panel lo indica en el dock). */
    phoneReady: phone.phase === "ready",
    start: (input: StartCallInput): StartCallResult => (status === "ready" ? startCallNow(input) : { ok: false, number: cleanDialNumber(input.number), prefilled: false, reason: "not_ready" }),
  };
}

export { resolveStartCallStatus, type StartCallStatus };
