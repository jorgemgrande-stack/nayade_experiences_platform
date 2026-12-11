/**
 * «Quitar datos» de WhatsApp: desconecta también en Meta antes de borrar la conexión.
 *
 *  - Solo se desuscribe la app si Meta envía los mensajes de esa cuenta a la dirección de ESTA empresa. Si los envía a
 *    otra (otra empresa de Elephant u otro sistema con la misma app), la cuenta se comparte y su suscripción no se toca.
 *  - Si otro número de la cuenta recibe por su propia dirección, desuscribir lo dejaría sin mensajes: solo se quita la
 *    dirección de esta empresa y la app sigue suscrita.
 *  - Si Meta no confirma la desuscripción, no se borra nada: la clave se conserva para reintentar.
 *  - `force` borra solo en Elephant, a petición expresa (p. ej. si el acceso ya se quitó desde Meta).
 */
import type { WhatsappDisconnectResult } from "../../shared/whatsappCloud";
import { GraphError, WABA_ID_RE, clearAccountCallback, otherNumberHasCallback, subscribedApps, unsubscribeApp, type GraphFetch } from "./graph";

export interface DisconnectDeps {
  /** App de la plataforma («Conectar con Meta»), o null si el servidor no la tiene configurada. */
  platformAppId: string | null;
  fetch: GraphFetch;
  /** Debe lanzar si no se puede leer la bóveda: nunca se da por vacía. */
  credentials: () => Promise<Record<string, string>>;
  webhookUrl: () => string;
  clear: () => Promise<void>;
}

const REMOVE_ACCESS = "Para retirar además el permiso de la app, ve en Meta a Configuración del negocio › Apps conectadas.";
const CHECK_IN_META = "Comprueba en Meta (Configuración del negocio › Apps conectadas) que la app ya no tiene acceso a tu cuenta de WhatsApp Business.";

export async function disconnectWhatsapp(d: DisconnectDeps, o: { force?: boolean } = {}): Promise<WhatsappDisconnectResult> {
  const v = await d.credentials();
  const wabaId = (v.wabaId ?? "").trim();
  const accessToken = (v.accessToken ?? "").trim();
  const done = async (meta: WhatsappDisconnectResult["meta"], message: string, pending: string[] = []): Promise<WhatsappDisconnectResult> => {
    await d.clear();
    return { ok: true, meta, message, pending };
  };

  if (o.force) return done("skipped", "Datos quitados de Elephant. En Meta no se ha cambiado nada.", [CHECK_IN_META]);
  if (!WABA_ID_RE.test(wabaId) || !accessToken) {
    return done("skipped", "Datos quitados de Elephant. No había una conexión completa que desconectar en Meta.", wabaId ? [CHECK_IN_META] : []);
  }

  const c = { wabaId, accessToken };
  const url = d.webhookUrl();
  const platformApp = v.connectionMode === "platform" ? d.platformAppId : null;
  const ours = (a: { appId: string; callbackUrl: string }) => a.callbackUrl === url && (!platformApp || a.appId === platformApp);

  try {
    const apps = await subscribedApps(d.fetch, c);
    if (!apps.some(ours)) {
      const others = platformApp ? apps.filter((a) => a.appId === platformApp) : apps;
      return others.length
        ? await done("shared", "Datos quitados de Elephant. Otra conexión usa esta cuenta de WhatsApp Business, así que su suscripción en Meta no se ha tocado.")
        : await done("already_removed", `WhatsApp desconectado: la app ya no estaba suscrita en Meta. ${REMOVE_ACCESS}`);
    }
    const keepApp = await otherNumberHasCallback(d.fetch, c, { phoneNumberId: (v.phoneNumberId ?? "").trim(), ownUrl: url });
    try {
      await (keepApp ? clearAccountCallback : unsubscribeApp)(d.fetch, c);
    } catch (e) {
      // Una respuesta perdida no significa que Meta no lo haya hecho: manda lo que diga la lista
      if ((await subscribedApps(d.fetch, c)).some(ours)) throw e;
    }
    if ((await subscribedApps(d.fetch, c)).some(ours)) throw new GraphError("unavailable", "Meta sigue mostrando la app suscrita.");
    if (keepApp) return await done("shared", "Datos quitados de Elephant. Otro número de esta cuenta de WhatsApp Business usa la misma app, así que sigue suscrita; Meta ya no envía a Elephant los mensajes de esta conexión.");
  } catch (e) {
    if (!(e instanceof GraphError)) throw e;
    return {
      ok: false,
      meta: "pending",
      message: `No se ha podido desconectar en Meta. ${e.message}${e.kind === "rejected" ? " Si ya quitaste el acceso desde Meta, usa «Quitar solo de Elephant»." : ""}`,
      pending: ["Desuscribir la app de tu cuenta de WhatsApp Business en Meta.", "Quitar los datos de la conexión en Elephant (se conservan para poder reintentar)."],
    };
  }
  return done("unsubscribed", `WhatsApp desconectado: Meta ya no envía mensajes a Elephant. ${REMOVE_ACCESS}`);
}
