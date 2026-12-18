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
