/**
 * Componente en un trozo aparte que se puede pedir antes de necesitarlo. Ya cargado, se pinta de forma síncrona (sin
 * pasar por Suspense, sin parpadeo); sin cargar, muestra `fallback`. Un trozo que ya no existe tras publicar lo recoge
 * `staleBuildReload` (vite:preloadError), como en las páginas.
 */
import { lazy, Suspense, useEffect, useState, type ComponentType, type ReactNode } from "react";

export function preloadable<P extends object>(loader: () => Promise<ComponentType<P>>, fallback: ReactNode = null) {
  let loaded: ComponentType<P> | null = null;
  let pending: Promise<ComponentType<P>> | null = null;
  const load = () =>
    (pending ??= loader().then(
      (c) => (loaded = c),
      (error) => {
        pending = null;
        throw error;
      },
    ));
  const Lazy = lazy(() => load().then((c) => ({ default: c })));
  function Preloadable(props: P) {
    // Se fija al montar: cambiar de tipo a mitad remontaría el contenido
    const [Component] = useState<ComponentType<P>>(() => loaded ?? (Lazy as unknown as ComponentType<P>));
    return (
      <Suspense fallback={fallback}>
        <Component {...props} />
      </Suspense>
    );
  }
  /** Para que una pantalla siga en su estado «cargando» hasta que el trozo esté: `false` mientras falta. */
  function useReady(needed: boolean): boolean {
    const [failed, setFailed] = useState(false);
    const [, setTick] = useState(0);
    useEffect(() => {
      if (!needed || loaded) return;
      let alive = true;
      // Si falla, se deja pasar: el propio componente lanza el error y lo recoge ErrorBoundary con su «Reintentar»
      void load().then(
        () => alive && setTick((n) => n + 1),
        () => alive && setFailed(true),
      );
      return () => {
        alive = false;
      };
    }, [needed]);
    return !needed || failed || !!loaded;
  }
  return Object.assign(Preloadable, { preload: () => load().then(() => {}, () => {}), useReady });
}
