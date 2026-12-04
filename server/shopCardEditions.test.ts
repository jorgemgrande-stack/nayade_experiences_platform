import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { nextByProduct } from "./shopCardEditions";

const e = (experienceId: number, startsAt: number, state = "open") => ({ experienceId, startsAt, endsAt: null, timezone: "Europe/Madrid", datePrecision: "exact", mode: "online" as const, locationNote: "Zoom", seatsLeft: null, state });
const read = (p: string) => fs.readFileSync(path.join(__dirname, "..", p), "utf8");

describe("tarjetas de la tienda", () => {
  it("una próxima convocatoria por producto: la primera por fecha que no esté cerrada", () => {
    const map = nextByProduct([e(1, 10, "closed"), e(1, 20), e(2, 25, "waitlist"), e(1, 30)]);
    expect(map.get(1)?.startsAt).toBe(20);
    expect(map.get(2)?.startsAt).toBe(25);
    expect(map.size).toBe(2);
  });

  it("el catálogo se carga entero sin «Cargar más» y con orden estable", () => {
    const shop = read("client/src/pages/Shop.tsx");
    expect(shop).not.toContain("t.loadMore");
    expect(shop).toContain("if (hasMore && !loadingMore) setPages((n) => n + 1);");
    expect(shop).toContain("aspect-[163/100]");
    const db = read("server/db.ts");
    expect(db).toContain(".orderBy(experiences.sortOrder, experiences.id)");
    expect(db).toContain(".orderBy(categories.sortOrder, categories.id)");
  });
});
