import type { OrderNotifier } from "../orchestrator/service";
import type { CourtesyService } from "./service";

/** Al activarse un pedido con el PAGO confirmado, la concesión sin cargo del mismo producto queda sustituida. */
export function withCourtesyOrders(notify: OrderNotifier | undefined, ref: { service?: Pick<CourtesyService, "supersedeBySubscription"> }): OrderNotifier {
  return async (e) => {
    const jobs: Array<Promise<unknown>> = [];
    if (e.action === "activate" && ref.service && e.order.subscriptionId && e.order.confirmation?.kind === "payment") jobs.push(ref.service.supersedeBySubscription(e.order.subscriptionId));
    if (notify) jobs.push(notify(e));
    const out = await Promise.allSettled(jobs);
    const failed = out.find((r): r is PromiseRejectedResult => r.status === "rejected");
    if (failed) throw failed.reason;
  };
}
