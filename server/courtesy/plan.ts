import type { CapabilityGrant } from "../_core/capabilities/model";
import { licenceSummary } from "../planSeats";

/** Plan base que la empresa tiene vivo (contratado o concedido), o null. */
export function planOfGrants(grants: CapabilityGrant[], now: number): string | null {
  const s = licenceSummary(grants, now);
  return s.plan && !s.readOnly ? s.plan : null;
}
