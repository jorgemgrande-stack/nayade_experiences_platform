import { describe, expect, it } from "vitest";
import { pickContact } from "./contacts";

describe("asociar teléfono con ficha", () => {
  it("coincidencia exacta con prefijo gana aunque haya otra con las mismas 9 cifras", () => {
    const rows = [{ id: 1, name: "Extranjero", phone: "+44 600 111 222" }, { id: 2, name: "Local", phone: "600111222" }];
    expect(pickContact("34600111222", rows)).toEqual({ ref: "client:2", name: "Local" });
  });
  it("un único candidato por sufijo se asocia; varios sin exacta, no (ambiguo)", () => {
    expect(pickContact("34600111222", [{ id: 3, name: "Solo", phone: "0034 600 111 222" }])).toMatchObject({ ref: "client:3" });
    expect(pickContact("34600111222", [{ id: 4, name: "A", phone: "+49 600111222" }, { id: 5, name: "B", phone: "+44 600111222" }])).toBeNull();
  });
});
