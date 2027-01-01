/**
 * Barrera del servidor para las respuestas de TEXTO que se envían solas (WhatsApp automático y chat web): si la respuesta
 * ofrece un descuento, una rebaja o algo gratis que no consta en el conocimiento publicado de ese canal, no se envía tal cual.
 * Determinista, sin modelo. Ante la duda retiene: la respuesta la da entonces una persona.
 *
 * «Consta» = una misma línea del conocimiento publicado hace esa clase de oferta (rebaja o gratuidad) con las mismas
 * cifras y contiene TODAS las palabras de la respuesta que dicen de qué trata o con qué condición. Si la respuesta no dice
 * de qué («sí, es gratis», «tienes un 10 %»), solo consta si las cifras coinciden y la línea publicada no pone condición.
 *
 * LÍMITES: es una lista de expresiones (sobre todo en español y alemán; algo de inglés, francés, italiano y portugués), no
 * entiende el idioma: no detecta ofertas dichas con otras palabras ni precios simplemente más bajos que el publicado; una
 * oferta publicada y contada con otras palabras o en otro idioma se retiene. La VOZ no se puede filtrar: el audio lo
 * genera el proveedor mientras habla; allí solo rigen las instrucciones y que el conocimiento no incluye nada confidencial.
 */
import { stem, tokenize } from "./knowledge";
import { amounts } from "./knowledgeGuide";

