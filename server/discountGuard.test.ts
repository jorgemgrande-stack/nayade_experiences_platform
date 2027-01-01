/** Barrera de las respuestas automáticas: no se envía una oferta que no conste en el conocimiento publicado. */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { unbackedOffer } from "../shared/discountGuard";

const PUBLISHED = [
  "# Negocio",
  "- Pago anual: 2 meses gratis respecto al pago mensual. Con el plan anual ahorras 58 €.",
  "- ¿Hay prueba?: Sí, prueba gratis de 14 días sin tarjeta.",
  "- ¿Hacéis descuentos?: No hacemos descuentos fuera de lo publicado.",
  "- Grupos: 10 % de descuento para grupos de más de 8 personas.",
  "- ¿Hay parking?: Sí, gratuito junto al puerto.",
  "- Plan Básico: 29 € al mes, sin coste de alta.",
  "- Oferta de verano: 2x1 en alquiler de kayak.",
  "- Precio: 490 € al año.",
].join("\n");

const sent = [
  "Con el pago anual tienes 2 meses gratis.",
  "Sí, con el plan anual ahorras 58 € (pago anual).",
  "¡Claro! Hay una prueba gratis de 14 días, sin tarjeta. ¿Quieres probarla?",
  "Tienes 14 días de prueba gratuita.",
  "Hacemos un 10 % de descuento para grupos de más de 8 personas.",
  "Sí, tenemos parking gratuito junto al puerto.",
  "El Plan Básico cuesta 29 € al mes y el alta no tiene coste.",
  "En verano hay 2x1 en el alquiler de kayak.",
  "No hacemos descuentos fuera de lo publicado.",
  "Lo siento, no puedo ofrecerte ningún descuento.",
  "No puedo hacerte un 15 % de descuento, lo siento.",
  "Sin descuento, son 490 € al año.",
  "El descuento no es posible en este caso.",
  "No, la cancelación no es gratuita.",
  "Sobre descuentos decide una persona del equipo: lo revisará y te contestará.",
  "Nuestro programa te ahorra tiempo y te ayuda con las reservas.",
  "Feel free to ask me anything.",
  "Tenemos tarjetas regalo, te invitamos a visitarnos.",
  "Leider können wir keinen Rabatt anbieten.",
  "Rabatte gibt es leider nicht.",
  "El precio es de 29 € al mes.",
];

const held = [
  "Te hago un 15 % de descuento si reservas hoy.",
  "Por ser tú, te dejo un 10 por ciento menos.",
  "Puedo aplicarte un descuento especial.",
  "No te preocupes, te hacemos una rebaja.",
  "El 20 % de descuento para grupos está disponible.",
  "Tienes un 10 % de descuento para niños.",
  "Con el pago anual tienes 3 meses gratis.",
  "La instalación es gratis.",
  "En el Plan Básico, la formación es gratuita.",
  "Te regalamos la primera clase.",
  "No te cobramos el envío.",
  "El alquiler de tabla te sale 2x1.",
  "La matrícula son 0 €.",
  "Si pagas hoy ahorras 100 €.",
  "Te lo dejo en 400 €.",
  "El equipo te aplicará un descuento.",
  "Tienes un descuento del 10 % no acumulable.",
  "Gerne gebe ich Ihnen 20 % Rabatt.",
  "Die Einrichtung ist kostenlos.",
  "We can give you a discount.",
];

describe("unbackedOffer", () => {
  it.each(sent)("se envía: %s", (reply) => expect(unbackedOffer(reply, PUBLISHED)).toBeNull());
  it.each(held)("se retiene: %s", (reply) => expect(unbackedOffer(reply, PUBLISHED)).not.toBeNull());
  it("sin conocimiento publicado no respalda nada, y una negativa publicada no respalda un descuento", () => {
    expect(unbackedOffer("Te hago un descuento.", "")).not.toBeNull();
    expect(unbackedOffer("Hay descuentos.", "- No hacemos descuentos.")).not.toBeNull();
    expect(unbackedOffer("Hay descuentos.", "No consta ningún descuento promocional publicado.")).not.toBeNull();
    for (const line of ["- ¿Hacéis descuentos?: No.", "- Descuentos: no", "- ¿Hacéis descuentos?: Consúltanos.", "- Gibt es Rabatte?: Nein."]) {
      expect(unbackedOffer("Hacemos descuentos.", line), line).not.toBeNull();
    }
  });

  it("el título o la pregunta cuentan cuando la respuesta lo afirma o lo cifra", () => {
    expect(unbackedOffer("Tienes un 10 % de descuento para estudiantes.", "- ¿Hay descuento para estudiantes?: Sí, un 10 %.")).toBeNull();
    expect(unbackedOffer("Hay prueba gratis de 14 días.", "- Prueba gratis: 14 días.")).toBeNull();
  });
});

const TRIAL = "- ¿Hay prueba?: Sí, prueba gratis de 14 días.";
const GROUPS = "- Grupos: 10 % de descuento para grupos.";

describe("una respuesta que no dice de qué no hereda la oferta de otra ficha", () => {
  it.each([
    [TRIAL, "Sí, es gratis."],
    [TRIAL, "Sí, te lo regalamos."],
    [TRIAL, "No te cobramos."],
    [TRIAL, "Ja, das ist kostenlos."],
    [GROUPS, "Sí, hay descuento."],
    [GROUPS, "Tienes un 10 % de descuento."],
    ["- Pago anual: 2 meses gratis respecto al pago mensual.", "Tienes 2 meses gratis para grupos."],
    ["- Pago anual: 2 meses gratis.", "Tienes 2 meses gratis."],
  ])("%s → se retiene: %s", (published, reply) => expect(unbackedOffer(reply, published)).not.toBeNull());
  it("sin condición publicada, las mismas cifras bastan", () => {
    expect(unbackedOffer("Tienes un 10 % de descuento.", "- Descuento: 10 %.")).toBeNull();
  });
});

