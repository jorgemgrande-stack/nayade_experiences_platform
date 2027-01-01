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

describe("ningún asistente puede conceder un descuento", () => {
  it("el servicio de decisión no está conectado a ningún asistente", () => {
    for (const file of ["server/whatsappCloud/service.ts", "server/whatsappCloud/runtime.ts", "server/receptionAi/service.ts", "server/receptionAi/runtime.ts", "server/voiceElea.ts"]) {
      expect(readFileSync(file, "utf8")).not.toMatch(/discountDecision|discountRules|DiscountRuleService|decideDiscount/);
    }
  });
});
