import { Router, Request, Response } from "express";
import multer from "multer";
import { storagePut } from "./storage";
import { sdk } from "./_core/sdk";
import { corporateContextFor } from "./_core/corporate/context";
import { studioLevelAllowed } from "./internalTenants/studioPermissions";
import { catalogLevelAllowed } from "./internalTenants/catalogPermissions";
import { createMediaFile } from "./db";
import { getUserFromRequest } from "./localAuth";
import { isMultiTenant } from "./_core/tenant";
import { requireCapability } from "./_core/capabilities/restGuard";
import { MB, imageMaxBytes, storageCeilingBytes } from "./_core/files/limits";

const USE_LOCAL_AUTH = process.env.LOCAL_AUTH === "true";

const router = Router();

/** 400 si el contenido no es válido, 503 si el almacenamiento no está disponible; si no, 500. */
function uploadErrorStatus(err: unknown): number {
  const code = (err as { code?: unknown } | null)?.code;
  return code === "BAD_REQUEST" ? 400 : code === "SERVICE_UNAVAILABLE" ? 503 : 500;
}

// Multer configurado para almacenar en memoria (buffer)
const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    // Techo técnico de la plataforma. El máximo de cada empresa (10 MB general; más si tiene una condición negociada)
    // se comprueba justo después con `imageMaxBytes()`.
    fileSize: storageCeilingBytes(),
  },
  fileFilter: (_req, file, cb) => {
    const allowed = [
      "image/jpeg", "image/jpg", "image/png", "image/webp",
      "image/gif", "image/svg+xml", "image/avif",
    ];
    if (allowed.includes(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error("Tipo de archivo no permitido. Solo se aceptan imágenes (JPEG, PNG, WebP, GIF, SVG, AVIF)."));
    }
  },
});

// Middleware de autenticación admin reutilizable
async function requireAdmin(req: Request, res: Response, next: () => void) {
  try {
    if (USE_LOCAL_AUTH) {
      const user = await getUserFromRequest(req);
      if (!user || user.role !== "admin") {
        res.status(403).json({ error: "Acceso denegado. Se requiere rol admin." });
        return;
      }
      (req as Request & { adminUser: typeof user }).adminUser = user;
    } else {
      const user = await sdk.authenticateRequest(req);
      if (!user || user.role !== "admin") {
        res.status(403).json({ error: "Acceso denegado. Se requiere rol admin." });
        return;
      }
      (req as Request & { adminUser: typeof user }).adminUser = user;
    }
    // Sesión de Mi Big Elephant: las subidas solo sirven a quien conserva alguna capacidad de edición (Studio o catálogo) vigente
    const adminUser = (req as Request & { adminUser: { email?: string | null } }).adminUser;
    const corp = await corporateContextFor(req, adminUser);
    if (corp && !studioLevelAllowed(corp.caps, "edit") && !catalogLevelAllowed(corp.caps, "edit")) {
      res.status(403).json({ error: "Acceso denegado. Tu permiso de edición ya no está vigente." });
      return;
    }
    next();
  } catch {
    res.status(401).json({ error: "No autenticado." });
  }
}

/**
 * Los rechazos de multer (formato no admitido, más de 10 MB) se responden en JSON con su motivo: sin esto llegaban
 * como una página de error y el panel solo podía decir «error de conexión».
 */
export function singleImage(field: string, mw: ReturnType<typeof upload.single> = upload.single(field)) {
  const tooBigMessage = async () => `La imagen pesa más de ${Math.floor((await imageMaxBytes()) / MB)} MB. Redúcela e inténtalo de nuevo.`;
  return (req: Request, res: Response, next: (err?: unknown) => void) =>
    mw(req, res, (err?: unknown) => {
      void (async () => {
        if (!err) {
          // El máximo es de la empresa en curso: el servidor decide, no el navegador
          if (req.file && req.file.size > (await imageMaxBytes())) return res.status(413).json({ error: await tooBigMessage() });
          return next();
        }
        const tooBig = err instanceof multer.MulterError && err.code === "LIMIT_FILE_SIZE";
        res.status(tooBig ? 413 : 400).json({ error: tooBig ? await tooBigMessage() : err instanceof Error ? err.message : "Archivo no válido." });
      })().catch(next);
    });
}

