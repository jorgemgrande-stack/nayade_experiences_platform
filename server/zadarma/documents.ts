/**
 * Documentación del titular de un número (grupos de documentos de Zadarma). Algunos destinos (p. ej. números fijos de una
 * provincia) exigen identificar al titular y su domicilio antes de activar el número. Flujo oficial: crear el grupo con los
 * datos del titular → subir los documentos → pedir el número con ese grupo → consultar la verificación → corregir si Zadarma lo
 * rechaza.
 *
 *  - Los archivos NO se guardan en Elephant: se envían a Zadarma y solo se conserva nombre, tipo, tamaño y estado de verificación.
 *  - Un grupo es de una empresa (cada empresa tiene su base y sus claves); aun así, cada operación comprueba que el grupo exista
 *    en la empresa en curso, que sea del destino indicado y que no esté ya vinculado a un pedido ajeno.
 *  - El evento DOCUMENT de los avisos NO se procesa: Zadarma no documenta cómo se firma. El estado se consulta con
 *    documents/groups/valid, documents/files y direct_numbers/checking-wrongs.
 */
import { DOC_FILE_LIMIT_BYTES, DOC_FILE_MIMES, DOC_TYPES, type DocGroup, type DocGroupState, type DocIssue, type DocType } from "../../shared/zadarma";
import { ZadarmaError, type DocumentGroupInput } from "./client";
import { countryRule } from "../../shared/zadarmaPolicy";
import { ZadarmaServiceError, assertRealActions, type ZadarmaDeps } from "./deps";
import { sanitizeGroup } from "./numbers";
import type { DocGroupRow } from "./store";

/** Datos del titular para el grupo (los obligatorios son los de la API oficial). Nada de esto se guarda en Elephant. */
export interface DocHolderInput {
  salutation: "MR" | "MS" | "COMPANY";
  firstName: string;
  lastName: string;
  organization?: string | null;
  organizationRegNumber?: string | null;
  nationality?: string | null;
  typeOfId?: DocumentGroupInput["typeOfId"] | null;
  idNumber?: string | null;
  email: string;
  phone: string;
  country: string;
  city: string;
  address: string;
  zipCode: string;
  street: string;
  buildingNumber: string;
}

const MAGIC: Array<{ mime: (typeof DOC_FILE_MIMES)[number]; bytes: number[] }> = [
  { mime: "image/jpeg", bytes: [0xff, 0xd8, 0xff] },
  { mime: "image/png", bytes: [0x89, 0x50, 0x4e, 0x47] },
  { mime: "application/pdf", bytes: [0x25, 0x50, 0x44, 0x46] },
];

/** Comprueba tipo declarado Y contenido real (los primeros bytes), para que un archivo no se haga pasar por otro. */
export function sniffMime(data: Uint8Array): (typeof DOC_FILE_MIMES)[number] | null {
  for (const m of MAGIC) if (m.bytes.every((b, i) => data[i] === b)) return m.mime;
  return null;
}

const clean = (v: string | null | undefined) => (v ?? "").trim();

function toProviderInput(h: DocHolderInput, directionId: string): DocumentGroupInput {
  return {
    email: clean(h.email), salutation: h.salutation, firstName: clean(h.firstName), lastName: clean(h.lastName), country: clean(h.country).toUpperCase(), city: clean(h.city), address: clean(h.address),
    zipCode: clean(h.zipCode), street: clean(h.street), buildingNumber: clean(h.buildingNumber), phone: clean(h.phone),
    organization: clean(h.organization) || undefined, organizationRegNumber: clean(h.organizationRegNumber) || undefined, typeOfId: h.typeOfId || undefined, idNumber: clean(h.idNumber) || undefined,
    nationality: clean(h.nationality) || undefined, directionId,
  };
}

export function validateDocHolder(h: DocHolderInput): string | null {
  for (const [k, label] of [["firstName", "el nombre"], ["lastName", "los apellidos"], ["email", "el correo"], ["phone", "el teléfono"], ["country", "el país"], ["city", "la ciudad"], ["address", "la dirección"], ["zipCode", "el código postal"], ["street", "la calle"], ["buildingNumber", "el número"]] as const) {
    if (!clean(h[k])) return `Falta ${label} del titular.`;
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean(h.email))) return "El correo del titular no es válido.";
  if (!/^\+?\d[\d\s-]{6,18}$/.test(clean(h.phone))) return "El teléfono del titular no es válido.";
  if (!/^[A-Za-z]{2}$/.test(clean(h.country))) return "El país debe ser un código de dos letras.";
  if (h.salutation === "COMPANY" && !clean(h.organization)) return "Indica el nombre de la empresa titular.";
  return null;
}

