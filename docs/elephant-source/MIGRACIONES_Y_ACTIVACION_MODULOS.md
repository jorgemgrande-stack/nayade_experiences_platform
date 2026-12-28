# Migraciones y activación de módulos (Elephant Voice, Reception AI, Aportaciones)

Documento operativo. Escrito el 25/12/2026 tras el error 412 de Elephant Voice en `big-elephant`.

## Qué pasa de verdad (no suponer)

1. **`desplegar-core` NO aplica migraciones.** Sube solo el código. Las migraciones de empresa se aplican con acciones aparte:
   `migraciones-simulacion` → `migraciones-aplicar` (`only=<empresa>`, obligatorio y una sola) → `verificar-migraciones`.
   Ver `docs/runbooks/COPIA_Y_RESTAURACION_POR_EMPRESA.md`.
   (La acción ordinaria `publicar` sí aplica migraciones **aditivas**, pero una migración con `DROP CHECK`/reescritura de restricciones
   no cuenta como aditiva y exige la vía extraordinaria.)
2. **`migraciones-aplicar` aplica TODO lo pendiente en orden** y no permite elegir una sola migración; además el verificador de huecos
   obliga a arrastrar las anteriores. Aplicar la 0110 en una empresa que está en la 0105 arrastra 0106-0109, que son de otros módulos.
3. **Un tenant nuevo** recibe el esquema de la imagen del **plano de control** (baseline + `db/migrations` de esa imagen:
   `server/controlPlane/main.ts` → `MysqlSchemaApplier`). Si el plano de control no se ha redesplegado, una empresa recién creada
   nace con migraciones antiguas aunque Core ya sea nuevo. Antes de dar de alta clientes de un módulo con migración nueva:
   `desplegar-controlplane` con el mismo SHA y comprobar `verificar-migraciones` en la empresa creada.
4. **Un tenant existente que contrata un módulo** no recibe migraciones por contratar: la licencia solo abre capacidades. La tabla
   no equivale a la activación comercial, ni la activación a la tabla.
5. **Sí, Core puede dejar capacidades accesibles sin estructuras compatibles** (ocurrió con Elephant Voice en `big-elephant`).

## Qué exige cada módulo

| Módulo | Migraciones imprescindibles | Notas |
|---|---|---|
| Elephant Voice (centralita) | 0102 numeración, 0103 consumo de llamadas, **0110** llamadas consolidadas | 0107 (socios) solo para el programa de socios, no para la centralita |
| Elephant Reception AI | **0109** (columnas de vínculo en `vapi_calls`) | Sin 0109 NO degrada: fallan el alta de llamadas del webhook de Vapi, el historial y la actividad de Elea (confirmado por la ventana Voice). Antes de activarlo en otra empresa hay que aplicar la 0109. El complemento en el historial de Phone sí es tolerante (try/catch). Voice añade su propia comprobación de solo lectura (`voiceSetup.receptionStates`) |
| Aportaciones (Quantum) | 0106, 0108 | Modifican la restricción `chk_payment_checkouts_kind` de `payment_checkouts` (DROP CHECK + ADD CHECK): tabla de cobros, no se aplican en masa |

## Protección implementada (esta entrega)

- `zadarma.phoneSchema` (solo lectura, `information_schema`) devuelve `{ ready, missing:[{migration, what[]}], checked }`.
  La pantalla Elephant Voice lo consulta **antes** de pedir datos: si se comprobó que falta algo muestra «Elephant Voice se está
  preparando» con un mensaje comprensible, detalles técnicos plegados para soporte y «Comprobar de nuevo»; no lanza consultas
  incompatibles y el aviso de llamada entrante deja de consultar cada 3 s. Si la comprobación no pudo hacerse, no bloquea nada.
- El error «falta aplicar la actualización» ahora nombra la migración **de la tabla que falta** (antes decía siempre 0102).
- El resto de módulos del panel no se ven afectados.
- Datos: ninguna escritura. Ver `shared/phoneSchema.ts` (requisitos) y `server/zadarma/phoneSchema.test.ts`.

## Reglas de despliegue (actualizadas)

Antes de `desplegar-core` con código que depende de una migración:
1. `migraciones-simulacion` en production y leer, por empresa, `pendientes`.
2. Si el módulo ya está contratado en alguna empresa, aplicar la migración **en esa empresa** (`only=`) con copia previa verificada, **antes** o inmediatamente después del código; nunca dejar el código solo.
3. Si ninguna empresa lo ha contratado, puede quedar pendiente: la pantalla lo detecta y lo explica (protección anterior).
4. Tras desplegar: una lectura del módulo en una empresa que lo use; un 412 es síntoma de migración pendiente.

Identificación inequívoca de ejecuciones (varias ventanas a la vez): usar `scripts/deploy/es-dispatch.sh <entorno> <acción> <SHA-40>
[empresas]`. Toma el id de la URL que devuelve `gh workflow run` (no «la última ejecución»), exige que el título sea exactamente
`<acción> · <entorno> · <SHA>` y la rama `integration/elephant-source`, y devuelve éxito solo si **esa** ejecución termina en
`success`. No avanzar al paso siguiente si devuelve otra cosa.
