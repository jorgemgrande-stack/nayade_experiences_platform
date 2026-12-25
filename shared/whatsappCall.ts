/**
 * Destino de una llamada telefónica iniciada desde una conversación de WhatsApp (Elephant WhatsApp AI → Elephant Voice).
 *
 * Solo decide A QUIÉN se puede llamar y con qué número; no sabe nada del motor telefónico ni de su proveedor (eso es de
 * Elephant Voice/Phone). Es una llamada telefónica convencional, no una llamada nativa de WhatsApp.
 *
 * Reglas:
 *  - Se prefiere el teléfono de un contacto del CRM vinculado con coincidencia «exact» y prefijo internacional explícito.
 *  - Si no hay, vale el identificador de WhatsApp solo cuando equivale a un número telefónico: Meta usa algunos
 *    identificadores que no coinciden con el número real (p. ej. México «521…», Argentina «549…»): sin un teléfono
 *    exacto del CRM, esos NO se marcan.
 *  - Nada que no sea un E.164 válido (8-15 dígitos, sin 0 inicial) llega a la acción de llamar.
 */

export type DialTarget = { e164: string; source: "crm" | "whatsapp" };

const digits = (s: string) => s.replace(/\D/g, "");

/** E.164 sin ambigüedad: exige «+» o «00». */
export function explicitE164(raw: string | null | undefined): string | null {
  const s = (raw ?? "").trim().replace(/\(0\)/g, "");
  let d: string;
  if (s.startsWith("+")) d = digits(s);
  else if (s.startsWith("00")) d = digits(s).slice(2);
  else return null;
  return d.length >= 8 && d.length <= 15 && !d.startsWith("0") ? `+${d}` : null;
}

/** Identificadores de WhatsApp conocidos por no ser el número real marcable. */
function waIdDiffersFromPhone(d: string): boolean {
  if (/^521\d{10}$/.test(d)) return true; // México: Meta antepone un 1 móvil
  if (/^549\d{8,11}$/.test(d)) return true; // Argentina: Meta antepone el 9 móvil
  return false;
}

export function whatsappDialTarget(
  waId: string | null | undefined,
  crmContacts: ReadonlyArray<{ phone: string | null; confidence: string }> = [],
): DialTarget | null {
  const wa = (waId ?? "").trim();
  if (!/^\d{8,15}$/.test(wa) || wa.startsWith("0")) return null;
  for (const c of crmContacts) {
    if (c.confidence !== "exact") continue;
    const p = explicitE164(c.phone);
    if (p) return { e164: p, source: "crm" };
  }
  if (waIdDiffersFromPhone(wa)) return null;
  return { e164: `+${wa}`, source: "whatsapp" };
}

// ── Qué ve la persona al pulsar «Llamar» ─────────────────────────────────────────────────────────────────

/** Estados de la acción compartida de Phone (shared/phoneStartCall.ts); aquí solo se leen. */
export type VoiceCallStatus = "loading" | "voice_not_contracted" | "pending_setup" | "no_extension" | "no_permission" | "provider_issue" | "ready";
/** Estado del producto `connect-voice` en el catálogo de Connect (solo para distinguir «no contratado» de «contratado pero sin operar»). */
export type VoiceProductState = "active" | "pending_setup" | "activating" | "incident" | "available" | "on_request" | "coming_soon" | "not_eligible" | null | undefined;

export type CallUi =
  | { kind: "disabled"; reason: "no_number" | "read_only" | "loading" }
  | { kind: "call" }
  | { kind: "notice"; notice: "pending_setup" | "no_extension" | "no_permission" | "provider_issue"; setup: boolean }
  | { kind: "recommend"; canDiscover: boolean };

/**
 * Decide la interfaz del botón. Nunca ofrece una compra ni crea solicitudes: la recomendación solo navega a la ficha.
 * `isAdmin`: puede configurar la telefonía. `canPurchase`: el catálogo dice que esta persona puede contratar.
 */
export function callUi(i: { target: DialTarget | null; readOnly: boolean; status: VoiceCallStatus; voiceState: VoiceProductState; isAdmin: boolean; canPurchase: boolean }): CallUi {
  if (!i.target) return { kind: "disabled", reason: "no_number" };
  if (i.readOnly) return { kind: "disabled", reason: "read_only" };
  if (i.status === "loading") return { kind: "disabled", reason: "loading" };
  if (i.status === "ready") return { kind: "call" };
  if (i.status === "voice_not_contracted") {
    // Contratado según el catálogo (p. ej. solo `voice-ai`) pero sin teléfono operativo: nunca se vuelve a ofrecer su contratación
    if (i.voiceState === "active" || i.voiceState === "pending_setup" || i.voiceState === "activating") return { kind: "notice", notice: "pending_setup", setup: i.isAdmin };
    if (i.voiceState === "incident") return { kind: "notice", notice: "provider_issue", setup: false };
    return { kind: "recommend", canDiscover: i.isAdmin || i.canPurchase };
  }
  return { kind: "notice", notice: i.status, setup: i.isAdmin && (i.status === "pending_setup" || i.status === "no_extension") };
}
