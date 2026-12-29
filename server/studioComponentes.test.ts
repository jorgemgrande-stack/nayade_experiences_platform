/** ES-039 · componentes personalizados y variantes: modelo, saneado, expansión, desvincular, ida y vuelta y avisos. Datos sintéticos. */
import { describe, it, expect } from "vitest";
import { createBlock, type PageBlock } from "../shared/pageBlocks";
import {
  applyComponent, buildDef, candidateFields, componentCycle, componentIssues, defOf, fieldKind, normalizeComp, pruneDef, remapInteractIds, safeLink, stripComp, withDef,
  type CompDef, type CompVariant,
} from "../shared/studio/components";
import { expandGlobalRefs, unlinkedCopy, type GlobalLookupEntry } from "../shared/studio/globalBlocks";
import { normalizeBlocks } from "./_core/pageBlocks";
import { blockToRowData, rowToBlock } from "./pageBuilderDb";
import { interactionProblems } from "../shared/studio/interactions";

const withId = <T extends PageBlock>(b: T, id: string): T => ({ ...b, id }) as T;
const cta = withId(createBlock("cta", { title: "Hola", text: "Texto base", buttonLabel: "Ver", buttonUrl: "/contacto" }) as PageBlock, "c1");
const pic = withId(createBlock("image", { imageUrl: "/files/1/a.jpg", alt: "Foto" } as never) as PageBlock, "p1");

function tabsComponent(): PageBlock[] {
  const tabs = withId(createBlock("tabs") as PageBlock, "t1");
  const click = (index: number) => ({ on: [{ id: `r${index}`, on: "click" as const, do: [{ kind: "selectTab" as const, target: "t1", index }] }] });
  const i1 = { ...withId(createBlock("icon", { label: "Uno" }) as PageBlock, "i1"), interact: click(0) } as PageBlock;
  const i2 = { ...withId(createBlock("icon", { label: "Dos" }) as PageBlock, "i2"), interact: click(1) } as PageBlock;
  const variants: CompVariant[] = [
    { id: "primera", name: "Primera activa", value: "0", overrides: [{ block: "i1", style: { background: "brand" } }, { block: "i2", style: { background: "none" } }] },
    { id: "segunda", name: "Segunda activa", value: "1", overrides: [{ block: "i2", style: { background: "brand" } }, { block: "i1", style: { background: "none" } }] },
  ];
  const def = buildDef([i1, i2, tabs], [{ name: "Etiqueta uno", type: "text", block: "i1", field: "label" }, { name: "Mostrar dos", type: "visibility", block: "i2", field: "" }], variants);
  return withDef([i1, i2, tabs], def);
}
const ref = (key: string, id: string, inst?: unknown) => ({ id, type: "global_ref", data: { globalKey: key, accent: "auto" }, ...(inst ? { comp: { inst } } : {}) }) as PageBlock;
const entry = (key: string, published: PageBlock[] | null, status: GlobalLookupEntry["status"] = "published"): GlobalLookupEntry => ({ key, name: `Comp ${key}`, status, published });
const lookupOf = (...e: GlobalLookupEntry[]) => (k: string) => e.find((x) => x.key === k);

describe("campos enlazables", () => {
  it("solo texto, enlace, imagen y color; nunca HTML ni código", () => {
    expect(fieldKind("title")).toBe("text");
    expect(fieldKind("buttonUrl")).toBe("link");
    expect(fieldKind("imageUrl")).toBe("image");
    expect(fieldKind("highlightColor")).toBe("color");
    for (const f of ["html", "code", "items", "columns", "__proto__", "a.b"]) expect(fieldKind(f)).toBeNull();
    expect(candidateFields(cta).map((c) => c.field).sort()).toEqual(["buttonLabel", "buttonUrl", "text", "title"]);
  });
  it("los enlaces peligrosos no pasan", () => {
    expect(safeLink("javascript:alert(1)")).toBe("");
    expect(safeLink("//evil.test")).toBe("");
    expect(safeLink("/contacto")).toBe("/contacto");
    expect(safeLink("https://ejemplo.test/a")).toBe("https://ejemplo.test/a");
  });
});

