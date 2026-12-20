/**
 * CAP-07 · Dependencias reales del registro para la empresa en curso (BD de la empresa, secretos de enlaces de la instalación).
 * Sin aviso de baja por correo: de momento nadie recibe ningún mensaje.
 */
import { getDb } from "../db";
import { getTenantIdOrDefault } from "../_core/tenant";
import { publicBaseUrl } from "../_core/productIdentity";
import { unsubscribeSecrets } from "../newsletter/runtime";
import { ConsentRegistry } from "./service";
import { mysqlConsentStore } from "./store";

const store = mysqlConsentStore(getDb as never);

export function consentRegistry(): ConsentRegistry {
  return new ConsentRegistry({ store, tenantId: getTenantIdOrDefault(), now: () => Date.now(), secrets: unsubscribeSecrets, baseUrl: publicBaseUrl });
}