export class DocumentsService {
  constructor(private readonly d: ZadarmaDeps) {}

  /** Qué exige un destino: lo que dice el proveedor (texto literal) y los límites de subida de Elephant. */
  async requirements(country: string, directionId: string) {
    if (!/^[A-Za-z]{2}$/.test(country) || !/^[\w-]{1,40}$/.test(directionId)) throw new ZadarmaServiceError("invalid_input", "Destino no válido.");
    const rule = countryRule(await this.d.policy(), country.toUpperCase());
    // Donde no se contrata desde Elephant tampoco se pide ni se explica documentación.
    if (!rule.documents) return { required: false, upload: [], specify: [], types: DOC_TYPES, maxBytes: DOC_FILE_LIMIT_BYTES, mimes: DOC_FILE_MIMES };
    const dest = (await this.api((a) => a.destinations(country.toUpperCase(), directionId)))[0];
    if (!dest) throw new ZadarmaServiceError("not_found", "Ese destino no existe.");
    return { required: dest.restrictions.upload.length > 0, upload: dest.restrictions.upload, specify: dest.restrictions.specify, types: DOC_TYPES, maxBytes: DOC_FILE_LIMIT_BYTES, mimes: DOC_FILE_MIMES };
  }

  async list(): Promise<DocGroup[]> { return (await this.d.store.docGroups()).map(sanitizeGroup); }

  async get(id: number): Promise<DocGroup> { return sanitizeGroup(await this.must(id)); }

  async create(directionId: string, holder: DocHolderInput, actor: number | null, country = "ES"): Promise<DocGroup> {
    if (!/^[\w-]{1,40}$/.test(directionId)) throw new ZadarmaServiceError("invalid_input", "Destino no válido.");
    const bad = validateDocHolder(holder);
    if (bad) throw new ZadarmaServiceError("invalid_input", bad);
    await this.requireAccount();
    // La documentación es del país del DESTINO; sin país explícito no se sabe a cuál corresponde y no se recoge.
    await this.assertDocuments(country, directionId);
    assertRealActions(this.d, "El envío de documentación del titular", "documents");
    const { groupId } = await this.api((a) => a.documentGroupCreate(toProviderInput(holder, directionId)));
    const label = (clean(holder.organization) || `${clean(holder.firstName)} ${clean(holder.lastName)}`).slice(0, 160);
    const g = await this.d.store.createDocGroup({ providerGroupId: groupId, directionId, label, createdBy: actor });
    return sanitizeGroup(g);
  }

  /** Corrige los datos del titular (p. ej. tras un rechazo por dirección). Solo mientras el grupo no esté aprobado. */
  async update(id: number, holder: DocHolderInput): Promise<DocGroup> {
    await this.assertDocumentsOpen();
    const g = await this.must(id);
    if (g.state === "approved") throw new ZadarmaServiceError("precondition", "La documentación ya está aprobada y no se puede modificar.");
    const bad = validateDocHolder(holder);
    if (bad) throw new ZadarmaServiceError("invalid_input", bad);
    assertRealActions(this.d, "El envío de documentación del titular", "documents");
    await this.api((a) => a.documentGroupUpdate(g.providerGroupId!, toProviderInput(holder, g.directionId)));
    await this.d.store.updateDocGroup(id, { state: g.files.length ? "incomplete" : "draft", issues: [] });
    return this.get(id);
  }

  /** Sube (o sustituye) un documento. `dataBase64` es el archivo; se valida su tamaño y su contenido real. */
  async upload(id: number, type: DocType, fileName: string, dataBase64: string): Promise<DocGroup> {
    await this.assertDocumentsOpen();
    const g = await this.must(id);
    if (!(DOC_TYPES as readonly string[]).includes(type)) throw new ZadarmaServiceError("invalid_input", "Tipo de documento no válido.");
    if (g.state === "approved") throw new ZadarmaServiceError("precondition", "La documentación ya está aprobada: no hace falta subir más.");
    if (!/^[A-Za-z0-9+/]*={0,2}$/.test(dataBase64)) throw new ZadarmaServiceError("invalid_input", "El archivo no es válido.");
    const data = new Uint8Array(Buffer.from(dataBase64, "base64"));
    if (!data.byteLength) throw new ZadarmaServiceError("invalid_input", "El archivo está vacío.");
    if (data.byteLength > DOC_FILE_LIMIT_BYTES) throw new ZadarmaServiceError("invalid_input", `El archivo no puede superar ${Math.round(DOC_FILE_LIMIT_BYTES / 1024 / 1024)} MB.`);
    const mime = sniffMime(data);
    if (!mime) throw new ZadarmaServiceError("invalid_input", "Solo se admiten imágenes JPG o PNG y archivos PDF.");
    assertRealActions(this.d, "El envío de documentación del titular", "documents");
    const name = fileName.replace(/[^\w.\- ]+/g, "_").slice(0, 120) || "documento";
    await this.api((a) => a.documentUpload(g.providerGroupId!, type, { name, mime, data }));
    await this.d.store.upsertDocFile(id, { type, name, size: data.byteLength });
    // Subir de nuevo tras un rechazo reabre la revisión: el motivo anterior ya no es el estado actual.
    await this.d.store.updateDocGroup(id, { state: "incomplete", issues: g.issues.filter((i) => i.type !== type) });
    return this.refresh(id);
  }