// POST /api/upload/image — sube una imagen a S3, la registra en media_files y devuelve la URL
router.post(
  "/api/upload/image",
  (req, res, next) => requireAdmin(req, res, next),
  singleImage("image"),
  async (req: Request, res: Response) => {
    try {
      if (!req.file) {
        res.status(400).json({ error: "No se recibió ningún archivo." });
        return;
      }

      const { buffer, mimetype, originalname, size } = req.file;
      const ext = originalname.split(".").pop() || "jpg";
      const timestamp = Date.now();
      const random = Math.random().toString(36).substring(2, 8);
      const key = `nayade/uploads/${timestamp}-${random}.${ext}`;

      const adminUser = (req as Request & { adminUser?: { id: number } }).adminUser;
      const { url, key: storedKey } = await storagePut(key, buffer, mimetype, { category: "media", originalName: originalname, uploadedBy: adminUser?.id ?? null });

      // Registrar en la base de datos de multimedia
      const mediaRecord = await createMediaFile({
        filename: `${timestamp}-${random}.${ext}`,
        originalName: originalname,
        url,
        fileKey: storedKey,
        mimeType: mimetype,
        size: size,
        type: "image",
        uploadedBy: adminUser?.id,
      });

      res.json({ url, key: storedKey, filename: originalname, id: mediaRecord.id });
    } catch (err: unknown) {
      console.error("[Upload] Error:", err);
      const message = err instanceof Error ? err.message : "Error al subir la imagen";
      res.status(uploadErrorStatus(err)).json({ error: message });
    }
  }
);

// POST /api/upload/media — alias para compatibilidad con MultimediaManager antiguo
router.post(
  "/api/upload-media",
  (req, res, next) => requireAdmin(req, res, next),
  singleImage("file"),
  async (req: Request, res: Response) => {
    try {
      if (!req.file) {
        res.status(400).json({ error: "No se recibió ningún archivo." });
        return;
      }

      const { buffer, mimetype, originalname, size } = req.file;
      const ext = originalname.split(".").pop() || "jpg";
      const timestamp = Date.now();
      const random = Math.random().toString(36).substring(2, 8);
      const key = `nayade/uploads/${timestamp}-${random}.${ext}`;

      const adminUser = (req as Request & { adminUser?: { id: number } }).adminUser;
      const { url, key: storedKey } = await storagePut(key, buffer, mimetype, { category: "media", originalName: originalname, uploadedBy: adminUser?.id ?? null });

      const mediaRecord = await createMediaFile({
        filename: `${timestamp}-${random}.${ext}`,
        originalName: originalname,
        url,
        fileKey: storedKey,
        mimeType: mimetype,
        size: size,
        type: "image",
        uploadedBy: adminUser?.id,
      });

      res.json({ url, key: storedKey, filename: originalname, id: mediaRecord.id });
    } catch (err: unknown) {
      console.error("[Upload] Error:", err);
      const message = err instanceof Error ? err.message : "Error al subir la imagen";
      res.status(uploadErrorStatus(err)).json({ error: message });
    }
  }
);

// POST /api/upload-coupon — sube adjunto de cupón (público, sin auth)
const couponUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const allowed = ["image/jpeg", "image/jpg", "image/png", "image/webp", "application/pdf"];
    if (allowed.includes(file.mimetype)) cb(null, true);
    else cb(new Error(`Tipo no permitido: ${file.mimetype}. Solo JPG, PNG, WEBP o PDF.`));
  },
});

router.post("/api/upload-coupon", (req: Request, res: Response) => {
  // Subida pública heredada: la web usa ticketing.uploadCouponAttachment (tRPC). En multiempresa no se ofrece,
  // para no abrir una subida anónima sin empresa ni módulo comprobados; en una sola empresa sigue igual.
  if (isMultiTenant()) {
    res.status(404).json({ error: "No disponible." });
    return;
  }
  couponUpload.single("file")(req, res, async (err) => {
    if (err) {
      console.error("[CouponUpload] Multer error:", err);
      const message = err instanceof Error ? err.message : "Error al procesar el archivo";
      res.status(400).json({ error: message });
      return;
    }
    try {
      if (!req.file) {
        res.status(400).json({ error: "No se recibió ningún archivo." });
        return;
      }
      const { buffer, mimetype, originalname } = req.file;
      // La extensión sale del tipo MIME ya validado, no del nombre que envía el cliente.
      const COUPON_EXT: Record<string, string> = {
        "image/jpeg": "jpg",
        "image/jpg": "jpg",
        "image/png": "png",
        "image/webp": "webp",
        "application/pdf": "pdf",
      };
      const ext = COUPON_EXT[mimetype] ?? "bin";
      const timestamp = Date.now();
      const random = Math.random().toString(36).substring(2, 10);
      const key = `nayade/coupons/${timestamp}-${random}.${ext}`;
      console.log(`[CouponUpload] Subiendo ${originalname} (${mimetype}, ${buffer.length} bytes) → ${key}`);
      const stored = await storagePut(key, buffer, mimetype, { category: "coupon", originalName: originalname });
      console.log(`[CouponUpload] OK → ${stored.url}`);
      res.json({ url: stored.url, key: stored.key });
    } catch (err: unknown) {
      console.error("[CouponUpload] Storage error:", err);
      const message = err instanceof Error ? err.message : "Error al subir el archivo";
      res.status(uploadErrorStatus(err)).json({ error: message });
    }
  });
});

// POST /api/upload/monitor-photo — sube foto de perfil de monitor a S3 (admin)
const monitorPhotoUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 }, // 5 MB
  fileFilter: (_req, file, cb) => {
    const allowed = ["image/jpeg", "image/jpg", "image/png", "image/webp"];
    if (allowed.includes(file.mimetype)) cb(null, true);
    else cb(new Error("Solo se admiten imágenes JPG, PNG o WebP."));
  },
});

