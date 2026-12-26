/** Listado y ficha de clientes de la referencia (solo en el escenario completo; el web no tiene CRM). */
import { clientesMocks } from "../../../e2e/fixtures/admin2-clientes-mocks.ts";

export default (esc) => (esc.id === "completa" ? clientesMocks : {});
