/** Inicio y Pendientes de la referencia: reutiliza los fixtures de e2e (Node 22 lee TypeScript sin transformar). */
import { dataFor } from "../../../e2e/fixtures/admin2-inicio-mocks.ts";

const PERFIL = { completa: "completa", web: "web", minima: "vacio" };

export default (esc) => dataFor(PERFIL[esc.id] ?? "completa");
