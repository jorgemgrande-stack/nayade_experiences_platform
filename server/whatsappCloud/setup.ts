/**
 * Asistente de conexión de WhatsApp Business: qué está verificado y qué falta, paso a paso. El estado se calcula cada
 * vez con lo que hay (bóveda de la empresa, Meta en solo lectura y mensajes ya recibidos), así que retomar una conexión
 * a medias no obliga a repetir nada: lo que ya está hecho sale como verificado.
 *
 * La única escritura en Meta es suscribir la app a la cuenta de WhatsApp Business con la dirección de la empresa
 * (`subscribe`), y solo si el número y las claves del webhook ya están verificados.
 */
import type { SetupReport, SetupStep, SetupStepKey } from "../../shared/whatsappCloud";
import { usableWebhookSecret } from "../_core/webhookSecret";
import { GraphError, accountHasPhone, subscribeApp, subscribedCallbacks, usableCredentials, verifyConnection, type GraphFetch } from "./graph";
import type { WhatsappActivity } from "./store";

export interface SetupDeps {
  credentials: () => Promise<Record<string, string>>;
  fetch: GraphFetch;
  webhookUrl: () => string;
  activity: (phoneNumberId: string) => Promise<WhatsappActivity>;
}

const TITLES: Record<SetupStepKey, string> = {
  account: "Datos de tu cuenta de WhatsApp Business",
  webhook: "Claves para recibir mensajes",
  number: "Número comprobado en Meta",
  subscription: "Meta envía los mensajes a tu empresa",
  inbound: "Primer mensaje recibido",
  outbound: "Primera respuesta entregada",
};

const step = (key: SetupStepKey, state: SetupStep["state"], detail: string, fix: string | null = null): SetupStep => ({ key, title: TITLES[key], state, detail, fix });
const SAVE_IN = "Configuración › Integraciones › WhatsApp Business";
const message = (e: unknown) => (e instanceof GraphError ? e.message : "No se ha podido consultar a Meta.");
/** Qué hacer cuando Meta no deja leer o suscribir. */
const metaFix = (e: unknown) =>
  e instanceof GraphError && e.kind === "unavailable"
    ? "Meta no responde ahora. Pulsa «Comprobar la conexión» en unos minutos: lo ya verificado se conserva."
    : `En Meta Business, genera una clave de un usuario del sistema con los permisos whatsapp_business_management y whatsapp_business_messaging y acceso a esta cuenta; guárdala en ${SAVE_IN} y pulsa «Comprobar la conexión». No hace falta repetir los demás pasos.`;

