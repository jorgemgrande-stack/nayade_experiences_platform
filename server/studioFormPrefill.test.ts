import { describe, expect, it } from "vitest";
import { fieldParam, formPrefill, hashQuery, searchQuery } from "../shared/studio/formPrefill";
import { hashTarget } from "../client/src/lib/scrollToHash";

const fields = [
  { kind: "text", label: "Nombre", options: "" },
  { kind: "select", label: "Experiencia", options: "Viaje del Alma\nRetiro Naturaleza & Outdoor\nRetiro de Año Nuevo" },
  { kind: "radio", label: "Modalidad", options: "Individual\n2 o más personas" },
];

describe("formulario rellenado desde el enlace", () => {
  it("el nombre del parámetro sale de la pregunta, sin tildes ni mayúsculas", () => {
    expect(fieldParam("Experiencia")).toBe("experiencia");
    expect(fieldParam("Tipo de viaje")).toBe("tipo-de-viaje");
    expect(fieldParam("¿Cuántas personas?")).toBe("cuantas-personas");
  });
  it("lee lo que va tras la interrogación del ancla", () => {
    expect(hashQuery("#solicitud?experiencia=X")).toBe("experiencia=X");
    expect(hashQuery("#solicitud")).toBe("");
  });
  it("elige la opción que coincide (sin tildes ni mayúsculas) en selectores y botones de opción", () => {
    expect(formPrefill(fields, "experiencia=viaje%20del%20alma&modalidad=2 o mas personas")).toEqual({ f1: "Viaje del Alma", f2: "2 o más personas" });
    expect(formPrefill(fields, "experiencia=Retiro de Ano Nuevo")).toEqual({ f1: "Retiro de Año Nuevo" });
  });
  it("el parámetro puede ser una palabra de la pregunta si identifica un solo campo", () => {
    const f = [
      { kind: "text", label: "Nombre", options: "" },
      { kind: "select", label: "¿Qué experiencia te interesa?", options: "Viaje del Alma\nRetiro de Año Nuevo" },
      { kind: "select", label: "¿Cuántas personas?", options: "1 persona\n2 personas" },
    ];
    expect(formPrefill(f, "experiencia=Viaje del Alma&personas=2 personas")).toEqual({ f1: "Viaje del Alma", f2: "2 personas" });
    // «te» está en una sola pregunta; «que» también, pero dos campos con la misma palabra no se adivinan
    const dup = [...f, { kind: "select", label: "Otra experiencia", options: "Viaje del Alma" }];
    expect(formPrefill(dup, "experiencia=Viaje del Alma")).toEqual({});
  });
  it("no escribe en campos de texto ni acepta valores que no son una opción", () => {
    expect(formPrefill(fields, "nombre=Ana&experiencia=Otra cosa&modalidad=")).toEqual({});
    expect(formPrefill(fields, "")).toEqual({});
  });
  it("el ancla para desplazarse ignora lo que va tras la interrogación", () => {
    expect(hashTarget("#solicitud?experiencia=Viaje%20del%20Alma")).toBe("solicitud");
    expect(hashTarget("#contacto")).toBe("contacto");
    expect(hashTarget("#?x=1")).toBeNull();
  });
});

import { normalizeBlocks } from "./_core/pageBlocks";

