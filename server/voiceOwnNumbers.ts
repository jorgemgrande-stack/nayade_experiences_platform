/**
 * Números propios de la empresa (Elephant Phone, solo lectura) para no confundirlos con el número de un cliente.
 * Cerrado ante fallos: si no se pueden consultar, el número entrante NO se guarda como contacto.
 */
import { customerNumber } from "../shared/receptionAi";

/** Lista de números propios; [] si la empresa no tiene telefonía instalada; null si no se puede saber. */
export async function ownNumbersOrNull(): Promise<string[] | null> {
  try {
    const { TenantDbZadarmaStore } = await import("./zadarma/store");
    return (await new TenantDbZadarmaStore().numbers()).map((n) => n.e164);
  } catch (e) {
    return (e as Error)?.name === "ZadarmaNotInstalled" ? [] : null;
  }
}

/** Número del cliente a partir del que llega en la llamada; null si es propio, oculto o no se puede comprobar. */
export const callerNumber = (raw: unknown, own: ReadonlyArray<string> | null): string | null => (own === null ? null : customerNumber(raw, own));
