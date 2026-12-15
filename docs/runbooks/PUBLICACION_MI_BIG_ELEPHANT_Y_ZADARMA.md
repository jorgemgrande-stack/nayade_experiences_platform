# Publicación de Mi Big Elephant y de Zadarma (dos publicaciones, cuatro fusiones)

Estado: **procedimiento definitivo, NO ejecutado en ningún entorno** (15/12/2026). Ensayado en local con MySQL aislado: ver [«Ensayo de despliegue»](#13-ensayo-realizado-y-qué-demuestra) y `scripts/ensayo-despliegue/`.
Es un documento de **operación**: no contiene secretos ni valores reales (solo nombres de variables). Cualquier valor se introduce en Railway por la persona autorizada y no se guarda en el repositorio.

| Publicación | Core (público) | CRM (privado) | Registro | Empresa (carril `db/migrations`) |
|---|---|---|---|---|
| **1 · Mi Big Elephant** | #1344 `feat/mi-big-elephant` | #289 `feat/mi-big-elephant` | `0021_internal_license_class` | ninguna |
| **2 · Zadarma (Elephant Connect)** | #1293 `feat/zadarma-connect` (apilada sobre #1344) | #288 `feat/zadarma-central` | `0022_zadarma_accounts`, `0023_zadarma_partner_program` | `0102_zadarma_numeracion` |

Base de ambas: `integration/elephant-source` (registro en `0020`, empresa en `0101`).

---

## 0. Qué hay que saber antes de empezar (las cuatro cosas que cambian el plan)

1. **Live se publica solo; production, para estas dos publicaciones, NO.** El clasificador de despliegues (`scripts/deploy/esRailway.ts changes --production`, el mismo criterio de `release-plan`) marca **ambas** publicaciones como *extraordinarias*:
   - Publicación 1: `server/localAuth.ts` (autenticación y sesiones: ruta crítica) y sentencias `DELETE` en `server/internalTenants/budgets.ts` y `capabilities.ts` (operación sobre datos).
   - Publicación 2 (respecto de la 1): `.gitleaks.toml` (control de secretos; solo añade excepciones de valores ficticios de pruebas históricas) y `DELETE` en `server/zadarma/store.ts` (quitar una asignación o una plantilla de SMS).
   Consecuencia: la cadena automática publicará en **live** y dejará **production «NO PUBLICADO — bloqueado (protegido)»**. Para production hace falta la **aprobación del propietario** y lanzar `aplicar-production` con el commit exacto (sección 6.3). Lo aprobado se liga al contenido del fichero: la aprobación de `localAuth.ts`, `budgets.ts` y `capabilities.ts` en la publicación 1 sigue valiendo en la 2 si esos ficheros no vuelven a cambiar.
   Medido el 15/12/2026 contra `166fbbf2` (punta de `integration/elephant-source`). **Repetir la medición justo antes de fusionar** (sección 6.1): si la base avanza, el resultado puede cambiar.
2. **Los CRM (#289 y #288) son ordinarios** (`crm-changes --production`: «cambio ordinario»): se publican solos en production, pero **solo el commit del CRM que superó live junto con un commit concreto del Core** (estado `elephant-source/crm-live`). No fusionar un CRM antes de que su Core esté publicado y verificado (sección 5).
3. **La publicación 1 no depende de la 2** (sección 5.3), y la 2 exige la 1 (sección 5.2). Se puede publicar la 1 y esperar semanas con la 2.
4. **Todo viaja apagado.** Sin `CORPORATE_ACCESS_SECRET`, el acceso corporativo queda cerrado; sin `ZADARMA_MODE`, la telefonía está `off`. Publicar no activa nada comercial ni real: activar es un acto posterior de Dirección (sección 11).

---

## 1. Servicios afectados

Fuente: `deploy/railway/elephant-source.deploy.json` (proyecto de Railway de Elephant Source, entornos `live` y `production`) y `.github/workflows/deploy-elephant-source.yml`.

| Servicio de Railway | Pub. 1 | Pub. 2 | Qué cambia | Cómo se publica |
|---|---|---|---|---|
| `controlplane` (plano de control, `/cp/v1`) | Sí | Sí | 1: API `/internal-tenants`, acceso corporativo, alertas de «Mis recursos». 2: `/telephony/*`, índice global de cuentas, programa de socios cifrado | `publicar` / `aplicar-production` |
| `core` (aplicación de las empresas: paneles, `/_corp/enter`, tRPC) | Sí | Sí | 1: canje del pase corporativo, barra corporativa, permisos de Studio. 2: router `zadarma`, módulo Telefonía | idem |
| `core-gateway` | Redespliegue sin cambios | Redespliegue sin cambios | Mismo export; `publicar` despliega los tres servicios del Core a la vez | idem |
| `crm` (administrador central, repositorio `big-elephant-crm`) | Sí (#289) | Sí (#288) | 1: sección «Mi Big Elephant». 2: sección «Telefonía» | cadena `publicacion.yml` tras fusionar en el CRM (sección 6.2) |
| `restore-drill` | Sí (imagen) | Sí (imagen) | Lleva `.mig/` y `dist-cp/backup-job.js` **de ese commit**: es quien ejecuta las migraciones | lo despliega la propia acción de migraciones |
| `backup-job` | No se redespliega | No se redespliega | Sigue con su imagen; no se ve afectado por tablas nuevas (copia todas las tablas de cada base) | solo `preparar-production` |
| `web` (bigelephant-web) | No | No | Nada | — |

Bases de datos: **registro** (`es_registry`: 0021, 0022, 0023), **CRM comercial** (`es_crm`: sin migraciones nuevas en el carril del CRM; `git diff db/crm` vacío), **cada empresa** (`es_<empresa>`: `0102`).

## 2. Entornos y orden entre ellos

1. **`live` primero, siempre.** Cada fusión en `integration/elephant-source` publica en live **sin intervención**: copia de seguridad, migraciones del registro, del CRM y de las empresas, comprobación de exportaciones, despliegue de `controlplane`/`core`/`core-gateway` y, después, CRM y web (job `publicar-live` del CI).
2. **`production` solo con el mismo commit ya superado en live** (estado `elephant-source/live = success` y CI bloqueante en verde para ese SHA exacto). Para estas publicaciones, además, con aprobación (sección 0.1).
3. Lo que Dirección configure en live (variables, empresa interna de ensayo) **sirve de ensayo** de lo que hará en production, con valores **distintos** por entorno.

## 3. Variables de entorno

Solo nombres. Los valores los genera y escribe Dirección en el panel de Railway de **cada entorno**; ninguno va a un repositorio, documento, ticket o conversación. Los despliegues ordinarios **no tocan variables** (`PROTOCOLO_PUBLICACION.md`, barrera 5): hay que ponerlas a mano.

### 3.1 Publicación 1 — Mi Big Elephant

| Variable | Servicios | Obligatoria | Descripción |
|---|---|---|---|
| `CORPORATE_ACCESS_SECRET` | **`controlplane` y `core`**, mismo valor entre los dos **dentro de cada entorno** | Solo para usar el acceso corporativo | ≥ 32 caracteres. **Independiente** de `SUPPORT_JWT_SECRET` (nunca se reutiliza). **Distinta en `live` y en `production`.** Sin ella: el plano de control responde «no configurado» y el Core no monta `/_corp/enter`; el resto funciona igual. Generación y rotación: `ACCESO_CORPORATIVO_SECRETO.md` (48 bytes aleatorios en base64url, pegados directamente en Railway). |
| `MIBE_RESOURCE_EMAIL` | `controlplane` | No (**apagado por defecto**) | `off` (por defecto, o sin definir) · `simulated` (registra el aviso, no envía) · `live` (solo con `NODE_ENV=production`; hoy no hay transporte real). Dejar sin definir. |
| `CP_ALLOWED_ORIGINS` | `controlplane` | Ya existe | Debe incluir el origen del CRM para el regreso desde el panel interno. No cambia. |
| `SUPPORT_JWT_SECRET` | `controlplane`, `core` | Ya existe | No se toca. El soporte delegado sigue usándolo; el acceso corporativo, no. |

### 3.2 Publicación 2 — Zadarma

Todas son opcionales y su ausencia significa **apagado**. Se leen en `server/zadarma/runtime.ts` (Core) y `server/controlPlane/telephonyProvider.ts` (plano de control: solo para mostrar el estado coherente). Poner el **mismo valor en `core` y `controlplane`** cuando se definan.

| Variable | Servicios | Por defecto | Descripción |
|---|---|---|---|
| `ZADARMA_MODE` | core, controlplane | `off` | `off` · `simulated` · `live`. La configuración central solo puede **rebajar** el modo. |
| `ZADARMA_REAL_ACTIONS` | core, controlplane | sin definir | `1` abre la barrera global de acciones reales (compras, altas). Además la empresa debe estar en la lista siguiente. |
| `ZADARMA_PILOT_TENANTS` | core, controlplane | vacío | Empresas autorizadas para efectos reales (lista separada por comas; decide la plataforma, no la empresa). |
| `ZADARMA_SMS_ENABLED` | core, controlplane | sin definir | `1` abre SMS. |
| `ZADARMA_ORDER_COUNTRIES` | core, controlplane | ninguno | Países donde se permite contratar números (España está bloqueada en código). |
| `ZADARMA_MODALITIES` | core, controlplane | solo «cuenta existente» (en simulación, las del recorrido principal) | Modalidades de vinculación permitidas. |
| `ZADARMA_RATE_PER_MINUTE`, `ZADARMA_STATS_PER_MINUTE` | core | valores por defecto del código | Límites de llamadas al proveedor. |
| `ZADARMA_SIM_SCENARIO` | core | sin definir | **Solo simulación** (escenarios de fallo). No en production. |
| `ZADARMA_PARTNER_KEY`, `ZADARMA_PARTNER_SECRET` | core (y plano de control solo comprueba su presencia) | sin definir | Acceso de distribuidor del proveedor (alta de cuentas). **Aplazado**: no definir mientras el distribuidor siga fuera de alcance. Son secretos. |
| `ZADARMA_CATALOG_KEY`, `ZADARMA_CATALOG_SECRET` | core | sin definir | Claves de **solo consulta** del catálogo; opcionales. Secretos. |
| `PARTNER_LINK_URL`, `PROVIDER_ACCOUNT_CLAIM_URL` | core | `http://controlplane.railway.internal:4100/…` (red privada) | Dónde pide el Core el enlace de socio y reserva una cuenta. No cambiar salvo que cambie la red. |
| `SUPPORT_JWT_SECRET` | core **y** controlplane | Ya existe | Firma ambos canales Core ↔ plano de control (≥ 32 caracteres). Si falta en el plano de control, esos canales quedan cerrados. |
| `REGISTRY_KEYS`, `REGISTRY_ACTIVE_KEY_ID` | controlplane | Ya existen | El llavero del registro **también cifra el documento del programa de socios** (`telephony_partner_program`, AES-256-GCM, 0023). Sin llavero válido, `GET/PUT /telephony/partner-program` responde 409. **Rotar la clave activa sin conservar la anterior en `REGISTRY_KEYS` deja ese documento ilegible** (el código no inventa nada: devuelve «no legible» y permite reescribirlo). |

`ZADARMA_PILOT_KEY` / `ZADARMA_PILOT_SECRET` son del script local de lectura (`scripts/zadarma/pilot-readonly.ts`); **no** van a Railway.

### 3.3 Orden de configuración

1. **Antes de fusionar**: nada obligatorio. (Opcional, recomendado: definir `CORPORATE_ACCESS_SECRET` en `live`, en `controlplane` y `core`, para poder ensayar el acceso en cuanto se publique.)
2. **Tras publicar en live la publicación 1**: definir `CORPORATE_ACCESS_SECRET` en live (si no se hizo) → aprovisionar la empresa interna de live (sección 8) → comprobar el acceso.
3. **Antes de `aplicar-production` de la publicación 1**: definir `CORPORATE_ACCESS_SECRET` (valor **distinto** al de live) en `controlplane` y `core` de production. Un cambio de variable en Railway redespliega el servicio: hacerlo **en la misma sesión de trabajo** y con el healthcheck del servicio activo (el cambio entra con solape, sin hueco; sin healthcheck habría ≈ 6–7 s de corte por servicio, medido en el ensayo).
4. **Publicación 2**: no hay ninguna variable obligatoria. Las `ZADARMA_*` se definen solo cuando se decida pasar de `off` a `simulated`/`live` (sección 11).

## 4. Qué es automático y qué es de Dirección

| Paso | Quién | Cómo |
|---|---|---|
| Fusionar los cuatro PR (en el orden de la sección 5) | **Dirección** (o persona designada por ella; sin fusiones desatendidas) | GitHub, fusión **sin comprimir** (merge commit): el circuito rápido solo reutiliza la validación de PR en fusiones con dos padres |
| CI, publicación en live (copia, migraciones, código) | Automático | `publicacion.yml` / job `publicar-live` |
| CRM → live y production (ordinario) | Automático | Cadena `publicacion.yml` (`solo: crm`) tras el CI del CRM |
| Introducir `CORPORATE_ACCESS_SECRET` (live y production) | **Dirección** | Panel de Railway, valores distintos, sin dejar rastro |
| Introducir cualquier `ZADARMA_*` / claves del proveedor | **Dirección** | Panel de Railway (no antes de decidir activar) |
| **Aprobar** el cambio protegido de production y lanzar `aplicar-production` con el commit exacto | **Dirección / propietario** (administrador del repositorio) | `gh workflow run deploy-elephant-source.yml …` o la pestaña Actions (sección 6.3) |
| Designar la empresa interna (superadministrador con sesión) | **Dirección** (operador `superadmin`) | `PUT /cp/v1/internal-tenants/:id` (sección 8) |
| Rellenar el programa de socios, tarifas, atribuciones de Zadarma | **Dirección** | CRM → Telefonía (datos comerciales cifrados en el registro) |
| Verificaciones posteriores y reversión de código | Automático / ingeniería | Sección 9 y 10 |

---

## 5. Orden exacto de las fusiones y por qué

**Orden: #1344 → CRM #289 → #1293 → CRM #288.**

### 5.1 Justificación por dependencias

1. **#1344 (Core, registro 0021) va primero.** Contiene la API `/cp/v1/internal-tenants`, el canje `/_corp/enter` y la migración 0021. Es la única que **no depende de nada** (su base ya está al día: `merge-base` con `integration/elephant-source` = su punta).
2. **CRM #289 va después.** Su sección «Mi Big Elephant» llama a `GET /internal-tenants` y a `/internal-tenants/:id/…`. Con el Core nuevo ausente esas llamadas darían 404; el CRM las captura y **oculta la sección** (`App.tsx`, `.catch(() => setMiBeModules([]))`), así que no se rompe, pero la sección sería inútil. **CRM nuevo + Core viejo: degrada sin error; Core nuevo + CRM viejo: no hay diferencia visible** (el CRM viejo no conoce los endpoints nuevos). Por eso el orden Core → CRM.
3. **#1293 va tercera y exige #1344.** Está **apilada**: su rama contiene la de #1344 (`merge: feat/mi-big-elephant en feat/zadarma-connect`) porque su registro `0022` parte de `0021` (el marcador `registry_meta.schema_version` avanza de `0021` a `0022` a `0023`; el aplicador solo avanza el marcador en orden). Publicar #1293 sin #1344 haría que `0022` se aplicase sobre un registro en `0020`: el plan lo vería como `0021, 0022, 0023` y publicaría Mi Big Elephant sin querer.
4. **CRM #288 va el último.** Su sección «Telefonía» consume `/cp/v1/telephony/*` (Core #1293). Con el Core ausente, la sección muestra error de carga; con el Core presente y apagado (`off`) muestra «Desactivado».
5. **#289 y #288 no tienen conflicto entre sí** (`git merge-tree` limpio), aunque tocan los mismos ficheros de navegación (`router.ts`, `Shell.tsx`, `navLayout.ts`, `shell.test.ts`): el orden evita cualquier arreglo manual; si GitHub los marcase en conflicto tras fusionar el primero, actualizar la rama del segundo con la base.

### 5.2 La publicación 2 requiere la 1

- Migraciones: `0021 → 0022 → 0023` en el registro (marcador encadenado) y `0102` en las empresas.
- Código: el arnés del Core de #1293 incluye todo #1344 (router corporativo, `internal-tenants`).
- Al fusionar #1344 **con merge commit**, el PR #1293 pasa a mostrar solo sus propios commits. Si hubiera conflicto: actualizar `feat/zadarma-connect` con la base **antes** de fusionar (no tras).
- Comprobar al fusionar que `0022`, `0023` y `0102` **siguen libres** en `integration/elephant-source` (otros PR pueden haber tomado el número): si no, renumerar antes (cambia migración, down, pruebas y documentos).

### 5.3 Demostración de que la publicación 1 NO depende de la 2

- #1344 se construye sobre `integration/elephant-source` **sin** ningún fichero de Zadarma: el diff `integration…feat/mi-big-elephant` son 81 ficheros, ninguno en `server/zadarma`, `server/controlPlane/telephony*`, `shared/zadarma*`; su única migración de registro es `0021` y **no tiene migración de empresa** (`migrate-tenants` en simulación: ninguna empresa con pendientes, comprobado en el ensayo).
- El marcador del registro queda en `0021` y el código de #1344 no exige nada posterior.
- Ensayo (secuencia real, MySQL aislado): se publicó **solo** `0021` con el código de #1344 y se mantuvo en producción simulada; la empresa comercial siguió sirviendo sin cortes (fase 3 del ensayo) y el acceso corporativo funcionó (fase 4) **antes** de aplicar `0022/0023/0102`.
- A la inversa, **#1293 no puede publicarse sola**: sin 0021 el plan del registro mostraría tres migraciones pendientes y publicaría Mi Big Elephant junto con Zadarma.

---

## 6. El flujo real de las acciones (simulación → copia → aplicar → verificar)

Fuente: `.github/workflows/deploy-elephant-source.yml`, `PROTOCOLO_PUBLICACION.md`, `AUTORIZACIONES_PROTEGIDAS.md`, `MIGRACIONES_ELEPHANT_SOURCE.md`, `ENTORNO_LIVE.md`.

### 6.1 Antes de fusionar (cada Core)

1. CI del commit exacto en verde (`Suites del Core multiempresa (bloqueante)`; con `ES_VALIDACION=rapida`, `Validación previa (bloqueante)`) y `Secretos y ficheros sensibles (bloqueante)`. Si la suite completa en segundo plano de una versión anterior falló, solo se publica la corrección que declare `Corrige-suite: <sha>`.
2. Medir lo que traería: `node --import tsx scripts/deploy/esRailway.ts changes --from <SHA de production> --to <SHA a fusionar> --production` (solo git, sin red; código 5 y lista de motivos si exige procedimiento protegido). Comparar con la sección 0.1.
3. Confirmar que no hay migraciones con número ocupado (sección 5.2).

### 6.2 Fusión → live (automático) → production (ordinario o bloqueado)

1. **Fusión** en `integration/elephant-source`. El CI dispara `publicar` en **live**:
   `restore-drill` pasa al commit nuevo → **copia de seguridad** (`backup-job run`) → `registry apply` (0021, luego 0022/0023) → `crm apply` → `migrate-tenants --apply` (0102 a todas las empresas) → `check-data-exports` → **despliegue** `controlplane`, `core`, `core-gateway` (con vuelta atrás automática si algún servicio no queda en `SUCCESS` o falla una comprobación funcional) → CRM y web → estado `elephant-source/live = success`.
2. **Production, ordinario**: el job `publicar-production` repite el esquema con barreras (CI + live del mismo SHA + sin cambios extraordinarios): `restore-drill` → copia → **verificación de la copia en el bucket** → migraciones aditivas del registro y del CRM → empresas con **canario** (la primera; si falla, ninguna más) → `check-data-exports` → publicar → `release-verify` (qué commit sirve cada servicio) → comprobaciones (`readyz` y home de `app.bigelephant.es`, `readyz` y login de Skibox).
3. **Production, bloqueado** (el caso de estas dos publicaciones): el resultado queda **«NO PUBLICADO — bloqueado»** en rojo y el estado `elephant-source/production = pending`. No se aplica nada. Pasar a 6.3.

Para el **CRM**: tras fusionar en `big-elephant-crm`, el CI del CRM lanza la publicación `solo: crm` (live y, si es ordinario y superó live, production). Production solo toma el commit del CRM anotado como `crm-live` en el commit del Core.

### 6.3 Production protegido (el camino de estas dos publicaciones)

Por cada publicación, tras comprobar que live está en verde y verificado:

1. (**Recomendado**) `preparar-production` con el commit exacto: copia, verificación en el bucket, prueba de restauración de una empresa y **simulación** de todas las migraciones (`registry plan`, `crm plan`, `migrate-tenants` sin `--apply`). No aplica nada. Revisar el plan: debe listar **solo** lo esperado (pub. 1: registro `0021`, ninguna empresa; pub. 2: registro `0022` y `0023`, empresas `0102`).
2. **Aprobación del propietario** del cambio protegido (los ficheros listados en 0.1) y ejecución manual de `aplicar-production` por un administrador, con `environment=production`, `confirm=production` y `commit=<SHA exacto>`:
   `copia justo antes` → `registry apply` → `crm apply` → `migrate-tenants --apply` (canario y resto) → `check-data-exports` → `deploy` de `controlplane`, `core`, `core-gateway` → `catalog-review --apply` (idempotente) → salud pública y acceso al administrador central.
   El `run-name` fijo (`<acción> · <entorno> · <commit>`) es lo que reconoce `release-plan` como aprobación ligada al contenido.
3. Después, `publicar` ordinario vuelve a funcionar: lo aprobado no se vuelve a pedir mientras el contenido de esos ficheros no cambie.
4. **Verificar** con `estado` (production): `core`, `controlplane` y `core-gateway` deben servir el SHA fusionado. No fiarse del color del flujo ni de un «solo CRM» en verde (incidente 21/11/2026, `PROTOCOLO_PUBLICACION.md`).

Acciones de lectura útiles en cualquier momento (ordinarias, sin aprobación): `estado`, `comprobar-salud`, `copia-de-seguridad`, `verificar-copia`, `migraciones-plataforma-simulacion`, `migraciones-simulacion`, `verificar-migraciones`, `huerfanos`.

---

## 7. Migraciones, orden y compatibilidad entre versiones

### 7.1 Qué hace cada una (todas **aditivas**: solo `CREATE TABLE IF NOT EXISTS`)

| Migración | Base | Crea | Down |
|---|---|---|---|
| `0021_internal_license_class` | registro | `tenant_license_class`, `tenant_license_class_events`, `internal_corporate_capabilities`, `internal_budgets`, `internal_resource_prefs`, `internal_resource_alert_log`, `internal_resource_email_outbox` | Retrocede el marcador a `0020`; **conserva** tablas y datos |
| `0022_zadarma_accounts` | registro | `tenant_provider_accounts`, `telephony_config`, `telephony_commission_rates`, `telephony_attribution`, `telephony_entries`, `telephony_audit` | Marcador a `0021`; **conserva** |
| `0023_zadarma_partner_program` | registro | `telephony_partner_program` (documento cifrado) | Marcador a `0022`; **conserva** |
| `0102_zadarma_numeracion` | cada empresa | 12 tablas `zadarma_*` | **DESTRUCTIVO** (`DROP TABLE`, marcado `allow-destructive`): **no ejecutar** nunca como reversión |

Nota: el comentario de cabecera de `0021` («no hay 0022/0023») se refiere a que las tablas de «Mis recursos» van dentro de 0021; hoy 0022/0023 existen (Zadarma). Es solo un comentario.

### 7.2 Orden

1. Registro: `0021` → (`0022` → `0023`). El aplicador (`scripts/registry-migrate.ts`, vía `.mig/run.cjs registry apply`) toma `GET_LOCK`, aplica en orden, **verifica las tablas** y solo entonces avanza el marcador; es repetible.
2. CRM comercial: sin cambios en estas publicaciones (el paso se ejecuta igualmente y no hace nada).
3. Empresas: `migrate-tenants --apply` (carril `db/migrations`, `0102`), canario genérico primero. La versión de esquema de cada empresa queda en `tenants.schema_version` (`/cp/v1/platform/versions` la muestra).
4. **Siempre las migraciones antes del código** (así lo hace el flujo). Motivo: el plano de control **sondea las tablas una sola vez al arrancar** (`main.ts`: `tenant_license_class`, `telephony_audit`, `telephony_partner_program`…); si el código llegase antes, esas funciones quedan apagadas («`registry_migration_0021_missing`») **hasta el siguiente reinicio**. Si por cualquier razón ocurriese, basta migrar y reiniciar (`desplegar-controlplane` o `revertir`/`publicar` de nuevo).

### 7.3 Compatibilidad (expandir / contraer)

| Combinación | Resultado | Evidencia |
|---|---|---|
| **Código viejo + esquema nuevo** (migrar antes de desplegar) | Compatible: las tablas nuevas son aditivas y vacías, nadie viejo las usa; las empresas con `0102` siguen sirviendo; el código viejo ve esas empresas como «ahead» sin fallar | Ensayo fases 2, 5b y 7b |
| **Código nuevo + esquema viejo** (código antes que migración) | No rompe: el plano de control arranca, la empresa comercial se lee; las funciones nuevas quedan apagadas (internal-tenants sin tabla, `/telephony` no montado) hasta migrar y reiniciar; `MysqlLicenseClassReader` ante tabla ausente devuelve «sin clase» (nunca supone interna) | Ensayo fases 1b y 5a + lectura de `main.ts` y `licenseClass/access.ts` |
| **Core nuevo + plano de control viejo** (ventana entre los dos despliegues) | Solo afecta a lo nuevo: sin `/internal-tenants` no hay pase corporativo; sin canal de enlace de socio, Zadarma (apagado) no lo pide | Análisis de código |
| **Plano de control nuevo + Core viejo** | El pase corporativo apuntaría a `/_corp/enter` inexistente (404): solo la empresa interna; las comerciales no se ven afectadas | Análisis de código |
| **CRM nuevo + Core viejo / Core nuevo + CRM viejo** | Sección nueva oculta o con error de carga / sin diferencia visible | Sección 5.1 |

Regla: **nada de lo nuevo es obligatorio para las empresas comerciales**: ninguna lectura de su panel pasa por una tabla nueva. Las tablas de empresa (`0102`) solo las toca el router `zadarma`, apagado por defecto.

---

## 8. Aprovisionar la empresa interna (sin ejecutar aquí)

Se usa lo que ya existe en el plano de control; **no hay script propio** (la designación es solo API, con sesión de superadministrador y motivo; no hay botón en el CRM).

1. **Ficha de la empresa en el CRM** (crear o reutilizar): `POST /cp/v1/crm/companies {name}` y su contacto administrador `POST /cp/v1/crm/companies/:id/contacts {name, email}` (CRM → Empresas).
2. **Alta real SIN plan ni prueba**: `POST /cp/v1/crm/companies/:id/onboard {tenantId, adminContactId}` (scope `crm:write`). Aprovisiona base propia, dominio de plataforma y usuario administrador **sin** licencias, suscripción, pedido, factura ni cobro.
3. **Designación como corporativa interna** (solo `superadmin` con sesión del CRM, con motivo): `PUT /cp/v1/internal-tenants/:tenantId {reason, companyId}` (cookie, CSRF y origen del CRM). Un token de servicio, ventas, soporte o administrador **no puede** (403): lo prueba el ensayo y `internalTenants.e2e.mysql.test.ts`. Revocar: `DELETE /cp/v1/internal-tenants/:tenantId {reason}`.
4. **Activar solo lo que se vaya a usar**, con concesión sin cargo y sin vencimiento: `POST /cp/v1/internal-tenants/:tenantId/marketplace/<producto>/activate` (para Studio: `internal-studio`; solo concede `cms-editor` y `cms-pages-forms`). Mi Big Elephant → pantalla de módulos del CRM (#289) hace lo mismo con botones.
5. **Entrada diaria**: `POST /cp/v1/internal-tenants/:tenantId/enter {path}` con la sesión **personal** del empleado (exige correo en su ficha de operador) → devuelve `…/_corp/enter?t=<pase firmado de 60 s y un solo uso>`. Requiere `CORPORATE_ACCESS_SECRET` en `controlplane` **y** `core` (sección 3.1).
6. Ensayar **primero en live**, con una empresa interna de pruebas, y repetirlo en production.

Resultado esperado (verificado en el ensayo): `tenant_license_class` contiene **solo** la empresa interna; la comercial, no; la empresa interna no tiene suscripción ni pedidos; el pase da 200 → canje 302 → sesión 200 con rol `admin` → segundo uso 403.

---

## 9. Comprobaciones posteriores (lista concreta)

Tras **cada** publicación y en cada entorno (en production, con `estado` y `comprobar-salud` como base):

1. `estado` (production): `core`, `controlplane`, `core-gateway` sirven el SHA fusionado; estado de commit `elephant-source/production = success`; CRM en el commit esperado.
2. `comprobar-salud`: `https://app.bigelephant.es/` = 200; `readyz` del Core y del plano de control; login de la empresa de referencia (Skibox) y de una empresa comercial cualquiera (lectura de panel).
3. **Registro**: `registry_meta.schema_version` = `0021` (pub. 1) o `0023` (pub. 2); existen las tablas de la migración (`migraciones-plataforma-simulacion` no debe listar pendientes; `verificar-migraciones` sin avisos).
4. **Empresas**: `/cp/v1/platform/versions` — todas «up_to_date» (pub. 2: `0102_zadarma_numeracion`); `verificar-migraciones` (`check-data-exports`) sin avisos; ninguna empresa en `failed`.
5. **Copias**: `verificar-copia` (copia de las últimas 24 h, cifrada y verificada) y la copia previa a la migración presente.
6. **Pub. 1**: `GET /cp/v1/internal-tenants` = 200; la lista contiene solo lo designado; el acceso corporativo entra (200 → 302 → 200 admin → 403 al reutilizar); la empresa interna no aparece en MRR/ARR/clientes de pago (`/revenue/metrics`); sin correos reales (`MIBE_RESOURCE_EMAIL` sin definir).
7. **Pub. 2**: `GET /cp/v1/telephony/provider`, `/telephony/partner-program` y `/telephony/companies` = 200; `zadarma.status` de una empresa = `enabled:false` (sin `ZADARMA_MODE`); el CRM muestra Telefonía en «Desactivado».
8. **Aislamiento**: ninguna empresa comercial cambia de plan, límites, licencias ni datos (los recuentos de sus tablas no bajan); ningún cobro, factura, correo ni llamada al proveedor se generó.
9. **Observabilidad**: sin alertas nuevas `backup.stale`; logs de arranque del plano de control con `InternalTenants enabled:true` (pub. 1) y sin `registry_migration_*_missing`.

## 10. Reversión

**Principio: se revierte el código, no el esquema.** Las migraciones son aditivas y el código anterior las ignora; el esquema nuevo no estorba.

1. **Código**: acciones `revertir-controlplane`, `revertir-core`, `revertir-core-gateway` (reactivan el despliegue anterior ya construido; ordinarias, sin aprobación) y `revertir-crm`. Para varios servicios, uno por ejecución. El `publicar` automático ya vuelve atrás **todos** los servicios de la ejecución si uno falla. Si el commit anterior ya no es el servido por «regresión», usar siempre `revertir-*`, nunca otro `publicar`.
2. **Esquema**: **no tocar**. Dejar las tablas (también el marcador en `0023`): el código viejo marca las empresas como «ahead» sin fallar (ensayo). Los `.down.sql` de **0021, 0022 y 0023** solo retroceden el marcador y **conservan tablas y datos**: no hay acción del flujo para ejecutarlos y no hacen falta para volver atrás; si se quisieran ejecutar (administración, con copia), el ensayo demuestra que las tablas y sus filas se conservan y que reaplicar es idempotente. **`0102.down` borra tablas con datos: no ejecutar.**
3. **Datos**: lo creado por la funcionalidad (designaciones, presupuestos, números y llamadas de Zadarma, programa de socios cifrado) permanece. Antes de cualquier decisión sobre esas tablas: exportar. Cualquier eliminación es una migración destructiva aparte, con copia verificada y aprobación del propietario.
4. **Copia de seguridad**: la tomada justo antes de migrar (`backup-job run` en `aplicar-production`) permite restaurar **una empresa** (`restore-tenant`) o el registro/CRM en base nueva (`restore-platform`); la restauración de una base completa se hace con el servicio detenido y exige decisión expresa (`BACKUPS_Y_RECUPERACION.md`). No hay vuelta atrás automática de la base.
5. **Apagar sin revertir** (si el problema es de comportamiento): quitar `CORPORATE_ACCESS_SECRET` (cierra el acceso corporativo) o dejar `ZADARMA_MODE` sin definir (telefonía `off`). No exige despliegue de código.

## 11. La ventana entre despliegues: que las empresas comerciales no se interrumpan

- **Migraciones**: `CREATE TABLE IF NOT EXISTS` de tablas **nuevas** (sin `ALTER` ni índices sobre tablas existentes): sin bloqueos sobre lo que usan los clientes. Medido: 0021 → 0,5 s; 0022+0023 → 0,5 s; 0102 en dos empresas → 1,9 s.
- **Cambio de código**: `publicar` y `aplicar-production` despliegan `controlplane`, `core` y `core-gateway` con healthcheck: Railway levanta la réplica nueva y retira la vieja al responder (**con solape: cero fallos medidos**). Sin solape (parar y arrancar) el corte medido es de **≈ 5–7 s** (tiempo de arranque), por lo que conviene **confirmar que cada servicio tiene su healthcheck** en Railway antes de production.
- **Escalonamiento**: los tres servicios se despliegan uno tras otro; las combinaciones intermedias (plano de control nuevo/Core viejo y viceversa) solo afectan a lo nuevo (sección 7.3).
- **Qué vigilar durante la ventana** (en production): `estado` y `comprobar-salud` en bucle (login y lectura de Skibox y de una empresa comercial, `readyz`), logs sin `registry_unavailable`; sondeo con un `curl` por segundo a una lectura pública de una empresa comercial (el ensayo usa `auth.me` y `public.getTenantPage`). Ningún fallo esperado salvo un eventual reinicio duro de un servicio.
- **Variables**: cambiar `CORPORATE_ACCESS_SECRET` redespliega el servicio: aplicar con healthcheck activo y fuera de la ventana de publicación si es posible.
- **Si algo falla**: el despliegue ordinario ya revierte todos los servicios publicados en esa ejecución; después `estado`, y si falta, `revertir-<servicio>`.

## 12. Activar después de publicar (no es parte de la publicación)

| Decisión de Dirección | Cómo |
|---|---|
| Abrir el acceso corporativo | `CORPORATE_ACCESS_SECRET` en `controlplane` y `core` (sección 3.1) + empresa interna (sección 8) |
| Probar Zadarma en simulación | `ZADARMA_MODE=simulated` en `core` y `controlplane` (empresa con módulo de voz/WhatsApp con licencia). Nada real |
| Zadarma real (piloto) | `ZADARMA_MODE=live`, `ZADARMA_REAL_ACTIONS=1`, `ZADARMA_PILOT_TENANTS=<empresa>` y claves de la cuenta de la empresa en su bóveda: **requiere cuenta real y autorización de compra** (`docs/zadarma/GUION_CUENTA_REAL.md`) |
| Programa de socios | CRM → Telefonía → Socios (se guarda cifrado en el registro; requiere `REGISTRY_KEYS`) |
| Correo de avisos de recursos | `MIBE_RESOURCE_EMAIL=simulated` (primero); `live` hoy no tiene transporte |

---

## 13. Ensayo realizado y qué demuestra

`scripts/ensayo-despliegue/orquestador.mjs` reproduce la secuencia **en local** con un MySQL aislado (`mysql:8.4`), una empresa comercial en marcha y un sondeo cada segundo a través de una pasarela local; usa las herramientas **reales** de migración y copia (`scripts/registry-migrate.ts`, `scripts/db/migrate.ts`, `server/controlPlane/backupJob.ts`: `run`, `list`, `migrate-tenants`, `check-data-exports`) con el código de cada versión. Resultados, tiempos y límites del ensayo: `entrega_mi_big_elephant/ENSAYO_DESPLIEGUE.md` y el log reducido `ensayo-log.txt` (sin secretos).

Resumen: 120 de 120 comprobaciones correctas; 405 muestras de sondeo, **0 fallos con cambio de proceso con solape** (arranque nuevo antes de retirar el viejo) y **6–7 fallos consecutivos (≈ 5–7 s) en el único reinicio duro** (parar y arrancar), todos `502` de la pasarela sin destino (dos ejecuciones completas del ensayo, mismo patrón); migraciones sin impacto medible; los datos de las tablas de 0021–0023 y de `zadarma_*` se conservan tras los tres `down` y tras volver al código anterior.

Límites: el arnés ejecuta plano de control y Core en un solo proceso (en Railway son servicios distintos); no hay red de Railway, gateway real ni healthcheck real; el CRM se aplica sin libro de migraciones (por eso `crm plan` lista las antiguas como pendientes); no se prueba Zadarma con el proveedor.

## 14. Riesgos y cosas que pueden sorprender

1. **Production no se publicará sola** (sección 0.1): sin la aprobación el resultado es «bloqueado», no error. Es el comportamiento previsto.
2. **Una fusión comprimida** (squash) de #1344 haría que #1293 entrase en conflicto y repetiría la suite completa: fusionar siempre con merge commit.
3. **Número de migración ocupado** por otro PR entre medias (0021/0022/0023 en registro, 0102 en empresa): comprobar antes de cada fusión.
4. **«Solo CRM» en verde no prueba que el Core esté publicado**: verificar siempre con `estado`.
5. **`0102.down` es destructivo**; los down de registro, no. No mezclar.
6. **El llavero del registro cifra el programa de socios**: no rotar `REGISTRY_KEYS` sin conservar la clave anterior.
7. **Cambiar una variable redespliega** el servicio; hacerlo con healthcheck.
