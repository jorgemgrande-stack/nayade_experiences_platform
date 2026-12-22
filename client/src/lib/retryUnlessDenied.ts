const DENIED = new Set(["FORBIDDEN", "UNAUTHORIZED", "NOT_FOUND"]);

/** Código tRPC del error: `TRPCClientError.data.code`; sin `data` (red caída, error genérico) devuelve undefined. */
function trpcCode(error: unknown): string | undefined {
  const code = (error as { data?: { code?: unknown } } | null | undefined)?.data?.code;
  return typeof code === "string" ? code : undefined;
}

/** No reintentar lo que el servidor deniega por permiso o sesión: el error se muestra al instante. */
export function retryUnlessDenied(failureCount: number, error: unknown): boolean {
  const code = trpcCode(error);
  if (code && DENIED.has(code)) return false;
  return failureCount < 3; // mismo valor que el predeterminado de TanStack
}
