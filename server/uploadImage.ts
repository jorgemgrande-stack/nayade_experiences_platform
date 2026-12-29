/**
 * Subida de una imagen a la biblioteca de medios: el ÚNICO cauce, compartido por `POST /api/upload/image`, `POST /api/upload-media`
 * y la herramienta `subir_medio` de los agentes de IA (ES-049). El tipo real, el SVG seguro, la cuota, el aislamiento por empresa
 * y el almacenamiento los resuelve `storagePut`; el tamaño máximo de la empresa, `imageMaxBytes`.
 */
import { storagePut } from "./storage";
import { createMediaFile } from "./db";
import { MB, imageMaxBytes } from "./_core/files/limits";

export { UPLOAD_IMAGE_TYPES } from "../shared/studio/uploadImageTypes";
import { UPLOAD_IMAGE_TYPES } from "../shared/studio/uploadImageTypes";

/** Error de contenido (tipo o tamaño): el llamante lo traduce a 400/413 o a un código de herramienta. */
export class UploadImageError extends Error {
  constructor(readonly kind: "type" | "size", message: string) {
    super(message);
    this.name = "UploadImageError";
  }
}

export async function assertImageAllowed(mimetype: string, bytes: number): Promise<void> {
  if (!(UPLOAD_IMAGE_TYPES as readonly string[]).includes(mimetype)) throw new UploadImageError("type", "Tipo de archivo no permitido. Solo se aceptan imágenes (JPEG, PNG, WebP, GIF, SVG, AVIF).");
  const max = await imageMaxBytes();
  if (bytes > max) throw new UploadImageError("size", `La imagen pesa más de ${Math.floor(max / MB)} MB. Redúcela e inténtalo de nuevo.`);
}

export async function storeMediaImage(input: { buffer: Buffer; mimetype: string; originalname: string; uploadedBy?: number | null }): Promise<{ url: string; key: string; filename: string; id: number }> {
  const { buffer, mimetype, originalname } = input;
  const ext = originalname.split(".").pop() || "jpg";
  const timestamp = Date.now();
  const random = Math.random().toString(36).substring(2, 8);
  const key = `nayade/uploads/${timestamp}-${random}.${ext}`;
  const { url, key: storedKey } = await storagePut(key, buffer, mimetype, { category: "media", originalName: originalname, uploadedBy: input.uploadedBy ?? null });
  const mediaRecord = await createMediaFile({ filename: `${timestamp}-${random}.${ext}`, originalName: originalname, url, fileKey: storedKey, mimeType: mimetype, size: buffer.length, type: "image", uploadedBy: input.uploadedBy ?? undefined });
  return { url, key: storedKey, filename: originalname, id: mediaRecord.id };
}
