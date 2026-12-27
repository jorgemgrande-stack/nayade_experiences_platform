/**
 * Revisión del catálogo del 28/12/2026 — textos persistidos de las fichas de Elephant Connect (pack), Elephant Voice y
 * Elephant Reception AI, alineados con la fuente comercial (shared/connectComms.ts).
 *
 * Por qué: tras #1816 el pack es de contratación asistida, pero su ficha persistida aún decía «Próximamente», «Todavía no se
 * puede contratar» y ofrecía «Me interesa»; la ficha de Voice seguía contando una centralita con IA de VAPI («Llamadas IA») y
 * la FAQ de Reception AI llamaba «Paquete Communications» al pack.
 *
 * Solo textos de ficha (campos commercial): ni estado, ni precios, ni licencias, ni Stripe, ni contratos. Cada campo solo
 * cambia desde el valor que tiene hoy publicado (instantánea de la proyección pública del 27/12/2026); cualquier edición
 * posterior hecha en el CRM se respeta (conflicto, sin cambios). Una revisión por producto: un conflicto no bloquea a los demás.
 * Reversión: restaurar la versión anterior de la ficha desde el CRM. Simulación previa obligatoria.
 */
import { COMMS_CONTENT, PACK_CONTENT, PACK_KEY, RECEPTION_KEY, VOICE_KEY } from "../../shared/connectComms";
import type { ListingChange } from "./review20261108fichas";

export const REVIEW_ID_2026_12_28_TEXTOS_PACK = "revision-catalogo-2026-12-28-textos-pack";
export const REVIEW_ID_2026_12_28_TEXTOS_VOICE = "revision-catalogo-2026-12-28-textos-voice";
export const REVIEW_ID_2026_12_28_TEXTOS_RECEPTION = "revision-catalogo-2026-12-28-textos-reception";
export const REVIEW_ID_2026_12_28_TEXTOS_VOICE_BENEFICIOS = "revision-catalogo-2026-12-28-textos-voice-beneficios";

/** Valores publicados de partida (proyección pública del catálogo, 27/12/2026). */
const FROM = {"pack":{"headline":"Toda tu atención al cliente con IA.","valueProposition":"Próximamente: WhatsApp, voz y recepcionista virtual con IA en un solo paquete, con descuento frente a las extensiones sueltas.","longDescription":"WhatsApp AI, Voice y Reception AI juntos.","problem":"Atender a los clientes por todos los canales con IA.","forWho":"Negocios con mucha atención por teléfono y WhatsApp.","benefits":["Descuento frente a las extensiones sueltas"],"excludes":["Consumos de telefonía, mensajería e IA"],"integrations":["Las de sus componentes"],"capacityRules":["Por empresa","Sustituye a sus componentes","Solo contratable entero cuando lo estén sus tres componentes"],"faq":[{"a":"Elephant WhatsApp AI, Elephant Voice y Elephant Reception AI.","q":"¿Qué incluirá?"},{"a":"Todavía no: solo se podrá contratar entero cuando lo estén sus tres componentes. Elephant Voice ya se puede solicitar por separado.","q":"¿Puedo contratarlo ya?"},{"a":"No. Telefonía, mensajería e IA se facturarán aparte.","q":"¿Los consumos estarán incluidos?"},{"a":"Sí, cuando la ficha muestra el botón «Me interesa»: tu solicitud llega a nuestro equipo.","q":"¿Puedo dejar mi interés?"}],"terms":{"activation":"Todavía no se puede contratar: solo se podrá contratar entero cuando lo estén sus tres componentes."}},"reception":{"faq":[{"a":"Es una implantación acompañada: envías la solicitud desde el panel y nuestro equipo la activa contigo. Enviar la solicitud no activa ni cobra nada por sí solo.","q":"¿Cómo se pone en marcha?"},{"a":"No. La telefonía y la IA de las llamadas las factura Vapi a tu empresa; el consumo de IA del chat se factura aparte según uso.","q":"¿La telefonía y la IA están incluidas?"},{"a":"Una cuenta de Vapi con su clave de acceso y una clave de verificación, y un número de teléfono en Vapi para las llamadas. El chat de la web solo necesita poner su enlace.","q":"¿Qué necesito?"},{"a":"Sí, del Paquete Communications, junto con Elephant WhatsApp AI y Elephant Voice.","q":"¿Forma parte de algún paquete?"}]},"voice":{"headline":"Tu centralita con IA.","valueProposition":"Un asistente de voz con IA atiende a tus clientes por teléfono y tu equipo encuentra cada llamada en el panel, lista para revisarla o convertirla en una oportunidad comercial.","longDescription":"Centralita y llamadas con IA.","problem":"Las llamadas perdidas son ventas perdidas.","forWho":"Empresas que reciben llamadas de clientes.","howItWorks":[{"text":"La solicitas desde el panel y nuestro equipo prepara la implantación contigo.","title":"Solicitud"},{"text":"Introduces las credenciales de tu cuenta de VAPI en la configuración de integraciones.","title":"Tu cuenta de VAPI"},{"text":"Las llamadas que atiende el asistente se sincronizan y aparecen en «Llamadas IA».","title":"Llamadas en el panel"},{"text":"Tu equipo revisa cada llamada y, si es una oportunidad, crea el contacto comercial en el CRM.","title":"Seguimiento"}],"excludes":["Minutos de telefonía e IA de voz (cuenta propia del proveedor)"],"coreIntegration":["Entrada «Llamadas IA» en «Módulos contratados» del panel, para el equipo comercial","Una llamada puede crear un contacto comercial en el CRM de Elephant Core","Credenciales de VAPI propias de tu empresa, en la configuración de integraciones","Las llamadas aparecen en el seguimiento comercial cuando la extensión está activa","El acceso lo protege en el servidor la licencia de Voice"],"faq":[{"a":"Es una implantación acompañada: envías la solicitud desde el panel y nuestro equipo la activa contigo. Enviar la solicitud no activa ni cobra nada por sí solo.","q":"¿Cómo se pone en marcha?"},{"a":"Una cuenta propia del proveedor de voz (VAPI). Las credenciales son de tu empresa.","q":"¿Qué necesito para usarlo?"},{"a":"No. Los minutos de telefonía y el consumo de IA se facturan aparte según uso.","q":"¿Los minutos y la IA están incluidos?"},{"a":"Por empresa.","q":"¿Se paga por empresa o por usuario?"},{"a":"No. Los importes del catálogo son sin IVA; el 21 % se añade aparte.","q":"¿El precio incluye IVA?"}],"terms":{"activation":"Implantación acompañada: la solicitas desde el panel y nuestro equipo la activa y la pone en marcha contigo."}}} as const;

