/** Elephant Studio: estado de un formulario en la web publicada (ES-008). Pura: decide el chip según lo que se sabe de la empresa. */
import type { PageBlock } from "../pageBlocks";

export type FormStatus = { tone: "ok" | "warn"; message: string };

const str = (v: unknown) => (typeof v === "string" ? v : "");

/** ¿Este bloque necesita consultar la configuración de la empresa para saber su estado? */
export function formNeeds(block: PageBlock | null | undefined): { trial: boolean; captcha: boolean } {
  if (!block) return { trial: false, captcha: false };
  const d = block.data as unknown as Record<string, unknown>;
  return { trial: block.type === "trial_signup" && str(d.mode) !== "verify", captcha: block.type === "contact_form" && str(d.captcha) === "on" };
}

/** `undefined` = aún no se sabe: sin chip. Solo se informa; no se activa ni cambia nada. */
export function formStatus(block: PageBlock | null | undefined, trialOpen?: boolean, captchaReady?: boolean): FormStatus | null {
  const n = formNeeds(block);
  if (n.trial && trialOpen !== undefined) {
    return trialOpen
      ? { tone: "ok", message: "El alta de la prueba gratuita está abierta: la web publicada mostrará el formulario." }
      : { tone: "warn", message: "El alta de la prueba gratuita no está disponible en esta empresa: la web publicada mostrará el aviso de registro cerrado, no el formulario." };
  }
  if (n.captcha && captchaReady !== undefined) {
    return captchaReady
      ? { tone: "ok", message: "El antirrobots está listo: el formulario podrá enviarse en la web publicada." }
      : { tone: "warn", message: "El antirrobots está activado pero faltan sus claves en Integraciones: el servidor rechazaría los envíos." };
  }
  return null;
}