router.post(
  "/api/upload/monitor-photo",
  (req, res, next) => requireAdmin(req, res, next),
  requireCapability("people-hr"),
  monitorPhotoUpload.single("photo"),
  async (req: Request, res: Response) => {
    try {
      if (!req.file) {
        res.status(400).json({ error: "No se recibió ningún archivo." });
        return;
      }
      const { buffer, mimetype, originalname } = req.file;
      const ext = originalname.split(".").pop() || "jpg";
      const timestamp = Date.now();
      const random = Math.random().toString(36).substring(2, 10);
      const key = `nayade/monitors/photos/${timestamp}-${random}.${ext}`;
      const adminUser = (req as Request & { adminUser?: { id: number } }).adminUser;
      const stored = await storagePut(key, buffer, mimetype, { category: "hr-photo", originalName: originalname, uploadedBy: adminUser?.id ?? null });
      res.json({ url: stored.url, key: stored.key });
    } catch (err: unknown) {
      console.error("[MonitorPhotoUpload] Error:", err);
      const message = err instanceof Error ? err.message : "Error al subir la foto";
      res.status(uploadErrorStatus(err)).json({ error: message });
    }
  }
);

// POST /api/upload/monitor-doc — sube documento de monitor a S3 (admin)
const monitorDocUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 20 * 1024 * 1024 }, // 20 MB
  fileFilter: (_req, file, cb) => {
    const allowed = [
      "image/jpeg", "image/jpg", "image/png", "image/webp",
      "application/pdf",
      "application/msword",
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      "application/vnd.ms-excel",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    ];
    if (allowed.includes(file.mimetype)) cb(null, true);
    else cb(new Error("Tipo no permitido. Se aceptan PDF, imágenes, Word y Excel."));
  },
});

router.post(
  "/api/upload/monitor-doc",
  (req, res, next) => requireAdmin(req, res, next),
  requireCapability("people-hr"),
  monitorDocUpload.single("file"),
  async (req: Request, res: Response) => {
    try {
      if (!req.file) {
        res.status(400).json({ error: "No se recibió ningún archivo." });
        return;
      }
      const { buffer, mimetype, originalname } = req.file;
      const ext = originalname.split(".").pop() || "bin";
      const timestamp = Date.now();
      const random = Math.random().toString(36).substring(2, 10);
      const key = `nayade/monitors/docs/${timestamp}-${random}.${ext}`;
      const adminUser = (req as Request & { adminUser?: { id: number } }).adminUser;
      const stored = await storagePut(key, buffer, mimetype, { category: "hr-doc", originalName: originalname, uploadedBy: adminUser?.id ?? null });
      res.json({ url: stored.url, key: stored.key, filename: originalname });
    } catch (err: unknown) {
      console.error("[MonitorDocUpload] Error:", err);
      const message = err instanceof Error ? err.message : "Error al subir el documento";
      res.status(uploadErrorStatus(err)).json({ error: message });
    }
  }
);

// POST /api/upload/restaurant-menu — sube la carta/menú de un restaurante (PDF o imagen) a S3 (admin)
const restaurantMenuUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024 }, // 15 MB
  fileFilter: (_req, file, cb) => {
    const allowed = ["application/pdf", "image/jpeg", "image/jpg", "image/png", "image/webp"];
    if (allowed.includes(file.mimetype)) cb(null, true);
    else cb(new Error("Tipo no permitido. Se aceptan PDF o imágenes (JPG, PNG, WebP)."));
  },
});

router.post(
  "/api/upload/restaurant-menu",
  (req, res, next) => requireAdmin(req, res, next),
  (req: Request, res: Response) => {
    restaurantMenuUpload.single("file")(req, res, async (err: unknown) => {
      if (err) {
        const message = err instanceof Error ? err.message : "Error al procesar el archivo";
        res.status(400).json({ error: message });
        return;
      }
      try {
        if (!req.file) {
          res.status(400).json({ error: "No se recibió ningún archivo." });
          return;
        }
        const { buffer, mimetype, originalname } = req.file;
        const ext = originalname.split(".").pop() || "pdf";
        const timestamp = Date.now();
        const random = Math.random().toString(36).substring(2, 10);
        const key = `nayade/restaurants/menus/${timestamp}-${random}.${ext}`;
        const adminUser = (req as Request & { adminUser?: { id: number } }).adminUser;
        const stored = await storagePut(key, buffer, mimetype, { category: "restaurant-menu", originalName: originalname, uploadedBy: adminUser?.id ?? null });
        res.json({ url: stored.url, key: stored.key, filename: originalname });
      } catch (e: unknown) {
        console.error("[RestaurantMenuUpload] Error:", e);
        const message = e instanceof Error ? e.message : "Error al subir el menú";
        res.status(uploadErrorStatus(e)).json({ error: message });
      }
    });
  }
);

export default router;
