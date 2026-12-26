/** Bandera de la importación web: APAGADA por defecto. Sin ella no se hace ninguna petición de red (ni previsualización). */
export const WEB_IMPORT_ENV = "ES_KNOWLEDGE_WEB_IMPORT";
export const webImportEnabled = (env: Record<string, string | undefined> = process.env): boolean => ["on", "1", "true"].includes((env[WEB_IMPORT_ENV] ?? "").trim().toLowerCase());
