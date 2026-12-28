/** Cobros con incidencia (/admin/pagos/incidencias). */
export default {
  title: "Cobros con incidencia",
  intro: "Cobros que necesitan a una persona. Nada se cobra ni se devuelve solo. Los textos del último error están en español.",
  loading: "Cargando...",
  error: "No se han podido cargar las incidencias",
  empty: "No hay cobros con incidencia.",
  col: { company: "Empresa", date: "Fecha", order: "Pedido", amount: "Importe", gateway: "Pasarela", type: "Tipo", state: "Estado", attempts: "Intentos", lastError: "Último error", action: "Acción pendiente" },
  type: {
    charged_without_service: "Cobrado sin servicio",
    double_charge: "Doble cargo",
    charge_on_cancelled: "Cobro sobre anulado",
    step_failed: "Paso sin completar",
    unknown_result: "Resultado desconocido",
    mail_blocked: "Correo no enviado",
    retrying: "Reintentando",
  },
  state: { failed: "Fallido", unknown: "Desconocido", blocked: "Retenido", pending: "Pendiente", review: "A revisar", open: "Abierto" },
  action: {
    charged_without_service: "Comprueba el cargo en la pasarela y atiende el pedido a mano o devuélvelo.",
    double_charge: "Comprueba los dos cargos en la pasarela y devuelve el que sobre.",
    charge_on_cancelled: "Decide si se devuelve el importe o se atiende la reserva.",
    step_failed: "Completa el paso a mano desde la ficha.",
    unknown_result: "Comprueba si salió antes de repetirlo.",
    mail_blocked: "Contacta con el cliente si todavía corresponde.",
    retrying: "Se está reintentando solo; revisa si sigue así.",
  },
};
