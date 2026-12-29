/** Inicio y Pendientes de la referencia: reutiliza los fixtures de e2e (Node 22 lee TypeScript sin transformar). */
import { dataFor } from "../../../e2e/fixtures/admin2-inicio-mocks.ts";

const PERFIL = { completa: "completa", web: "web", minima: "vacio" };

// Admin 3.0: estos perfiles declaran sus propias licencias; no se les pisan con las de «completa».
const PROPIOS = new Set(["academia", "solostudio", "solovoz", "solorecepcion", "solowhatsapp", "connect", "ecosistema", "restringido"]);
export default (esc) => (PROPIOS.has(esc.id) ? {} : dataFor(PERFIL[esc.id] ?? "completa"));
