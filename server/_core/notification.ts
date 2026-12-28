import { TRPCError } from "@trpc/server";
import { notifyOwner as notifyOwnerByEmail } from "../adapters/notification";

export type NotificationPayload = {
  title: string;
  content: string;
};

const TITLE_MAX_LENGTH = 1200;
const CONTENT_MAX_LENGTH = 20000;

const trimValue = (value: string): string => value.trim();
const isNonEmptyString = (value: unknown): value is string =>
  typeof value === "string" && value.trim().length > 0;

const validatePayload = (input: NotificationPayload): NotificationPayload => {
  if (!isNonEmptyString(input.title)) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Notification title is required.",
    });
  }
  if (!isNonEmptyString(input.content)) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Notification content is required.",
    });
  }

  const title = trimValue(input.title);
  const content = trimValue(input.content);

  if (title.length > TITLE_MAX_LENGTH) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: `Notification title must be at most ${TITLE_MAX_LENGTH} characters.`,
    });
  }

  if (content.length > CONTENT_MAX_LENGTH) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: `Notification content must be at most ${CONTENT_MAX_LENGTH} characters.`,
    });
  }

  return { title, content };
};

/**
 * Aviso al propietario/administrador de la empresa por correo (circuito del mailer, ver `adapters/notification.ts`).
 * Devuelve `true` si el correo salió y `false` si no hay destinatario configurado o el envío falló (nunca lanza por
 * ello). Los errores de validación del contenido sí suben como TRPCError para que el llamador corrija la carga.
 */
export async function notifyOwner(
  payload: NotificationPayload,
  options?: { idempotencyKey?: string }
): Promise<boolean> {
  const { title, content } = validatePayload(payload);
  try {
    return await notifyOwnerByEmail({ title, content }, options);
  } catch (error) {
    console.warn("[Notification] Error enviando el aviso al propietario:", error);
    return false;
  }
}
