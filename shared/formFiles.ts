/** Campos de archivo del formulario a medida de Elephant Studio: las mismas reglas en la web, el editor y el servidor. */
export const FORM_FILE_FORMATS = [
  { value: "pdf", label: "PDF", mime: "application/pdf", exts: ["pdf"] },
  { value: "jpg", label: "JPG", mime: "image/jpeg", exts: ["jpg", "jpeg"] },
  { value: "png", label: "PNG", mime: "image/png", exts: ["png"] },
  { value: "webp", label: "WebP", mime: "image/webp", exts: ["webp"] },
  { value: "docx", label: "Word (DOCX)", mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", exts: ["docx"] },
  { value: "xlsx", label: "Excel (XLSX)", mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", exts: ["xlsx"] },
] as const;
export type FormFileFormat = (typeof FORM_FILE_FORMATS)[number];

export const FORM_FILE_SIZES = ["2", "5", "10"] as const;
export const DEFAULT_FILE_ACCEPT = "pdf,jpg";
export const DEFAULT_FILE_MAX_MB = "5";
/** Archivos por envío y peso total de un envío */
export const FORM_FILES_MAX = 5;
export const FORM_FILES_TOTAL_BYTES = 20 * 1024 * 1024;
/** Tipo de propietario con el que se guardan los adjuntos de una oportunidad (stored_objects.owner_type) */
export const LEAD_ATTACHMENT_OWNER = "lead-attachment";

/** Formatos admitidos por un campo («pdf,jpg»); sin ninguno válido, PDF y JPG. */
export function fileFormats(accept: string | undefined): FormFileFormat[] {
  const picked = (accept ?? "").split(",").map((v) => v.trim());
  const out = FORM_FILE_FORMATS.filter((f) => picked.includes(f.value));
  return out.length ? out : FORM_FILE_FORMATS.filter((f) => DEFAULT_FILE_ACCEPT.split(",").includes(f.value));
}

export function fileMaxBytes(maxMb: string | undefined): number {
  const mb = (FORM_FILE_SIZES as readonly string[]).includes(maxMb ?? "") ? Number(maxMb) : Number(DEFAULT_FILE_MAX_MB);
  return mb * 1024 * 1024;
}

/** Formato del campo que corresponde a la extensión del nombre, o undefined si no está admitido. */
export function formatOfName(name: string, accept: string | undefined): FormFileFormat | undefined {
  const ext = /\.([a-z0-9]{1,8})$/i.exec(name.trim())?.[1]?.toLowerCase();
  return ext ? fileFormats(accept).find((f) => (f.exts as readonly string[]).includes(ext)) : undefined;
}

export const fileAcceptAttr = (accept: string | undefined) => fileFormats(accept).flatMap((f) => [...f.exts.map((e) => `.${e}`), f.mime]).join(",");
export const fileFormatNames = (accept: string | undefined) => fileFormats(accept).map((f) => f.label).join(", ");

const SEP = " — ";

/** Nombre con el que se guarda: «Campo — archivo.pdf» (así cada documento queda asociado a su campo). */
export function attachmentName(fieldLabel: string, fileName: string): string {
  const label = fieldLabel.replace(/[—\\/"<>|:*?]/g, "-").replace(/\s+/g, " ").trim().slice(0, 50) || "Archivo";
  const clean = (fileName.split(/[\\/]/).pop() ?? "").replace(/["<>|:*?]/g, "").trim();
  const dot = clean.lastIndexOf(".");
  const ext = dot > 0 ? clean.slice(dot) : "";
  const base = (dot > 0 ? clean.slice(0, dot) : clean).slice(0, 60) || "documento";
  return `${label}${SEP}${base}${ext}`;
}

export function splitAttachmentName(stored: string): { field: string; name: string } {
  const at = stored.indexOf(SEP);
  return at > 0 ? { field: stored.slice(0, at), name: stored.slice(at + SEP.length) } : { field: "", name: stored };
}
