/**
 * Elephant Academy · implementación de los puertos por el Core (capa A, paso R2). Cada método DELEGA en la función actual, con
 * los mismos argumentos y sin lógica propia. Todavía no lo usa nadie: no cambia ningún comportamiento.
 * Vive junto al Core (no es parte de Academy).
 */
import { resolveSessionUser } from "../_core/expressAuth";
import { ensureAccount } from "../communitiesDb";
import { hasLearningManage, learningLicenseAllowsWrite } from "../learningAccess";
import { learningLicensed } from "../learningLicense";
import { learningStorageLimit } from "../_core/files/limits";
import { fileService } from "../_core/files/service";
import { getDb } from "../db";
import { peekTenantContext } from "../_core/tenant";
import { appendOrderLogEntries } from "../shopOrdersDb";
import { linkSupplementEnrollment, markOrderSupplementsRefunded, markSupplementRefunded, paidOrderSupplements } from "../orderSupplements";
import { sendEmail } from "../mailer";
import { companyName } from "../tenantBrand";
import { publicBaseUrl } from "../_core/productIdentity";
import { resolveBuyerLocale } from "../checkoutExtrasDb";
import { fillUiText, siteUiText } from "../../shared/siteUiText";
import { getSystemSetting } from "../config";
import { scheduleTenantInterval } from "../_core/tenantRegistry/scheduler";
import { meter } from "../_core/metering";
import { opsLog } from "../_core/ops/log";
import type { AcademyPorts } from "./ports";

export function coreAcademyPorts(): AcademyPorts {
  return {
    identity: {
      sessionUser: (req) => resolveSessionUser(req),
      ensureAccount: (name, email) => ensureAccount(name, email),
    },
    permissions: { hasManage: (user) => hasLearningManage(user) },
    plan: {
      tenantId: () => peekTenantContext()?.tenantId ?? null,
      licensed: () => learningLicensed(),
      writeAllowed: () => learningLicenseAllowsWrite(),
      storageLimit: () => learningStorageLimit(),
      db: () => getDb(),
    },
    orders: {
      appendOrderLog: (merchantOrder, entries) => appendOrderLogEntries(merchantOrder, entries),
      paidSupplements: (merchantOrder) => paidOrderSupplements(merchantOrder),
      linkSupplementEnrollment: (lineId, enrollmentId) => linkSupplementEnrollment(lineId, enrollmentId),
      markSupplementRefunded: (merchantOrder, group, reason) => markSupplementRefunded(merchantOrder, group, reason),
      markOrderSupplementsRefunded: (merchantOrder, reason) => markOrderSupplementsRefunded(merchantOrder, reason),
    },
    storage: {
      putFile: (input) => fileService().putFile(input),
      find: (objectId) => fileService().find(objectId),
      read: (objectId) => fileService().read(objectId),
      openStream: (objectId) => fileService().openStream(objectId),
      presign: async (storageKey, ttlSeconds, o) => {
        const backend = fileService().storage;
        return backend.presign ? backend.presign(storageKey, ttlSeconds, o) : null;
      },
      deliveryMode: () => (process.env.STORAGE_PRIVATE_DELIVERY === "redirect" ? "redirect" : "stream"),
      usedBytes: async () => Number((await fileService().meta.usedBytes?.("learning")) ?? 0),
    },
    mail: {
      send: (params) => sendEmail(params),
      brand: () => ({ company: companyName(), baseUrl: publicBaseUrl() }),
      buyerLocale: (changesLog) => resolveBuyerLocale(changesLog),
    },
    i18n: { texts: (locale) => siteUiText(locale), fill: (template, vars) => fillUiText(template, vars) },
    settings: { get: (key, fallback) => getSystemSetting(key, fallback) },
    scheduler: { everyPerTenant: (job, intervalMs, firstDelayMs, handler) => scheduleTenantInterval(job, intervalMs, firstDelayMs, handler) },
    erm: { meter: (metric, quantity, unit, meta) => meter(metric, quantity, unit, meta) },
    audit: { log: (level, event, data) => opsLog(level, "Learning", event, data) },
  };
}
