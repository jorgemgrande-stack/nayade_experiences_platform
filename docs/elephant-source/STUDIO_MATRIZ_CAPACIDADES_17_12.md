# Studio — matriz de capacidades observadas (Portada y página de demostración) — 17/12/2026

Recuento actual de Portada: **26 bloques en 9 secciones originales** (evidencia en la memoria del proyecto: `portada-comparativa-recuento-17-12`). Todo lo observado se hizo desde la interfaz de Studio, en borrador, sin publicar.

| # | Capacidad necesaria | Estado | Evidencia / acción |
|---|---|---|---|
| CAP-01 | Texto enriquecido, títulos, botones, tarjetas, tabla de precios, acordeón, pestañas, galería, imagen+texto | ✅ existe | Portada de 26 bloques reproduce las 9 secciones; sin desbordes a 1280/768/390 |
| CAP-02 | Tarifas y condiciones intactas (periodo, IVA, nota de facturación) | ✅ existe | Campos «Nota de facturación» y periodo del plan en el inspector; 29/279, 79/759, 199/1.899 |
| CAP-03 | Destino de botón = otra página del sitio | ✅ existe | `/solicitar-demostracion` vinculado en el 2.º botón de Enterprise |
| CAP-04 | Destino libre (URL) en el **segundo** botón de un plan | ⚠️ hueco | El primero tiene «Otra dirección»; el segundo solo páginas. Corrección genérica pendiente (no hecha) |
| CAP-05 | Imagen real de la biblioteca en tarjetas | ✅ existe | Biblioteca Multimedia (`producto_panel-*`) |
| CAP-06 | Icono por tarjeta | ⚠️ hueco | Las tarjetas de la demo no tienen icono (el original sí) |
| CAP-07 | Formulario: campos, orden, obligatoriedad, opciones, validación servidor | ✅ existe | Bloque «Formulario a medida» (ya existente) |
| CAP-07b | Consentimiento comercial opcional, separado y trazable | 🟡 PR #1425 (borrador) | CI de validación previa y secretos en verde; MySQL formularios 8/8; sin fusionar |
| CAP-08 | Ajuste **solo móvil** de la altura de tarjetas (imagen, columnas, carrusel) | ⚠️ hueco | Por dispositivo solo hay tamaño/interlineado de título y texto, alineación y espacio interior arriba/abajo. «Presentación» (rejilla/carrusel), «Tarjetas por fila», «Diseño de la tarjeta» y proporción de imagen valen para los **tres** tamaños («Todavía iguales en los tres tamaños»). Probado: texto «Pequeño» solo en móvil en el bloque de 5 tarjetas no cambió ninguna altura (2.527 px a 390); revertido y guardado. Propuesta genérica: «Presentación» y «Altura/proporción de imagen» por dispositivo |
| CAP-09 | Estado vacío de bloques con datos (fuentes D1/D2) | 📐 diseñado | Ver abajo |
| CAP-10 | Contratar con tarifa válida (D2) | 🟡 PR #1421 (borrador) | Autoridad persistente, revalidación apagada; pendiente revisión de Stripe (`D2_REVISION_STRIPE_PREVIA.md`) |
| CAP-11 | Publicar la página de demostración | ⏸ decisión | Mientras sea borrador privado, «Solicitar demostración» llevaría a una página inexistente en público |

## Estado vacío (coordinado con el documento de Studio)
Convención ya vigente en Studio (bloque «Próximas fechas»: campo `emptyText`, «si lo dejas vacío, el bloque no se muestra»). D1/D2 la adoptan sin inventar otra:
1. **Público:** sin filas visibles para la audiencia (`isVisibleTo`: solo publicadas y activas) → si el bloque tiene `emptyText`, se muestra ese texto; si no, el bloque **no se renderiza**. Nunca se muestran filas en borrador ni un esqueleto vacío.
2. **Vista previa privada autorizada (`owner_preview`):** se muestran los borradores con su aviso (`draftNotice`) y, si no hay filas, un aviso de «sin datos» en lugar de ocultar el bloque (para que quien edita sepa por qué no se ve).
3. **Fuente caída o concesión revocada:** igual que vacío en público (sin error visible y sin filtrar el motivo); en el panel, mensaje accionable.
4. **Catálogo de planes (D2):** tarifa inválida, retirada o sin proyección → el bloque no muestra importe (nunca uno antiguo en caché más allá del TTL) y el botón de contratar queda como «Solicitar» (solo solicitud).
Pendiente: el campo `emptyText` hoy solo existe en «Próximas fechas»; extenderlo a los bloques ligados a datos es corrección genérica de Studio (no hecha), a coordinar con quien lleve el documento de Studio.