describe("saneado de comp (registro blockExt)", () => {
  it("descarta propiedades sin enlace válido, tipos que no casan e ids repetidos", () => {
    const c = normalizeComp({ def: { props: [
      { id: "a", name: "A", type: "text", binds: [{ block: "c1", field: "title" }] },
      { id: "a", name: "Repetida", type: "text", binds: [{ block: "c1", field: "text" }] },
      { id: "b", name: "Mala", type: "text", binds: [{ block: "c1", field: "html" }] },
      { id: "c", name: "Tipo", type: "image", binds: [{ block: "c1", field: "title" }] },
    ], variants: [{ id: "v", name: "V", overrides: [{ block: "c1", data: { buttonUrl: "javascript:x", html: "<b>" }, style: { background: "brand", radius: "zzz" } }] }] } });
    expect(c?.def?.props.map((p) => p.id)).toEqual(["a"]);
    expect(c?.def?.variants[0].overrides[0]).toEqual({ block: "c1", data: { buttonUrl: "" }, style: { background: "brand" } });
  });
  it("la instancia conserva valores, variante y clave de estado válidos", () => {
    const c = normalizeComp({ inst: { values: { a: "<b>Hola</b>", "MAL ID": "x" }, variant: "v", stateKey: "tab:@t1" } });
    expect(c?.inst).toEqual({ values: { a: "bHola/b" }, variant: "v", stateKey: "tab:@t1" });
    expect(normalizeComp({ inst: { stateKey: "no valida!" } })).toBeUndefined();
  });
  it("sobrevive a normalizeBlocks y a la fila publicada (guardar, reabrir y publicar)", () => {
    const master = tabsComponent();
    const [first] = normalizeBlocks(master);
    expect(first.comp?.def?.props).toHaveLength(2);
    const back = rowToBlock(blockToRowData(first)) as PageBlock;
    expect(back.comp).toEqual(first.comp);
    expect(Object.keys(back.data as object)).not.toContain("_comp");
    const [r] = normalizeBlocks([ref("menu", "r1", { values: { "etiqueta-uno": "Hola" }, variant: "primera", stateKey: "tab:@t1" })]);
    const rr = rowToBlock(blockToRowData(r)) as PageBlock;
    expect(rr.comp?.inst).toEqual({ values: { "etiqueta-uno": "Hola" }, variant: "primera", stateKey: "tab:@t1" });
  });
});

describe("instancia: herencia, valores y variantes", () => {
  const def = defOf(tabsComponent()) as CompDef;
  it("sin valores es idéntica al maestro; con valores solo cambia lo expuesto", () => {
    const base = applyComponent(tabsComponent(), def, undefined);
    expect(base).toHaveLength(3);
    expect(base[0].comp).toBeUndefined();
    const inst = applyComponent(tabsComponent(), def, { values: { "etiqueta-uno": "Inicio" } });
    expect((inst[0].data as { label: string }).label).toBe("Inicio");
    expect((inst[1].data as { label: string }).label).toBe("Dos");
  });
  it("la visibilidad oculta el bloque en la instancia", () => {
    const out = applyComponent(tabsComponent(), def, { values: { "mostrar-dos": "hidden" } });
    expect(out.map((b) => b.id)).toEqual(["i1", "t1"]);
  });
  it("variante fija: estilos propios; maestro intacto", () => {
    const master = tabsComponent();
    const out = applyComponent(master, def, { variant: "segunda" });
    expect(out[1].style?.background).toBe("brand");
    expect(out[0].style?.background).toBe("none");
    expect(master[1].style).toBeUndefined();
  });
  it("valores peligrosos se vuelven a sanear al aplicar", () => {
    const d = buildDef([cta], [{ name: "Destino", type: "link", block: "c1", field: "buttonUrl" }]);
    const out = applyComponent([cta], d, { values: { destino: "javascript:alert(1)" } });
    // Un valor no válido se ignora: se queda el del maestro
    expect((out[0].data as { buttonUrl: string }).buttonUrl).toBe("/contacto");
  });
});