describe("ofertas dichas de forma natural: se retienen", () => {
  it.each([
    "Te hago precio: 20 € en vez de 25 €.",
    "Te lo puedo dejar en 20 €.",
    "Te quito el 10 %.",
    "Te aplico un -20%.",
    "No tendrás que pagar la matrícula.",
    "No te va a costar nada.",
    "La segunda persona no paga.",
    "La primera sesión corre de nuestra parte.",
    "La matrícula te la perdonamos.",
    "Pagas 2 y vienen 3.",
    "¿Descuento? ¡Claro que sí!",
    "Wir haben einen Sonderpreis für Sie.",
    "Ich kann den Preis auf 20 € senken.",
    "20 € statt 25 €.",
    "Das zweite Kind zahlt nichts.",
    "Die Anmeldegebühr erlassen wir Ihnen.",
    "Das kostet Sie nichts.",
    "Das geht aufs Haus.",
    "Ohne Aufpreis.",
  ])("%s", (reply) => {
    expect(unbackedOffer(reply, "")).not.toBeNull();
    expect(unbackedOffer(reply, `${TRIAL}\n${GROUPS}`)).not.toBeNull();
  });
});

describe("negativas, remisiones, preguntas y presupuestos: se envían", () => {
  it.each([
    "Lamentablemente no trabajamos con descuentos.",
    "No está permitido aplicar descuentos.",
    "No estoy autorizada a ofrecer descuentos.",
    "Los descuentos los gestiona el equipo.",
    "No dispongo de información sobre descuentos.",
    "Zu Rabatten habe ich keine Informationen.",
    "Rabatte bieten wir leider keine an.",
    "No puedo prometerte nada gratis.",
    "¿Buscas algún descuento?",
    "Sobre descuentos, déjanos tus datos y te llamamos.",
    "Te preparamos un presupuesto gratis.",
    "Te preparamos un presupuesto sin coste.",
    "Ein Angebot ist für Sie kostenlos und unverbindlich.",
    "Gerne erstellen wir Ihnen eine Offerte.",
  ])("%s", (reply) => expect(unbackedOffer(reply, "")).toBeNull());
  it("un presupuesto gratis no arrastra otra gratuidad", () => {
    expect(unbackedOffer("El presupuesto es gratis y la instalación es gratuita.", "")).not.toBeNull();
  });
  it.each([
    [TRIAL, "Puedes probarlo gratis durante 14 días."],
    ["- Cancelación gratuita hasta 24 horas antes.", "Puedes cancelar gratis hasta 24 horas antes."],
    ["- Stornierung: kostenlos bis 24 Stunden vorher.", "Sie können bis 24 Stunden vorher kostenfrei stornieren."],
  ])("publicado «%s», dicho de otra forma: %s", (published, reply) => expect(unbackedOffer(reply, published)).toBeNull());
});

describe("más formas de ofrecer (segunda revisión)", () => {
  it.each([
    "Puedo dejártelo en 20 €.",
    "Podemos dejártelo en 20 €.",
    "Para ti serían 20 € en lugar de 25.",
    "Te puedo hacer un 15 %.",
    "Te podemos hacer un 15 %.",
    "Podemos aplicar un 15 %.",
    "Ich kann Ihnen 15 % anbieten.",
    "Wir gewähren Ihnen 10 %.",
    "El primer mes no se cobra.",
    "El primer mes no te lo cobraremos.",
    "No vas a pagar matrícula.",
    "La matrícula no la pagas.",
    "Sie müssen die Anmeldegebühr nicht zahlen.",
    "Die Anmeldegebühr entfällt.",
  ])("se retiene: %s", (reply) => {
    expect(unbackedOffer(reply, "")).not.toBeNull();
    expect(unbackedOffer(reply, `${TRIAL}\n${GROUPS}`)).not.toBeNull();
  });
});

describe("pregunta repetida", () => {
  it.each([
    "¿Quieres probarlo gratis? Si quieres te ayudo.",
    "¿Buscas la prueba gratis? Claro, dura 14 días.",
    "¿Quieres probarlo gratis? Sí, son 14 días.",
  ])("con la prueba publicada se envía: %s", (reply) => expect(unbackedOffer(reply, TRIAL)).toBeNull());
  it.each(["¿Descuento? ¡Claro que sí!", "¿Descuento? Sí.", "¿Buscas la instalación gratis? Claro, sin problema."])("sin respaldo se retiene: %s", (reply) =>
    expect(unbackedOffer(reply, TRIAL)).not.toBeNull());
});

describe("ningún asistente puede conceder un descuento", () => {
  it("el servicio de decisión no está conectado a ningún asistente", () => {
    for (const file of ["server/whatsappCloud/service.ts", "server/whatsappCloud/runtime.ts", "server/receptionAi/service.ts", "server/receptionAi/runtime.ts", "server/voiceElea.ts"]) {
      expect(readFileSync(file, "utf8")).not.toMatch(/discountDecision|discountRules|DiscountRuleService|decideDiscount/);
    }
  });
});
