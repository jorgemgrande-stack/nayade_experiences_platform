import { trpc } from "@/lib/trpc";
import { UNAUTHED_ERR_MSG } from '@shared/const';
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { httpBatchLink, httpLink, splitLink, TRPCClientError } from "@trpc/client";
import { unbatchedTrpcPath } from "@shared/employeePortal";
import { isTenantSite } from "@/lib/tenantSite";
import { notifyIfReadOnlyBlocked } from "@/lib/readOnlyBlock";
import { createRoot } from "react-dom/client";
import superjson from "superjson";
import App from "./App";
import { PageBlocksView } from "./components/TenantTheme";
import { preloadStoredLocale } from "./i18n/catalog";
import { isPanelPath } from "@shared/siteAppearance";
import { CartProvider } from "./contexts/CartContext";
import { getLoginUrl } from "./const";
import "./index.css";
import { installStaleBuildReload } from "@/lib/staleBuildReload";
import { authRetryDelay, checkIdentityOnce, isAuthUnavailable, queryRetry, queryRetryDelay, setReconnecting } from "@/lib/authAvailability";
import { AuthReconnectBanner } from "@/components/auth/AuthReconnectBanner";

// Pantalla abierta durante un despliegue: si falta una página de la versión anterior, recarga una vez
installStaleBuildReload(window);

// 503 «no se pudo comprobar la sesión»: las lecturas reintentan con espera progresiva (máx. 4); las escrituras nunca se repiten solas
const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: queryRetry, retryDelay: queryRetryDelay } },
});

let loginRedirectStarted = false;
let recheckAttempts = 0;

/**
 * Un 401 de una petición suelta no expulsa a nadie: se revalida la identidad UNA vez (compartida entre todas las
 * peticiones que fallan a la vez) y solo si el servidor confirma que no hay sesión se va al inicio de sesión.
 * Si no puede confirmarlo (503, red, 5xx) se conserva la sesión, se muestra «reconectando» y se reintenta con espera progresiva.
 */
const redirectToLoginIfUnauthorized = (error: unknown) => {
  if (!(error instanceof TRPCClientError)) return;
  if (typeof window === "undefined") return;
  if (isAuthUnavailable(error)) {
    setReconnecting(true);
    return;
  }
  if (error.message !== UNAUTHED_ERR_MSG) return;
  if (loginRedirectStarted) return;
  void confirmThenRedirect();
};

async function confirmThenRedirect(): Promise<void> {
  const state = await checkIdentityOnce();
  if (state === "invalid") {
    loginRedirectStarted = true;
    window.location.href = getLoginUrl();
    return;
  }
  if (state === "valid") {
    // La sesión sigue vigente: el 401 fue puntual; se refrescan los datos una vez
    setReconnecting(false);
    recheckAttempts = 0;
    void queryClient.invalidateQueries();
    return;
  }
  // No se pudo confirmar: sin expulsar, con reintentos limitados
  setReconnecting(true);
  if (recheckAttempts < 5) {
    const delay = authRetryDelay(recheckAttempts++);
    window.setTimeout(() => void confirmThenRedirect(), delay);
  }
}

queryClient.getQueryCache().subscribe(event => {
  if (event.type === "updated" && event.action.type === "error") {
    const error = event.query.state.error;
    redirectToLoginIfUnauthorized(error);
    console.error("[API Query Error]", error);
  }
  // Cualquier lectura correcta indica que la comprobación de sesión vuelve a funcionar
  if (event.type === "updated" && event.action.type === "success") setReconnecting(false);
});

queryClient.getMutationCache().subscribe(event => {
  if (event.type === "updated" && event.action.type === "error") {
    const error = event.mutation.state.error;
    redirectToLoginIfUnauthorized(error);
    // Crear, editar o guardar con el panel en consulta: un único aviso con la acción de reactivar
    notifyIfReadOnlyBlocked(error);
    console.error("[API Mutation Error]", error);
  }
});

const linkOptions = {
  url: "/api/trpc",
  transformer: superjson,
  fetch(input: RequestInfo | URL, init?: RequestInit) {
    return globalThis.fetch(input, {
      ...(init ?? {}),
      credentials: "include",
    });
  },
};

// Web de una empresa (multiempresa): consultas sueltas. Las licencias y los módulos se comprueban por petición HTTP, y
// en una petición agrupada bastaba una consulta no contratada para tumbar también las públicas (tema, menú, página)
const trpcClient = trpc.createClient({
  links: isTenantSite()
    ? [httpLink(linkOptions)]
    : [
        // Portal del empleado: también sueltas (sin Elephant People, «Mis clases» de Ski Net no cae con el 403 de Personal)
        splitLink({ condition: () => unbatchedTrpcPath(window.location.pathname), true: httpLink(linkOptions), false: httpBatchLink(linkOptions) }),
      ],
});

// En paralelo con las primeras consultas, sin retrasar el primer pintado: en la web, los bloques de sus páginas; en el
// panel, el diccionario del idioma elegido en este navegador (si no es el español, que va en la entrada)
if (isPanelPath(window.location.pathname)) preloadStoredLocale();
else void PageBlocksView.preload();

createRoot(document.getElementById("root")!).render(
  <trpc.Provider client={trpcClient} queryClient={queryClient}>
    <QueryClientProvider client={queryClient}>
      <CartProvider>
        <App />
        <AuthReconnectBanner />
      </CartProvider>
    </QueryClientProvider>
  </trpc.Provider>
);
