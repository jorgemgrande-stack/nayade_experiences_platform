# Evaluación: importación de Studio como herramienta del ADMIN

**Pregunta.** ¿Encaja de forma natural en el admin de Elephant Studio ofrecer la importación (documento JSON/ZIP → ensayo → aplicar) como herramienta reutilizable de migración para futuros clientes? Solo evaluación; no hay UI.

## Encaje
**Sí, con alcance acotado.** El motor ya es una función de servidor por tenant (`runStudioImport`, `server/studioImport/`), escribe solo a través de puertos ligados al tenant, es idempotente, genera informe y deja auditoría (`studio_import_runs`). Una pantalla «Importar contenidos» encaja bien en la misma sección del Studio donde viven las páginas y la biblioteca de medios, y cumple el principio de equivalencia humano/IA (P0): lo que hoy hace la CLI debería poder hacerlo una persona desde la interfaz.

## Cómo sería
- **Permiso.** Uno nuevo y explícito (`studio.import`), solo para administradores de empresa; no se cuelga de «editar páginas», porque puede crear decenas de páginas y traer ficheros de Internet. Solo borradores, sin publicar desde el importador.
- **Entrada.** Subida de un `.json` (formato versionado, ya con JSON Schema publicado) o de un `.zip` con `documento-*.json` (modo lote). Validación inmediata en el cliente y en el servidor con los mismos validadores (`shared/studioImport.ts`).
- **Flujo.** Subir → validación (errores con ruta) → **ensayo obligatorio** con informe (nuevas, sin cambios, conflictos, duplicados de medios) → confirmación explícita («Se crearán N borradores, M medios») → aplicar → informe descargable y enlace a los borradores. Con lote: piloto primero, reanudar y verificar, usando el estado guardado en BD en vez de un fichero local.
- **Límites.** Subida ≤ 10 MB de JSON/ZIP (descomprimido ≤ 50 MB, ≤ 200 entradas, sin rutas fuera del ZIP ni enlaces simbólicos); respetar los límites del formato (500 medios, 200 páginas por documento); un solo trabajo de importación simultáneo por empresa; ejecución como trabajo en segundo plano con progreso (la descarga de medios puede durar minutos).

## Riesgos
- **SSRF.** El importador descarga URLs aportadas por el usuario. Ya existe defensa (solo https, resolución DNS validada contra redes privadas/metadatos, redirecciones revalidadas, tipos y tamaños limitados, sin credenciales en URL); en un endpoint web hay que mantenerla íntegra, añadir limitación de frecuencia y una lista opcional de dominios permitidos por empresa, y no exponer nunca el modo de pruebas.
- **Almacenamiento.** Un usuario con el permiso podría llenar el almacén de la empresa: cuota por importación y por empresa, deduplicación por hash (ya existe) y registro de propietario `studio-import/<runId>` para poder revertir.
- **Contenido.** HTML importado: pasa por `normalizeBlocks` (saneado del Studio); mantener. Documentos ZIP: protección contra «zip bomb» y nombres maliciosos.
- **Daño por error.** Mitigado por ensayo obligatorio, solo-borrador, negativa ante conflictos y auditoría; la reversión es descartar borradores.

## Esfuerzo estimado
Un PR en tres tramos: (1) procedimientos tRPC `studioImport.{rehearse,apply,status}` + permiso + trabajo en segundo plano y estado en BD (≈ 2-3 días); (2) UI de subida, ensayo, confirmación e informe (≈ 3 días); (3) ZIP, cuotas, limitación y pruebas e2e (≈ 2 días). Total ≈ 1,5-2 semanas de una persona, sin migración del motor.

## Recomendación
**Posponer la UI y mantener la CLI** para la migración actual (un operador con ensayo, piloto y verificación por lotes es suficiente y más seguro). **Construir la pantalla cuando haya un segundo cliente a migrar o petición comercial**, empezando por el tramo 1 (permiso + ensayo/aplicar de un único JSON) y dejando ZIP/lote para después. Antes de exponerlo, revisar SSRF y cuotas como requisito de entrada.
