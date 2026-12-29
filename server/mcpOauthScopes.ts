/** ES-049: scopes de la conexión de agentes (sin dependencias: lo usa también la vía de cookie del endpoint MCP). */
export const SCOPES = ["studio:read", "studio:edit", "studio:publish", "studio:admin"] as const;
export type McpScope = (typeof SCOPES)[number];
/** Por defecto se pide y se propone solo lectura y edición. */
export const DEFAULT_SCOPES: readonly McpScope[] = ["studio:read", "studio:edit"];
