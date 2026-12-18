# Contratos de CAP-08 (alta con verificación) y CAP-09 (configurador) sobre los motores existentes

Solo pruebas y documentación (PR en borrador). No añade código de producto, ni altas reales, contratación, cobros, tarifas, analítica, ruta F ni variables. Datos ficticios, correo en memoria, sin red.

## CAP-08 · `/prueba-gratuita` sobre `server/trials`
Prueba: `server/trials/altaVerificacionContrato.test.ts` (8). Motor y rutas públicas existentes (`createPublicTrialRouter`).

| Estado de la página | Cómo se reconoce |
|---|---|
| pendiente («revisa tu correo») | `POST /` → 202 `pending_verification`; un único enlace al correo |
| lista | `POST /verify` → 200 `state: active` (o `activationPending: true` mientras se prepara) |
| caducada | 403 `invalid_link` con `renewable: true` (solo con el enlace en la mano); `/renew` manda otro al mismo correo |
| cerrada | 403 `invalid_link` SIN `renewable`: **idéntico a un enlace falso** (a propósito, no enumera) |
| límite | 429 `rate_limited` por IP (alta y reenvío) |

Observaciones (decisión de producto, no se han tocado):
1. «Cerrada» y «enlace falso» no se pueden distinguir desde la web: la página debe tener un único estado «enlace no válido o cerrado» (o cambiar el motor, con coste de enumeración).
2. El tope de reenvíos por solicitud y 24 h **no es visible**: la respuesta es 202 idéntica y simplemente no llega correo. Si la página debe mostrar «límite», hay que decidir qué se revela. El 429 por IP sí es visible.
3. El motor no valida el código de país contra una lista (`ZZ` pasa; más de 4 caracteres → 400): la lista de 18 países y prefijos es dato de la página o requiere validación nueva.
4. Sin aceptar las condiciones no hay alta (400); campo trampa `website` responde igual sin crear nada.
Pendiente de decisión: entorno aislado autorizado para probar con correo real, remitente/plantilla, valores de caducidad y reenvío (hoy 24 h, 2 min, 3/24 h), medición del embudo (CAP-13).

## CAP-09 · `/configurador` y `/contratacion` sobre `quote()` del catálogo
Prueba: `server/catalog/configuradorContrato.test.ts` (11). Una sola implementación del cálculo: la web no calcula.
- Importes publicados (§9.3): Essential mensual 29 € (+IVA aparte), Business anual 759 € (tarifa anual, no 12 × mensual), Enterprise «desde 199 €/mes» no contratable en línea (`not_available`).
- Céntimos enteros, resultado determinista, producto/plan desconocido → `ok:false` con motivo; cantidad mayor que 1 en un producto por empresa → error (nunca se multiplica).
- Estado en URL `?plan=&periodo=&items=&usuarios=`: **especificación ejecutable solo en la prueba** (traduce a `QuoteRequest`, descarta y avisa de lo inválido, sin datos personales). No existe aún en producto.
Observaciones: con el catálogo de serie, Essential y Business salen `request` (no `self_service`); el estado «contratable» depende del estado comercial del catálogo (ruta F / CAP-02), no del cotizador. Pendiente: quién firma las reglas de dependencia y límites, y los 10 casos del configurador actual con capturas.

---

## Actualización 18/12 · contraste con la web actual (solo lectura)

### CAP-08 · alta y verificación
- **Enlace cerrado, inválido o inexistente:** el motor devuelve el mismo cuerpo neutro (`403 invalid_link`, «El enlace no es válido o ha caducado») sin confirmar si existe cuenta ni exponer datos. Prueba en `altaVerificacionContrato.test.ts`.
- **Límite:** `429 rate_limited` con `Retry-After` (entero 1–3600 s) y sin datos privados. La espera/reintento solo se ofrece cuando llega esa cabecera/estado; la página actual ya lo trata («Vuelve a intentarlo dentro de un rato; tus datos siguen aquí»).
- **Países:** fuente canónica = la lista de 18 países con prefijo de la página `/prueba-gratuita` (ES, PT, AD, FR, IT, DE, GB, IE, NL, BE, CH, MX, AR, CO, CL, PE, UY, US). El motor solo valida `^[A-Z]{2}$` (acepta p. ej. «ZZ»). **Decisión pendiente (no se cambia por suposición):** si el servidor debe restringir a esos 18.