describe("tarjeta comercial (precio, datos clave, segundo botón, encuadre)", () => {
  const card = { id: "bcard00001", type: "cards", data: { title: "Viajes", intro: "", layout: "grid", columns: "3", items: [
    { imageUrl: "/files/abc/foto.jpg", imageAlt: "Foto", title: "Viaje del Alma", text: "Resumen", buttonLabel: "Ver experiencia", buttonUrl: "/viaje-del-alma",
      imageFocus: "upper", badge: "Individual", meta: "6 días\nTodo el año", priceLabel: "Desde", price: "1.190 €", priceNote: "por persona", button2Label: "Solicitar información", button2Url: "#solicitud?experiencia=Viaje del Alma" },
    { imageUrl: "", imageAlt: "", title: "Antigua", text: "Sin extras", buttonLabel: "", buttonUrl: "" },
  ] } };
  it("conserva los campos nuevos y la tarjeta antigua sigue siendo válida", () => {
    const [b] = normalizeBlocks([card]) as any[];
    expect(b.data.items[0]).toMatchObject({ imageFocus: "upper", badge: "Individual", meta: "6 días\nTodo el año", priceLabel: "Desde", price: "1.190 €", priceNote: "por persona", button2Label: "Solicitar información", button2Url: "#solicitud?experiencia=Viaje del Alma".replace(/\s+/g, "") });
    expect(b.data.items[1]).toMatchObject({ title: "Antigua", price: "", button2Label: "" });
  });
  it("un encuadre desconocido vuelve al centro", () => {
    const bad = JSON.parse(JSON.stringify(card));
    bad.data.items[0].imageFocus = "diagonal";
    const [b] = normalizeBlocks([bad]) as any[];
    expect(b.data.items[0].imageFocus).toBe("center");
  });
});

describe("preselección tolerante a espacios (retiros)", () => {
  const f = [
    { kind: "select", label: "Erlebnis", options: "Natur Retreat\nSeelenweg Retreat\nDía de Naturaleza\nRetiro en la Naturaleza" },
  ];
  it("«NaturRetreat» y «DíadeNaturaleza» eligen la opción con espacios", () => {
    expect(formPrefill(f, "erlebnis=NaturRetreat")).toEqual({ f0: "Natur Retreat" });
    expect(formPrefill(f, "erlebnis=SeelenwegRetreat")).toEqual({ f0: "Seelenweg Retreat" });
    expect(formPrefill(f, "erlebnis=D%C3%ADadeNaturaleza")).toEqual({ f0: "Día de Naturaleza" });
    expect(formPrefill(f, "erlebnis=RetiroenlaNaturaleza")).toEqual({ f0: "Retiro en la Naturaleza" });
  });
  it("un valor que no coincide sigue sin preseleccionar nada", () => {
    expect(formPrefill(f, "erlebnis=Otro")).toEqual({});
  });
});

describe("formulario de contratación desde el enlace del cotizador (dirección con «?»)", () => {
  const contratacion = [
    { kind: "text", label: "Nombre", options: "" },
    { kind: "select", label: "Plan", options: "Essential\nBusiness\nEnterprise" },
    { kind: "select", label: "Periodo", options: "Mensual\nAnual" },
    { kind: "select", label: "Tipo de solicitud", options: "Contratación\nPresupuesto" },
    { kind: "select", label: "Motivo", options: "proposal\nassisted_contract" },
  ];
  it("quita la interrogación de la dirección", () => {
    expect(searchQuery("?plan=essential&periodo=anual")).toBe("plan=essential&periodo=anual");
    expect(searchQuery("")).toBe("");
  });
  it("«Contratar»: plan y periodo", () => {
    expect(formPrefill(contratacion, searchQuery("?plan=business&periodo=anual"))).toEqual({ f1: "Business", f2: "Anual" });
  });
  it("«Solicitar presupuesto»: además el tipo de solicitud", () => {
    expect(formPrefill(contratacion, searchQuery("?plan=enterprise&periodo=mensual&solicitud=presupuesto"))).toEqual({ f1: "Enterprise", f2: "Mensual", f3: "Presupuesto" });
  });
  it("enlace clásico de la web original (motivo=proposal)", () => {
    expect(formPrefill(contratacion, "plan=enterprise&motivo=proposal")).toEqual({ f1: "Enterprise", f4: "proposal" });
  });
  it("valores inválidos, HTML y texto libre se ignoran", () => {
    expect(formPrefill(contratacion, "plan=Inventado&periodo=semana&solicitud=%3Cimg%20src%3Dx%3E&nombre=Intruso&motivo=otro&utm_source=qa")).toEqual({});
  });
});
