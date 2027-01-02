/**
 * Vocabulario del idioma para entender una consulta hablada o escrita. Nada de aquí es de un sector, un producto ni una empresa:
 * lo propio de cada empresa sale de sus fichas.
 *
 *  - SOFT: la forma de preguntar («tengo», «gestiono», «me gustaría»…). No dice de qué se habla.
 *  - GENERIC: nombres de negocio y de precio que valen para cualquier sector («empresa», «programa», «cuánto cuesta»…).
 *    Solas no bastan para recomendar nada concreto.
 *  - SYNONYMS: palabras intercambiables en una pregunta comercial.
 */
const words = (s: string) => s.split(/\s+/).filter(Boolean);

export const SOFT_WORDS = words(`
  tengo tenemos tienes tiene tienen teneis gestiono gestionamos llevo llevamos dirijo soy somos estoy estamos necesito necesitamos
  busco buscamos quiero queremos quisiera gustaria puedo podemos puede pueden podeis puedes podria hacer hago hace haceis hacen
  saber incluye incluido ofreceis ofrecen ofrece vuestro vuestra vuestros vuestras hola favor mira vale bueno pues oye buenas buenos dias tardes
  gracias algo alguna algun vosotros ustedes usted abrir abierto montado monto montar parece bastante muy este esta esto ese esa
  mi mis nuestro nuestra nos me le os tambien ademas sobre cuentame explicame decirme digame informacion info todo todos sus
  como donde cuando cuanto cual quien porque para pero sin nada tipo cosa tema relacionado
  ya hoy ahora luego entonces desde hasta urgente rapido darme darnos dar vais van voy va vendeis traeis dame dime llamo forma manera otra otro echeis echar mano anadir si
  perdona perdon he equivocado equivoco queria decir dice dijo dariais mejor rectifico corrijo ciento porciento porque
  ich habe haben suche brauche moechte mochte gibt konnt konnen mein meine unser unsere hallo bitte
  have looking need want would like our your please hello
`);

export const GENERIC_WORDS = words(`
  empresa negocio programa sistema software solucion herramienta aplicacion app plataforma gestion gestionar gestiona llevar
  organizar administrar control controlar servicio producto centro local sociedad compania actividad trabajo big elephant
  administracion controlais
  unternehmen firma betrieb programm losung
  company business system tool solution
`);

/** Terminaciones con las que una misma familia cambia («masaje»/«masajista», «contrato»/«contratación»). */
export const WORD_ENDINGS = ["", ...words("a o e r ar er ir ia io i ista eria ero era euta eutico ica ico acion cion sion ion ado ada ante miento amiento")];

/** Preguntar el precio: si no se dice de qué, es una consulta genérica («¿cuánto cuesta?»). */
export const PRICE_WORDS = words("precio tarifa coste costo cuesta cuestan importe cuota");

/** Cada grupo reúne formas de pedir lo mismo. */
export const SYNONYM_GROUPS: readonly (readonly string[])[] = [
  words("precio tarifa coste costo cuesta cuestan importe cuota"),
  words("cita reserva"),
  words("web pagina sitio"),
  words("telefono llamada telefonia"),
  words("gratis gratuito gratuita"),
  words("baja cancelar cancelacion anular"),
  words("descuento rebaja"),
  words("ayuda soporte"),
  words("profesor monitor"),
  words("cobro pago"),
];
