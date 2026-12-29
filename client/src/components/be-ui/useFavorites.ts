import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { useI18n } from "@/i18n/I18nProvider";
import type { ResolvedSection } from "@shared/adminNav";
import { MAX_VISIBLE_FAVORITES, moveFavorite, toggleFavorite, visibleFavorites } from "@shared/adminFavorites";

/**
 * Favoritos de la persona. El gancho solo lee y guarda; `view` los filtra por el menú que tiene autorizado en este momento
 * (función normal: el marco calcula el menú agrupado después de sus salidas anticipadas).
 */
export function useFavorites(enabled: boolean) {
  const { t } = useI18n();
  const utils = trpc.useUtils();
  const query = trpc.navFavorites.get.useQuery(undefined, { enabled, staleTime: Infinity, retry: false, refetchOnWindowFocus: false });
  const failed = () => {
    toast.error(t("be.favorites.saveError"));
    void utils.navFavorites.get.invalidate();
  };
  const save = trpc.navFavorites.set.useMutation({ onSuccess: (r) => { if (!r.persisted) failed(); }, onError: failed });
  const stored = query.data?.hrefs ?? [];
  const store = (hrefs: string[]) => {
    utils.navFavorites.get.setData(undefined, { hrefs });
    save.mutate({ hrefs });
  };
  const view = (sections: readonly ResolvedSection[]) => {
    const items = visibleFavorites(stored, sections);
    return {
    /** Sin lista leída no se puede guardar sin pisar la que haya. */
    ready: enabled && query.isSuccess,
    items,
    has: (href: string) => stored.includes(href),
    toggle: (href: string) => {
      const next = toggleFavorite(stored, href, items.length);
      if (next) store(next);
      else toast.info(t("be.favorites.full", { max: MAX_VISIBLE_FAVORITES }));
    },
    move: (href: string, delta: -1 | 1) => store(moveFavorite(stored, href, delta, items.map((i) => i.href))),
    remove: (href: string) => store(stored.filter((h) => h !== href)),
    };
  };
  return { view };
}
