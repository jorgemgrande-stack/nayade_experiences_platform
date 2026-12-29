/** Router: favoritos del menú del panel (individuales por usuario y empresa). No conceden acceso: el menú los filtra. */
import { z } from "zod";
import { protectedProcedure, router } from "../_core/trpc";
import { legacyDb } from "../_core/legacyDb";
import { isFavoriteHref, MAX_STORED_FAVORITES } from "../../shared/adminFavorites";
import { readFavorites, writeFavorites } from "../navFavorites";

export const navFavoritesRouter = router({
  get: protectedProcedure.query(async ({ ctx }) => ({ hrefs: await readFavorites(legacyDb(), ctx.user.id) })),

  /** Guarda la lista completa (orden incluido) de quien llama. En modo soporte no se escribe. */
  set: protectedProcedure
    .input(z.object({ hrefs: z.array(z.string().refine(isFavoriteHref)).max(MAX_STORED_FAVORITES) }))
    .mutation(async ({ ctx, input }) => {
      if ((ctx.user as { supportGrantId?: unknown }).supportGrantId) return { persisted: false as const };
      return { persisted: await writeFavorites(legacyDb(), ctx.user.id, input.hrefs) };
    }),
});
