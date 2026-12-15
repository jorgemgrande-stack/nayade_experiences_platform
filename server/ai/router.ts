/** Consumo de créditos de IA de la empresa, para mostrarlo en el panel. Solo lectura. */
import { router, staffProcedure } from "../_core/trpc";
import { aiCreditStatus } from "./credits";

export const aiCreditsRouter = router({
  status: staffProcedure.query(() => aiCreditStatus()),
});