### CAP-09 · los 10 casos del configurador actual
Evidencia (capturas + JSON, fuera de git): `entrega_fidelidad/migracion-web-corporativa/EVIDENCIA-CAP09-configurador-actual-18-12/`. Solo lectura: no se contrató ni se envió nada.

| # | Caso | Web viva | `quote()` |
|---|---|---|---|
| 1 | Essential mensual | 29 €/mes | 29 € |
| 2 | Essential anual | 279 €/año | 279 € |
| 3 | Business mensual | 79 €/mes | 79 € |
| 4 | Business anual | 759 €/año | 759 € |
| 5 | Enterprise | desde 199 €/mes | 199 € (`not_available`) |
| 6 | Essential + Tax | 48 €/mes | 48 € |
| 7 | Business + Paquete Finance | 124 €/mes (ahorro 12 €) | 124 € |
| 8 | Business anual + Hotel Net | 759 €/año + 119 €/mes | 759 + 119 |
| 9 | Essential + Restaurant Net | 88 €/mes | 88 € |
| 10 | Business + Contratos y firma | 94 €/mes | 94 € |

**Importes: 10/10 coinciden** (prueba añadida). **Diferencia de estado documentada (sin decidir):** la web viva dice «Contratable directamente» para Essential/Business (casos 1-4, 6, 7, 10), mientras el catálogo de serie del repositorio da `request` (y `not_available` para el extra de firma, caso 10). Hotel/Restaurant Net: «bajo solicitud» en ambos. Corresponde a Dirección/Comercial decidir cuál es la fuente de verdad del estado contratable.

---

## Reconciliación pendiente (criterio de Dirección 18/12)

**Principio:** el catálogo central autorizado gobierna la futura contratación; ni el texto de la web viva ni un precio copiado. No se cambian ofertas, catálogo ni la ruta F, y no se habilita contratación hasta resolver lo siguiente.

| Producto / condición | Web viva | Catálogo de serie (repo) | Estado |
|---|---|---|---|
| Essential (mes/año) | «Contratable directamente» | `request` | Discrepancia: decidir fuente y estado |
| Business (mes/año) | «Contratable directamente» | `request` | Discrepancia |
| Enterprise | «desde 199 €», implantación asistida | `not_available` | Coincide en que no es autoservicio |
| Elephant Tax (connect-tax) | «Contratable directamente» | `request` | Discrepancia |
| Paquete Finance (connect-pack-finance) | «Contratación bajo solicitud» (con Business) | `request` | A confirmar con el catálogo central |
| Hotel Net / Restaurant Net | «Contratación bajo solicitud» | `request` | Coincide |
| Contratos y firma (extra-contracts-esign) | «Contratable directamente» | `not_available` | Discrepancia (la más fuerte) |
| Importes (10 casos) | — | — | Coinciden 10/10; no hay discrepancia de precio |
| Implantación | «se presupuesta aparte» | — | Sin importe en catálogo: confirmar |
| Hotel Net con plan anual | «Sin tarifa anual: se factura mensualmente» | — | Confirmar que es regla de catálogo, no de la web |

La web debe leer estado e importes del catálogo central (nunca copiarlos). Hasta resolverlo, `quote()` es el contrato de importes y el estado `contractable` queda sin decidir.

## Países (CAP-08): divergencia documentada, comportamiento sin cambios
- Motor: acepta cualquier código `^[A-Z]{2}$` (p. ej. «ZZ»).
- UI actual: 18 países (ES, PT, AD, FR, IT, DE, GB, IE, NL, BE, CH, MX, AR, CO, CL, PE, UY, US).
- No se restringe ni se amplía sin criterio de negocio validado. La prueba solo acredita que los 18 pasan; no afirma que el resto deba rechazarse.