const faq = (c: { faq: Array<{ q: string; a: string }> }) => c.faq.map((f) => ({ q: f.q, a: f.a }));
const steps = (c: { howItWorks: Array<{ title: string; text: string }> }) => c.howItWorks.map((s) => ({ title: s.title, text: s.text }));
const pack = PACK_CONTENT;
/** La ficha persistida admite 10 preguntas como máximo (el panel muestra todas las de la fuente comercial): se publican las diez que más se consultan. */
const PACK_FAQ_PERSISTIDA = ["¿Qué incluye Elephant Connect?", "¿Cuánto ahorro frente a contratarlos por separado?", "¿Puedo contratar los productos por separado?", "¿Cómo se contrata?", "¿Se cobra algo al solicitarlo?", "¿Incluye numeración, minutos o tarifas de telefonía?", "¿Incluye la inteligencia artificial de voz?", "¿El pack multiplica los créditos de Elephant IA?", "¿Qué pasa si ya tengo alguno de los módulos?", "¿Qué ocurre si cancelo el pack?"];
const voice = COMMS_CONTENT[VOICE_KEY];
const reception = COMMS_CONTENT[RECEPTION_KEY];

export const TEXTOS_PACK_2026_12_28: readonly ListingChange[] = [
  {
    key: PACK_KEY,
    fields: {
      headline: { from: FROM.pack.headline, to: pack.headline },
      valueProposition: { from: FROM.pack.valueProposition, to: pack.valueProposition },
      longDescription: { from: FROM.pack.longDescription, to: pack.longDescription },
      problem: { from: FROM.pack.problem, to: pack.problem },
      forWho: { from: FROM.pack.forWho, to: pack.forWho },
      benefits: { from: [...FROM.pack.benefits], to: [...pack.benefits] },
      excludes: { from: [...FROM.pack.excludes], to: [...pack.excludes] },
      integrations: { from: [...FROM.pack.integrations], to: [...pack.integrations] },
      capacityRules: { from: [...FROM.pack.capacityRules], to: ["Por empresa"] },
      faq: { from: FROM.pack.faq.map((f) => ({ ...f })), to: faq({ faq: PACK_FAQ_PERSISTIDA.map((q) => pack.faq.find((f) => f.q === q)!) }) },
      terms: { from: { ...FROM.pack.terms }, to: { activation: pack.terms.activation } },
    },
  },
];

export const TEXTOS_VOICE_2026_12_28: readonly ListingChange[] = [
  {
    key: VOICE_KEY,
    fields: {
      headline: { from: FROM.voice.headline, to: voice.headline },
      valueProposition: { from: FROM.voice.valueProposition, to: voice.valueProposition },
      longDescription: { from: FROM.voice.longDescription, to: voice.longDescription },
      problem: { from: FROM.voice.problem, to: voice.problem },
      forWho: { from: FROM.voice.forWho, to: voice.forWho },
      howItWorks: { from: FROM.voice.howItWorks.map((s) => ({ ...s })), to: steps(voice) },
      excludes: { from: [...FROM.voice.excludes], to: [...voice.excludes] },
      coreIntegration: { from: [...FROM.voice.coreIntegration], to: [...voice.coreIntegration] },
      faq: { from: FROM.voice.faq.map((f) => ({ ...f })), to: faq(voice) },
      terms: { from: { ...FROM.voice.terms }, to: { activation: voice.terms.activation } },
    },
  },
];

export const TEXTOS_RECEPTION_2026_12_28: readonly ListingChange[] = [
  {
    key: RECEPTION_KEY,
    fields: { faq: { from: FROM.reception.faq.map((f) => ({ ...f })), to: faq(reception) } },
  },
];

/** Voice: los beneficios y la integración que aún cuentan una centralita con IA de Vapi (valores publicados el 28/12/2026). */
export const TEXTOS_VOICE_BENEFICIOS_2026_12_28: readonly ListingChange[] = [
  {
    key: VOICE_KEY,
    fields: {
      benefits: { from: ["Atención telefónica inteligente con asistentes de IA mediante tu cuenta de Vapi"], to: [...voice.benefits] },
      integrations: { from: ["Vapi"], to: [...voice.integrations] },
    },
  },
];
