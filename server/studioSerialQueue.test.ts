import { describe, expect, it } from "vitest";
import { createSerialQueue } from "@shared/studio/serialQueue";

describe("cola en serie del guardado", () => {
  it("nunca ejecuta dos tareas a la vez y respeta el orden", async () => {
    const run = createSerialQueue<number>();
    let activas = 0;
    let maxActivas = 0;
    const orden: number[] = [];
    const tarea = (n: number, ms: number) => () =>
      (async () => {
        activas++;
        maxActivas = Math.max(maxActivas, activas);
        await new Promise((r) => setTimeout(r, ms));
        orden.push(n);
        activas--;
        return n;
      })();
    const res = await Promise.all([run(tarea(1, 30)), run(tarea(2, 5)), run(tarea(3, 1))]);
    expect(res).toEqual([1, 2, 3]);
    expect(orden).toEqual([1, 2, 3]);
    expect(maxActivas).toBe(1);
  });

  it("una tarea que falla no bloquea las siguientes", async () => {
    const run = createSerialQueue<string>();
    const a = run(() => Promise.reject(new Error("falla")));
    const b = run(() => Promise.resolve("ok"));
    await expect(a).rejects.toThrow("falla");
    await expect(b).resolves.toBe("ok");
  });

  it("la segunda tarea ve el efecto de la primera (token ya actualizado)", async () => {
    const run = createSerialQueue<string>();
    let token = "t0";
    const vistos: string[] = [];
    const guardar = (nuevo: string) => () =>
      (async () => {
        vistos.push(token);
        await new Promise((r) => setTimeout(r, 10));
        token = nuevo;
        return token;
      })();
    await Promise.all([run(guardar("t1")), run(guardar("t2"))]);
    expect(vistos).toEqual(["t0", "t1"]);
  });
});
