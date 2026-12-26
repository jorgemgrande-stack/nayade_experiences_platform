/** Ensamblado en producción: cliente HTTP real, DNS real y bandera ES_KNOWLEDGE_WEB_IMPORT (apagada por defecto). */
import { TenantDbKnowledgeStore } from "../../store";
import { dnsResolver, NodeHttpClient } from "./fetcher";
import { webImportEnabled } from "./flag";
import { WebExternaService, type WebDeps } from "./service";
import { TenantDbWebStateStore } from "./stateStore";

let svc: WebExternaService | null = null;
let override: Partial<WebDeps> | null = null;

export function webExternaService(): WebExternaService {
  if (svc) return svc;
  return (svc = new WebExternaService({
    http: new NodeHttpClient(), resolve: dnsResolver, store: new TenantDbKnowledgeStore(), state: new TenantDbWebStateStore(), enabled: () => webImportEnabled(), ...override,
  }));
}

/** Solo para pruebas: sustituye cliente HTTP, DNS, bandera o reloj. Sin argumento restaura el ensamblado real. */
export function setWebExternaDepsForTests(d: Partial<WebDeps> | null): void { override = d; svc = null; }