export async function connectionSetup(d: SetupDeps, o: { subscribe?: boolean } = {}): Promise<SetupReport> {
  const v = await d.credentials();
  const url = d.webhookUrl();
  const c = usableCredentials(v);
  const has = (k: string) => !!(v[k] ?? "").trim();
  const steps: SetupStep[] = [];

  const missingAccount = [
    !has("phoneNumberId") && "el identificador del número",
    !has("wabaId") && "el identificador de la cuenta de WhatsApp Business",
    !has("accessToken") && "la clave de acceso del usuario del sistema",
  ].filter(Boolean) as string[];
  steps.push(
    c
      ? step("account", "ok", "Identificadores y clave de acceso guardados cifrados.")
      : step("account", "pending", missingAccount.length ? `Falta ${missingAccount.join(", ")}.` : "Algún identificador no tiene el formato de Meta (solo cifras).", `Cópialos de tu app de Meta (WhatsApp › Configuración de la API) y guárdalos en ${SAVE_IN}.`),
  );

  const webhookOk = has("appSecret") && !!usableWebhookSecret(v.verifyToken);
  steps.push(
    webhookOk
      ? step("webhook", "ok", "Clave secreta de la app y clave de verificación guardadas.")
      : step("webhook", "pending", [!has("appSecret") && "Falta la clave secreta de tu app.", !usableWebhookSecret(v.verifyToken) && "Falta la clave de verificación de mensajes (al menos 24 caracteres)."].filter(Boolean).join(" "), `La clave secreta está en tu app de Meta (Configuración › Básica). La de verificación la eliges tú. Guárdalas en ${SAVE_IN}.`),
  );

  let numberOk = false;
  if (!c) steps.push(step("number", "blocked", "Se comprueba cuando estén los datos de la cuenta."));
  else {
    try {
      const info = await verifyConnection(d.fetch, c);
      if (await accountHasPhone(d.fetch, c)) {
        numberOk = true;
        steps.push(step("number", "ok", [info.displayPhoneNumber, info.verifiedName, info.accountName].filter(Boolean).join(" · ") || "Meta reconoce el número."));
      } else steps.push(step("number", "error", "El número existe, pero no pertenece a esa cuenta de WhatsApp Business.", `Revisa los dos identificadores en tu app de Meta y corrígelos en ${SAVE_IN}.`));
    } catch (e) {
      steps.push(step("number", "error", message(e), metaFix(e)));
    }
  }

  const activity = c ? await d.activity(c.phoneNumberId) : { lastInboundAt: null, lastDeliveredAt: null, lastReadAt: null };
  const manual = `Como alternativa, en tu app de Meta (WhatsApp › Configuración) escribe la dirección ${url} y tu clave de verificación, y suscríbete al campo «messages».`;

  if (!c || !numberOk || !webhookOk) steps.push(step("subscription", "blocked", "Se hace cuando estén verificados el número y las claves para recibir."));
  else {
    try {
      let callbacks = await subscribedCallbacks(d.fetch, c);
      let subscribedNow = false;
      if (o.subscribe && !callbacks.includes(url)) {
        await subscribeApp(d.fetch, c, { callbackUrl: url, verifyToken: v.verifyToken.trim() });
        callbacks = await subscribedCallbacks(d.fetch, c);
        subscribedNow = true;
      }
      if (callbacks.includes(url)) steps.push(step("subscription", "ok", subscribedNow ? "App suscrita ahora a tu cuenta, con la dirección de tu empresa." : "Tu app está suscrita a la cuenta con la dirección de tu empresa."));
      else if (activity.lastInboundAt) steps.push(step("subscription", "ok", "Ya están llegando mensajes de Meta."));
      else if (callbacks.length) steps.push(step("subscription", "pending", "Hay una app suscrita a tu cuenta, pero no consta que envíe los mensajes a la dirección de tu empresa.", `Pulsa «Suscribir la app». ${manual}`));
      else steps.push(step("subscription", "pending", "Ninguna app está suscrita a tu cuenta: los mensajes no llegarán.", `Pulsa «Suscribir la app». ${manual}`));
    } catch (e) {
      steps.push(step("subscription", "error", message(e), `Comprueba que en tu app de Meta está activado el webhook de WhatsApp con el campo «messages» y pulsa «Suscribir la app» otra vez. ${manual}`));
    }
  }

  steps.push(
    activity.lastInboundAt
      ? step("inbound", "ok", "Tu empresa ya ha recibido mensajes en este número.")
      : step("inbound", "pending", "Aún no ha llegado ningún mensaje.", "Escribe «hola» a tu número desde un móvil y pulsa «Comprobar la conexión». Con un número de prueba de Meta, ese móvil debe estar en su lista de destinatarios."),
  );
  steps.push(
    activity.lastDeliveredAt
      ? step("outbound", "ok", activity.lastReadAt ? "Meta ha confirmado la entrega y la lectura." : "Meta ha confirmado la entrega.")
      : step("outbound", "pending", "Aún no consta ninguna respuesta entregada.", "Abre la conversación en la Bandeja, responde y comprueba que el mensaje pasa a «Entregado»."),
  );

  return { steps, ready: steps.slice(0, 4).every((s) => s.state === "ok"), webhookUrl: url, canSubscribe: !!c && numberOk && webhookOk };
}