const norm = (s: string) =>
  s.toLowerCase().replace(/ß/g, "ss").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[*_~`'’]/g, " ").replace(/[ \t\u00a0\u202f]+/g, " ").trim();

type Kind = "price" | "free";

/** `figure`: solo es una oferta si la frase trae alguna cifra («te ahorra tiempo» no lo es). */
const TERMS: ReadonlyArray<{ kind: Kind; figure?: boolean; re: RegExp }> = [
  { kind: "price", re: /\b(descuent\w*|dtos?\b|descont\w+|rebaj\w+|bonific\w+|precios? especial\w*|condicion(es)? especial\w*|mitad de precio|(te|os|se|le) lo (dejo|dejamos|dejaria)|(te|os|le) (quito|quitamos|resto|restamos)|discount\w*|half price|rabatt\w*|\w*nachlass\w*|ermassig\w*|skonto|halben preis|remise\w*|reduction\w*|scont[oi]\w*|desconto\w*)/g },
  { kind: "price", re: /\b((te|os|le) (hago|hacemos) (un )?(buen )?precio|(te|os|se|le) l[oa]s? (puedo|podemos|podria|podriamos) dejar|(te|os|le) (aplico|aplicamos|hago|hacemos) (un |el )?-? ?\d+(?:[.,]\d+)? ?%|sonderpreis\w*|(senk|reduzier)\w+|auf \d+(?:[.,]\d+)? ?(€|euros?\b) (senken|reduzieren|runter\w*))|(?<![\w.,])- ?\d+(?:[.,]\d+)? ?%|\b(en vez de|en lugar de|statt|anstatt|instead of) \d+(?:[.,]\d+)? ?(€|euros?\b)/g },
  { kind: "free", re: /\b(no (tendras|tienes|tiene|tendra|tendreis|tendran|teneis) que (pagar|abonar)( nada)?|no (te|os|le) (va a |vas a |van a )?(costar\w*|cuesta\w*) (nada|ni un\w*)|no (cuesta|costara) nada|no paga[ns]?\b|corre[ns]? (de|por) (nuestra )?(parte|cuenta)( nuestra)?|(te|os|le) l[oa]s? (perdon|exoner|regal)\w+|paga[sn]? \d+ y (vienen|te llevas|llevas|disfrutas) \d+|(llevas|te llevas) \d+ y pagas \d+|(zahl(t|st|en)|kostet( (sie|dich|euch|ihnen))?) nichts|erlass\w+|geht aufs haus|ohne aufpreis)/g },
  { kind: "price", re: /\b((puedo|podemos|podria|podriamos) (dejar(te|os|se|le)l[oa]s? (en|a|por)\b|(hacer|aplicar|ofrecer)(te|os|le)? un \d+(?:[.,]\d+)? ?%)|(ihnen|dir|euch) \d+(?:[.,]\d+)? ?% (anbieten|geben|gewahren)|(gewahren|gebe|geben|biete|bieten) (wir |ich )?(ihnen|dir|euch) \d+(?:[.,]\d+)? ?%)|\d+(?:[.,]\d+)? ?(€|euros?) (en vez de|en lugar de|statt|anstatt) \d+(?:[.,]\d+)?/g },
  { kind: "free", re: /\b(no (se |te |os |le )?(l[oa]s? )?(cobr\w+|pagas\b|pagaras\b)|no (vas a|va a|van a|vais a) (tener que )?pagar)|(?<=\b(muss|brauch)\w*\b[^.!?]{0,60})\bnicht (zu )?(be)?zahlen\b|(?<=(gebuhr|kosten|pauschale|beitrag|zuschlag)\w*( \w+){0,2} )entfall\w+/g },
  { kind: "price", figure: true, re: /\b(ahorr\w+|saves?\b|savings?\b|spar(en|st|t|e)\b|ersparnis|economis\w+|risparmi\w+|poupa\w+)|(%|€|\beuros?\b|por ciento|prozent|percent) (de )?(menos|off\b|weniger|de moins)|\bmas (barato|economico)\b|\bgunstiger\b|\bcheaper\b/g },
  { kind: "free", re: /\b(gratis\b|gratuit\w*|sin (ningun )?(coste|costo|cargo)\b|no (tiene|tendra|lleva|supone) (ningun )?(coste|costo|cargo)|de regalo\b|(te|os|le|les) (lo |la )?regal\w+|regalamos|regalaremos|invita la casa|por cuenta de la casa|(te|os|le) (perdon|exoner)\w+|kostenlos\w*|kostenfrei\w*|umsonst|geschenkt\b|schenken|(?<!feel )free\b(?! to\b)|offerts?\b|(est|sera|vous) offertes?\b|omaggio|[23] ?x ?[12]\b)|(?<![\d.,])0 ?(€|euros?\b)/g },
];

/** Lo que puede haber entre la negación y la oferta para que sea una negativa («no puedo hacerte un 10 % de descuento»). */
const FILLER = String.raw`(?:te|os|le|les|se|lo|la|los|las|puedo|podemos|puede|es|son|esta|estan|hay|existen?|tenemos|tengo|hacemos|hago|hacer\w*|ofrecemos|ofrezco|ofrecer\w*|aplicamos|aplico|aplicar\w*|damos|doy|dar\w*|manejamos|contamos|disponemos|consta|significa|confirmar\w*|prometer\w*|garantizar\w*|que|sea|seria|posible|con|de|del|sobre|informacion|constancia|ningun\w*|un|una|el|publicad\w*|ahora|mismo|actualmente|estoy|autorizad\w*|permitido|trabajamos|trabajo|dispongo|prometer\w*|nada|necesario|a|offer|have|give|apply|any|a|an|be|is|ich|wir|kann|konnen|gibt|bieten|geben|gewahren|einen|derzeit|leider|\d+(?:[.,]\d+)?|%|€|euros?)`;
const NEGATED_BEFORE = new RegExp(String.raw`(?:\b(?:sin|ningun\w*|keine[nmrs]?|kein)|\b(?:no|ni|nunca|tampoco|nicht|not|cannot|never|pas|non|nao)\b(?:\s+${FILLER})*)\s*$`);
const NEGATED_AFTER_DE = /^\w*(?:\s+(?:gibt|es|bieten|wir|habe|haben|ich|geben|gewahren|konnen|kann|sind|ist|leider|derzeit|momentan))*\s+(?:nicht|keine\w*)\b/;
const NEGATED_AFTER = /^\s*(?:\w+\s+){0,2}?(?:no (?:es posible|esta disponible|estan disponibles|se (?:puede|pueden|aplica|aplican|hace|hacen|ofrece|ofrecen)|l[oa]s? (?:hacemos|ofrecemos|aplicamos|tenemos)|hacemos|ofrecemos|aplicamos|hay|existen?|tenemos)|(?:gibt es )?(?:leider )?nicht\b|not (?:available|possible))/;

/** «Eso lo revisa una persona»: no concede nada (solo para rebajas, sin cifras). */
const PERSON = /\b(equipo|persona|companer\w+|responsable|team|kolleg\w+|mitarbeiter\w*|colleague)\b/;
const DECIDES = /\b(gestion\w+|revis\w+|valor[ae]\w*|decid\w+|consult\w+|estudi\w+|comprob\w+|(confirm|dir|inform)\w* si|pruf\w+|entscheid\w+|klar(t|en)\b|check\w*)/;

const sentences = (s: string) => s.split(/(?<=[.!?…])\s+|\n+/).map(norm).filter(Boolean);
const clauses = (s: string) => s.split(/[,;:()¿¡?!]\s*|\s(?:pero|aunque|sino|aber|sondern|but|mais)\s/).filter((c) => c.trim());

/** «Sobre descuentos, déjanos tus datos»: remite a una persona sin conceder nada. */
const ABOUT = /^\W*(sobre|acerca de|en cuanto a|respecto a|para|zu|bezuglich)\b/;
const CONTACT = /\b(dejanos|deja(nos)? (tus|sus) datos|te llamamos|te contact\w+|le contact\w+|rellena el formulario|melden wir uns)/;
const GRANTS = /\b(aplic\w+|hacemos|hago|haremos|damos|doy|dejo|dejamos|ofrec\w+)/;
/** «¿Buscas algún descuento?»: pregunta al cliente, no ofrece. */
const ASKS = /^\W*(buscas?|buscan|preguntas?( por)?|te interesa|le interesa|necesitas?|suchen|suchst|interessier\w+)\b[^\d]*\?$/;
/** «¿Descuento? ¡Claro que sí!». Sobre el texto con acentos: «Si quieres…» es condicional, no un sí. */
const YES = /^[\s¡!]*(sí(?![a-záéíóúñ])|si(?=\s*(?:[,.!]|$))|claro(?!\s+que\s+no)|por supuesto|ja(?![a-zäöü])|natürlich|gern|klar|of course|yes\b)/i;
/** Un presupuesto gratis y sin compromiso no es una condición comercial. */
const QUOTE_NOUN = String.raw`(?:presupuestos?|angebot\w*|offerten?|kostenvoranschlag|quotes?|devis|preventivo|orcamento)`;
const QUOTE_FREE = String.raw`(?:gratis|gratuit\w*|sin (?:ningun )?(?:coste|costo|cargo|compromiso)|kostenlos\w*|kostenfrei\w*|free)`;
const QUOTE = new RegExp(String.raw`\b${QUOTE_NOUN}(?:\s+(?:es|ist|sale|fur sie|fur dich|fur euch|totalmente|completamente|siempre|personalizado|is))*\s+${QUOTE_FREE}\b|\b${QUOTE_FREE}\s+${QUOTE_NOUN}\b`, "g");

interface Hit { kind: Kind; clause: string; token: string }

/** Ofertas afirmadas (no negadas) de una frase. */
function offers(sentence: string, asked = false): Hit[] {
  const out: Hit[] = [];
  const figure = /\d/.test(sentence);
  if (!asked && ASKS.test(sentence)) return out;
  for (const clause of clauses(sentence.replace(QUOTE, " presupuesto "))) {
    for (const t of TERMS) {
      if (t.figure && !figure) continue;
      const re = new RegExp(t.re.source, t.re.flags);
      for (let m = re.exec(clause); m; m = re.exec(clause)) {
        if (NEGATED_BEFORE.test(clause.slice(0, m.index))) continue;
        if (!/\d/.test(clause) && [NEGATED_AFTER, NEGATED_AFTER_DE].some((r) => r.test(clause.slice(m.index + m[0].length)))) continue;
        out.push({ kind: t.kind, clause, token: m[0] });
      }
    }
  }
  return out;
}

const COMMON = new Set(
  ("claro si tambien ademas puedes puede podemos tienes tiene tenemos teneis hay es son esta estan ofrecemos ofrece hacemos incluye incluido incluida incluimos disponemos recuerda perfecto genial bien totalmente completamente todo toda siempre hola gracias exacto correcto efectivamente ahora actualmente solo pues vale nuestro nuestra vuestro euros euro eur por ciento lo la los las un una unos unas el de del en con para y o que al te os le se tu su ti " +
    "quieres quiere buscas busca preguntas interesa ihnen dir euch cuesta cuestan precio vale sale hago durante hasta antes vorher bis mes meses dia dias hora horas semana semanas ano anos monat monate monaten tag tage tagen stunde stunden konnen kann " +
    "your the is are you we have get our with for and of it ja nein der die das den dem ist sind sie wir du mit und fur bei ein eine einen es gibt auch ihr ihre naturlich gerne").split(" "),
);
const subject = (s: string) => {
  let rest = s;
  for (const t of TERMS) rest = rest.replace(new RegExp(t.re.source, t.re.flags), " ");
  return tokenize(rest)
    .filter((w) => !/\d/.test(w) && !COMMON.has(w))
    // La misma prestación dicha de otra forma («puedes probarlo» = «prueba», «cancelar» = «cancelación», «stornieren» = «Stornierung»)
    .map((w) => (/^(prob|prueb)/.test(w) ? "prueba" : /^cancel/.test(w) ? "cancel" : /^storn/.test(w) ? "storn" : stem(w)));
};

const numbers = (s: string) => (s.match(/\d+(?:[.,]\d+)*/g) ?? []).map((n) => n.replace(",", "."));

/** Una pregunta o el título de la ficha no ofrecen nada: «¿Hacéis descuentos?: No», «Descuentos: no». */
const HEADING = /^[\s•-]*[^:.!?\n]{0,80}:|¿[^?]*\?:?|[^.:!?¿\n]*\?:?/g;

/** Las ofertas de una línea publicada. El título solo cuenta si lo que sigue lo afirma («sí…») o lo cifra. */
function publishedOffers(line: string): Hit[] {
  const answer = line.replace(HEADING, " ");
  const said = norm(answer).replace(/^\W+/, "");
  const confirms = !/^(no|nein)\b/.test(said) && (/^(si|claro|ja|yes)\b/.test(said) || /\d/.test(said));
  return sentences(confirms ? line : answer).flatMap(offers);
}

/** Primera frase de `reply` que ofrece algo que `published` no respalda; null si no hay ninguna. */
export function unbackedOffer(reply: string, published: string): string | null {
  const units = published
    .split(/\n+/)
    .map((line) => {
      const hits = publishedOffers(line);
      const text = norm(line);
      return { kinds: new Set(hits.map((h) => h.kind)), tokens: hits.map((h) => h.token), numbers: new Set(numbers(text)), percents: new Set(amounts(line).filter((a) => a.endsWith("%"))), words: new Set(subject(text)) };
    })
    .filter((u) => u.kinds.size > 0);
  const anywhere = new Set(numbers(norm(published)));

  const backed = (sentence: string, hits: Hit[]) => {
    const figures = numbers(sentence);
    const percents = amounts(sentence).filter((a) => a.endsWith("%"));
    const euros = new Set(amounts(sentence).filter((a) => a.endsWith("€")).map((a) => a.slice(0, -1)));
    return hits.every((hit) => {
      const own = subject(hit.clause);
      const words = own.length ? own : subject(sentence);
      return units.some((u) => {
        if (!u.kinds.has(hit.kind) || !percents.every((p) => u.percents.has(p))) return false;
        if (/^[23] ?x ?[12]$/.test(hit.token) && !u.tokens.some((t) => t.replace(/ /g, "") === hit.token.replace(/ /g, ""))) return false;
        // «3 meses gratis» no lo respalda «2 meses gratis»; solo un importe puede venir de otra línea (el precio de la tarifa)
        if (!figures.every((n) => u.numbers.has(n) || (euros.has(n) && anywhere.has(n)))) return false;
        if (words.length) return words.every((w) => u.words.has(w));
        // La respuesta no dice de qué: solo vale una línea con las mismas cifras y sin condición
        return figures.length > 0 && u.words.size === 0;
      });
    });
  };

  // Una pregunta repetida y contestada que sí afirma lo que pregunta
  const raw = reply.split(/(?<=[.!?…])\s+|\n+/).filter((p) => p.trim());
  for (let i = 0; i + 1 < raw.length; i++) {
    if (!raw[i].trim().endsWith("?") || !YES.test(raw[i + 1])) continue;
    const question = norm(raw[i]);
    const hits = offers(question, true);
    if (hits.length && !backed(question, hits)) return question;
  }

  for (const sentence of sentences(reply)) {
    const hits = offers(sentence);
    if (!hits.length) continue;
    if (!numbers(sentence).length && hits.every((h) => h.kind === "price")) {
      if (PERSON.test(sentence) && DECIDES.test(sentence)) continue;
      if (ABOUT.test(sentence) && CONTACT.test(sentence) && !GRANTS.test(sentence)) continue;
    }
    if (!backed(sentence, hits)) return sentence;
  }
  return null;
}

const FALLBACK: Record<string, [string, string]> = {
  es: ["Sobre descuentos o condiciones especiales no puedo confirmarte nada por aquí: lo decide una persona del equipo.", "Si nos dejas tus datos en el formulario de abajo, te contestará."],
  de: ["Zu Rabatten oder Sonderkonditionen kann ich hier nichts zusagen: Das entscheidet eine Person aus unserem Team.", "Wenn Sie uns im Formular unten Ihre Daten hinterlassen, melden wir uns."],
  en: ["I can't confirm any discount or special condition here: a member of our team decides that.", "Leave your details in the form below and we will get back to you."],
  fr: ["Je ne peux confirmer ici aucune remise ni condition particulière : c'est une personne de l'équipe qui décide.", "Laissez vos coordonnées dans le formulaire ci-dessous et nous vous répondrons."],
  it: ["Qui non posso confermare sconti o condizioni speciali: lo decide una persona del team.", "Lascia i tuoi dati nel modulo qui sotto e ti risponderemo."],
  pt: ["Aqui não posso confirmar descontos nem condições especiais: quem decide é uma pessoa da equipa.", "Deixe os seus dados no formulário abaixo e responderemos."],
};

/** Lo que recibe el cliente del chat web en lugar de una respuesta retenida. Sin formulario activo, no se menciona. */
export function discountFallback(language: string, form: boolean): string {
  const [no, leave] = FALLBACK[language] ?? FALLBACK.es;
  return form ? `${no} ${leave}` : no;
}
