/**
 * Enlaces de los bloques que apuntan a una dirección antigua. Al cambiar la dirección de una página se guarda un 301,
 * pero los botones de la web navegan sin pasar por el servidor y acababan en «no encontrada». Al SERVIR los bloques,
 * esos enlaces se sustituyen por el destino de su redirección (el contenido guardado no se toca). Mismo criterio que
 * el servidor: solo si la dirección antigua da 404.
 */
import { rewriteBlockHrefs } from "../shared/i18n";

export interface RenamedLinkDeps {
  /** Redirección activa de la empresa para esa ruta, o null. */
  redirect(pathname: string, search: string): Promise<{ to: string } | null>;
  /** ¿La ruta existe tal cual en la web? Entonces la redirección no actúa. */
  exists(pathname: string): Promise<boolean>;
}

/** Enlace a una página de un solo tramo, con o sin consulta o ancla: «/kurs», «/kurs?x=1#y». */
const PAGE_LINK = /^(\/[^/?#]+)\/?(\?[^#]*)?(#.*)?$/;

export async function followRenamedLinksWith<T>(blocks: T, deps: RenamedLinkDeps): Promise<T> {
  const links = new Set<string>();
  rewriteBlockHrefs(blocks, (h) => { if (PAGE_LINK.test(h)) links.add(h); return h; });
  const target = new Map<string, string>();
  for (const href of Array.from(links)) {
    const [, path, search = "", hash = ""] = PAGE_LINK.exec(href)!;
    const hit = await deps.redirect(path, search);
    if (!hit || (await deps.exists(path))) continue;
    target.set(href, hit.to.includes("#") ? hit.to : `${hit.to}${hash}`);
  }
  return target.size ? rewriteBlockHrefs(blocks, (h) => target.get(h) ?? h) : blocks;
}

/** Con las redirecciones y las rutas de la empresa en curso. Nunca rompe la página: ante cualquier fallo, sin cambios. */
export async function followRenamedLinks<T>(blocks: T): Promise<T> {
  try {
    const { resolveTenantRedirect } = await import("./redirectsDb");
    const { defaultPublicRouteDeps, resolvePublicRoute } = await import("./_core/publicRoutes");
    const { isMultiTenant } = await import("./_core/tenant");
    const routes = defaultPublicRouteDeps(isMultiTenant());
    return await followRenamedLinksWith(blocks, {
      redirect: (path, search) => resolveTenantRedirect(path, search, { count: false }),
      exists: async (path) => (await resolvePublicRoute(path, routes)).status !== 404,
    });
  } catch (e) {
    console.warn("[redirects] no se pudieron actualizar los enlaces de la página:", (e as Error).message);
    return blocks;
  }
}
