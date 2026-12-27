import { getLoginUrl, isLocalAuth } from "@/const";
import { authRetryDelay, isAuthUnavailable } from "@/lib/authAvailability";
import { trpc } from "@/lib/trpc";
import { TRPCClientError } from "@trpc/client";
import { useCallback, useEffect, useMemo } from "react";

type UseAuthOptions = {
  redirectOnUnauthenticated?: boolean;
  redirectPath?: string;
};

export function useAuth(options?: UseAuthOptions) {
  const { redirectOnUnauthenticated = false, redirectPath = getLoginUrl() } =
    options ?? {};
  const utils = trpc.useUtils();

  const meQuery = trpc.auth.me.useQuery(undefined, {
    // Solo se reintenta si no se pudo comprobar la sesión (503); una sesión inválida no se reintenta
    retry: (n, err) => isAuthUnavailable(err) && n < 4,
    retryDelay: (n) => authRetryDelay(n),
    refetchOnWindowFocus: false,
    // Con sesión ya comprobada no se vuelve a preguntar en cada pantalla (cada una monta su AdminLayout); sin dato, siempre se pregunta
    staleTime: (q) => (q.state.data ? 30_000 : 0),
  });
  // No se pudo comprobar la sesión: no es «sin sesión»
  const unavailable = isAuthUnavailable(meQuery.error);

  const logoutMutation = trpc.auth.logout.useMutation({
    onSuccess: () => {
      utils.auth.me.setData(undefined, null);
    },
  });

  const logout = useCallback(async () => {
    if (isLocalAuth()) {
      // Modo local: llamar directamente al endpoint REST de logout
      try {
        await fetch("/api/auth/logout", { method: "POST", credentials: "include" });
      } catch { /* ignorar errores de red */ }
      utils.auth.me.setData(undefined, null);
      await utils.auth.me.invalidate();
      window.location.href = "/login";
      return;
    }
    // Modo Manus OAuth
    try {
      await logoutMutation.mutateAsync();
    } catch (error: unknown) {
      if (
        error instanceof TRPCClientError &&
        error.data?.code === "UNAUTHORIZED"
      ) {
        return;
      }
      throw error;
    } finally {
      utils.auth.me.setData(undefined, null);
      await utils.auth.me.invalidate();
    }
  }, [logoutMutation, utils]);

  const state = useMemo(() => {
    localStorage.setItem(
      "manus-runtime-user-info",
      JSON.stringify(meQuery.data)
    );
    return {
      user: meQuery.data ?? null,
      loading: meQuery.isLoading || logoutMutation.isPending,
      error: meQuery.error ?? logoutMutation.error ?? null,
      isAuthenticated: Boolean(meQuery.data),
    };
  }, [
    meQuery.data,
    meQuery.error,
    meQuery.isLoading,
    logoutMutation.error,
    logoutMutation.isPending,
  ]);

  useEffect(() => {
    if (!redirectOnUnauthenticated) return;
    if (meQuery.isLoading || logoutMutation.isPending) return;
    if (state.user) return;
    if (unavailable) return;
    if (typeof window === "undefined") return;
    if (window.location.pathname === redirectPath) return;

    window.location.href = redirectPath
  }, [
    redirectOnUnauthenticated,
    redirectPath,
    logoutMutation.isPending,
    meQuery.isLoading,
    state.user,
    unavailable,
  ]);

  return {
    ...state,
    reconnecting: unavailable,
    refresh: () => meQuery.refetch(),
    logout,
  };
}