  /** Consulta a Zadarma cómo va la verificación y actualiza el estado del grupo (y con él lo que ve el cliente). */
  async refresh(id: number): Promise<DocGroup> {
    const g = await this.must(id);
    if (g.state === "approved") return sanitizeGroup(g);
    const pg = g.providerGroupId!;
    let state: DocGroupState;
    let issues: DocIssue[];
    try {
      const [files, valid, wrongs] = await this.api((a) => Promise.all([a.documentFiles(pg), a.documentGroupValid(pg, g.directionId), a.documentIssues(pg)]));
      const v: Partial<Record<DocType, boolean>> = {};
      for (const f of files) if ((DOC_TYPES as readonly string[]).includes(f.type)) v[f.type as DocType] = f.verified;
      await this.d.store.setDocFilesVerified(id, v);
      issues = wrongs.map((w) => ({ type: w.type, message: w.message }));
      if (!valid.informationMatch) issues.push({ type: "information", message: "Los datos del titular no cumplen lo que exige este destino." });
      if (!valid.addressMatch && !issues.some((i) => i.type === "address")) issues.push({ type: "address", message: "El domicilio no coincide con el que exige este destino." });
      if (issues.length) state = "rejected";
      else if (valid.documentsVerified && valid.documentsUploaded) state = "approved";
      else if (valid.documentsUploaded) state = "in_review";
      else state = files.length ? "incomplete" : "draft";
    } catch (e) {
      if (e instanceof ZadarmaError) throw new ZadarmaServiceError(e.kind === "timeout" || e.kind === "unavailable" || e.kind === "rate_limit" ? "unavailable" : "precondition", "No se pudo consultar a Zadarma el estado de la documentación. Se mantiene el último estado conocido.");
      throw e;
    }
    await this.d.store.updateDocGroup(id, { state, issues });
    return this.get(id);
  }

  private async must(id: number): Promise<DocGroupRow> {
    const g = await this.d.store.docGroup(id);
    // El almacén es de la empresa en curso: un grupo de otra empresa simplemente no existe aquí.
    if (!g || !g.providerGroupId) throw new ZadarmaServiceError("not_found", "Ese grupo de documentos no es de tu empresa.");
    return g;
  }
  /** El país declarado tiene que admitir documentación y el destino tiene que ser de ese país. */
  private async assertDocuments(country: string, directionId: string) {
    const code = country.toUpperCase();
    const rule = countryRule(await this.d.policy(), code);
    if (!rule.documents) throw new ZadarmaServiceError("forbidden", rule.reason ?? "En este país la documentación no se entrega desde Elephant.");
    if (!(await this.api((a) => a.destinations(code, directionId))).length) throw new ZadarmaServiceError("invalid_input", "Ese destino no pertenece al país indicado.");
  }
  private async assertDocumentsOpen() {
    const p = await this.d.policy();
    if (!p.orderingCountries.some((c) => countryRule(p, c).documents)) throw new ZadarmaServiceError("forbidden", "La documentación del titular no se entrega desde Elephant: se presenta directamente en Zadarma.");
  }
  private async requireAccount() {
    if ((await this.d.store.account()).state !== "active") throw new ZadarmaServiceError("precondition", "Antes hay que activar la cuenta de telefonía de la empresa.");
  }
  private async api<T>(fn: (a: Awaited<ReturnType<ZadarmaDeps["api"]>>) => Promise<T>): Promise<T> {
    try { return await fn(await this.d.api()); } catch (e) {
      if (e instanceof ZadarmaError) {
        if (e.kind === "no_credentials") throw new ZadarmaServiceError("precondition", "La empresa aún no tiene cuenta de telefonía activa.");
        if (e.kind === "bad_request") throw new ZadarmaServiceError("invalid_input", e.providerMessage ? `Zadarma indica: ${e.providerMessage}` : "Zadarma ha rechazado la petición.");
        throw new ZadarmaServiceError("unavailable", "Zadarma no está disponible ahora. Inténtalo de nuevo en unos minutos.");
      }
      throw e;
    }
  }
}