describe("caso de prueba: pestañas con selector externo por estado", () => {
  const master = tabsComponent();
  const lookup = lookupOf(entry("menu", master));
  it("cada uso mueve SUS pestañas (ids con prefijo) y la variante sigue el estado de la pestaña", () => {
    const page = [ref("menu", "ra", { stateKey: "tab:@t1" }), ref("menu", "rb", { stateKey: "tab:@t1" })];
    const out = expandGlobalRefs(page, lookup, "flat");
    expect(out).toHaveLength(6);
    const a = out.filter((b) => b.id.startsWith("ra."));
    const icon = a.find((b) => b.id === "ra.i2")!;
    expect(icon.interact?.on?.[0].do[0].target).toBe("ra.t1");
    expect(icon.interact?.react?.map((r) => [r.key, r.is, r.style?.background])).toEqual([["tab:ra.t1", "0", "none"], ["tab:ra.t1", "1", "brand"]]);
    const b = out.find((x) => x.id === "rb.i1")!;
    expect(b.interact?.on?.[0].do[0].target).toBe("rb.t1");
    // Sin avisos de destinos rotos en la página expandida
    expect(interactionProblems(out).filter((p) => p.code === "target-missing")).toEqual([]);
  });
  it("en el lienzo (annotate) lleva lo mismo resuelto", () => {
    const [r] = expandGlobalRefs([ref("menu", "ra", { variant: "primera" })], lookup, "annotate");
    const resolved = (r.data as { resolved: PageBlock[] }).resolved;
    expect(resolved[0].style?.background).toBe("brand");
  });
  it("desvincular deja bloques normales con valores aplicados e interacciones sobre la copia", () => {
    const r = ref("menu", "ra", { values: { "etiqueta-uno": "Inicio", "mostrar-dos": "hidden" }, variant: "primera" }) as never;
    const copy = unlinkedCopy(r, master);
    expect(copy).toHaveLength(2);
    expect(copy.every((b) => !b.comp)).toBe(true);
    expect((copy[0].data as { label: string }).label).toBe("Inicio");
    const tabs = copy.find((b) => b.type === "tabs")!;
    expect(copy[0].interact?.on?.[0].do[0].target).toBe(tabs.id);
    expect(tabs.id).not.toBe("t1");
  });
  it("editar el maestro actualiza todas las instancias", () => {
    const edited = master.map((b) => (b.id === "i1" ? ({ ...b, data: { ...(b.data as object), label: "Nuevo" } } as PageBlock) : b));
    const out = expandGlobalRefs([ref("menu", "ra"), ref("menu", "rb")], lookupOf(entry("menu", edited)), "flat");
    expect(out.filter((b) => b.id.endsWith(".i1")).map((b) => (b.data as { label: string }).label)).toEqual(["Nuevo", "Nuevo"]);
  });
  it("una página sin componentes se expande igual que antes", () => {
    const plain = [cta];
    const out = expandGlobalRefs([ref("x", "rx")], lookupOf(entry("x", plain)), "flat");
    expect(out[0].id).toBe("rx.c1");
    expect((out[0].data as { title: string }).title).toBe("Hola");
  });
});

describe("mantenimiento y avisos", () => {
  it("pruneDef quita enlaces a bloques borrados", () => {
    const m = tabsComponent().filter((b) => b.id !== "i2");
    const pruned = pruneDef(m);
    expect(defOf(pruned)?.props.map((p) => p.id)).toEqual(["etiqueta-uno"]);
    expect(defOf(pruned)?.variants[0].overrides.map((o) => o.block)).toEqual(["i1"]);
    expect(stripComp(pruned).every((b) => !b.comp)).toBe(true);
  });
  it("detecta ciclos y referencias rotas sin colgarse", () => {
    const a = entry("a", [ref("b", "x")]);
    const b = entry("b", [ref("a", "y")]);
    const lk = lookupOf(a, b);
    expect(componentCycle("a", lk)).toBe(true);
    expect(componentCycle("menu", lookupOf(entry("menu", tabsComponent())))).toBe(false);
    expect(componentCycle("a", lookupOf(entry("a", [ref("nada", "z")])))).toBe(false);
    expect(componentIssues([ref("a", "p1")], lk).some((i) => i.blocking)).toBe(true);
    // Expandir no recorre referencias anidadas: no hay bucle infinito
    expect(expandGlobalRefs([ref("a", "p1")], lk, "flat")).toHaveLength(1);
  });
  it("avisa de valores, variantes y pestañas que el componente ya no tiene", () => {
    const issues = componentIssues([ref("menu", "r1", { values: { fantasma: "x" }, variant: "borrada", stateKey: "tab:@zzz" })], lookupOf(entry("menu", tabsComponent())));
    expect(issues).toHaveLength(3);
    expect(componentIssues([ref("menu", "r1", { values: { "etiqueta-uno": "x" }, stateKey: "tab:@t1" })], lookupOf(entry("menu", tabsComponent())))).toEqual([]);
  });
  it("remapInteractIds respeta destinos externos", () => {
    const b = { ...cta, interact: { on: [{ id: "r", on: "click", do: [{ kind: "show", target: "fuera" }, { kind: "show", target: "dentro" }] }] } } as PageBlock;
    const out = remapInteractIds([b], (id) => (id === "dentro" ? "x.dentro" : undefined));
    expect(out[0].interact?.on?.[0].do.map((a) => a.target)).toEqual(["fuera", "x.dentro"]);
  });
  it("las imágenes se exponen como propiedad de tipo imagen", () => {
    const d = buildDef([pic], [{ name: "Foto", type: "image", block: "p1", field: "imageUrl" }]);
    expect(normalizeComp({ def: d })?.def?.props[0].type).toBe("image");
  });
});
