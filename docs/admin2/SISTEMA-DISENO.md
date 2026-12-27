# Admin 2.0: sistema de diseño

Referencia para quien añada o modifique pantallas del administrador. Estado: Admin 2.0 V3 publicado y activo por defecto en todas las empresas. La referencia visual aprobada por Dirección es la fuente de verdad. Este documento no define fases nuevas.

## 1. Cómo se activa

- Admin 2.0 es una capa visual sobre las mismas pantallas. Mientras está activa, `useAdmin2` pone `data-be-admin` en `<html>`.
- **Por defecto está activo para todas las empresas**, actuales y futuras (`shared/admin2.ts`). Solo se apaga con:
  - `?be=0` en la URL (solo ese navegador);
  - un ajuste guardado `"0"` en la empresa (`config.setAdminUiVersion({enabled:false})`);
  - la variable `ADMIN2_GLOBAL_OFF=1` en el Core, con reinicio.
- `?be=1` solo se respeta en hosts de laboratorio.
- La interfaz anterior sigue en el código. El rollback de código se hace con la cadena protegida de publicación, no a mano.

## 2. Reglas de CSS (las valida `server/admin2.test.ts`)

1. Todo selector de `be-admin.css` y de `be-ui/modulos/*.css` empieza por `html[data-be-admin]`. Sin esa raíz, el estilo se filtraría a la interfaz anterior.
2. Sin comas dentro de `:is()` ni `:has()`.
3. No se redefinen `--primary`, `--ring`, `--secondary`, `--destructive` ni `--sidebar-primary`. El color de marca de cada empresa llega por `--primary` y Admin 2.0 solo lo lee (`--be-accent`).
4. Los datos de laboratorio (`scripts/admin2-lab/`) no se importan desde `client/`, `server/` ni `shared/`.
5. No hay migraciones propias de Admin 2.0.
6. Tailwind no rastrea `shared/` por defecto: una clase usada solo allí no entra en la build.

## 3. Tokens (`be-admin.css`)

| Grupo | Tokens |
| --- | --- |
| Espaciado | `--be-s-1` 4 px, `-2` 8, `-3` 12, `-4` 16, `-5` 24, `-6` 32, `-7` 48 |
| Radios | `--be-r-sm` 6, `--be-r-md` 9, `--be-r-lg` 15 |
| Tipografía | `--be-font` (Inter), `--be-fs-page` (clamp 25-34 px), `-section` 17, `-body` 14, `-aux` 13, `-min` 12; `--be-lh-tight` 1.25, `--be-lh-body` 1.5 |
| Movimiento | `--be-ease`, `--be-dur-fast` 120 ms, `--be-dur` 180 ms |
| Superficies | `--be-bg`, `--be-surface-1/2/3`, `--be-border`, `--be-border-strong` |
| Texto | `--be-text`, `--be-text-2`, `--be-text-3` |
| Sombras y capa | `--be-shadow-1/2/3`, `--be-overlay` |
| Marca | `--be-accent`, `-fg`, `-text`, `-soft`, `-line` (derivados de `--primary`) |
| Estado | `--be-success`, `--be-warning`, `--be-danger`, `--be-info` |
| Objetivos táctiles | `--be-hit` 24 px (mínimo), `--be-hit-touch` 40 px |

El tema oscuro redefine superficies, texto, sombras y los tonos de marca bajo `.dark`. Toda pantalla nueva se comprueba en claro y en oscuro.

## 4. Estructura

- `client/src/components/be-ui/`: `Admin2Header`, `Admin2Sidebar`, `Admin2Invite`, `Breadcrumbs`, `CommandPalette`, `useAdmin2`, `useAdmin2Active`, `be-admin.css`.
- `be-ui/home/`: tarjetas y bloques de Inicio. Solo datos reales y estados vacíos honestos.
- `be-ui/modulos/*.css`: un archivo por área (inicio, crm, comercial, administración, contabilidad, personal, cms, studio, connect, configuración). Cada área estiliza sus pantallas sin tocar las de otra.
- `AdminLayout.tsx` usa la estructura nueva solo cuando `admin2.active`.
- Navegación: `shared/adminNavGroups.ts` define los grupos y su orden. Una entrada nueva se añade ahí, con su etiqueta en `es` y `de`.

## 5. Criterios de cada pantalla

- Datos reales o estado vacío explícito. Nada de métricas ni contenido de relleno en producción.
- Español y alemán completos.
- Móvil desde 320 px sin desbordamiento horizontal y escritorio hasta 1440 px o más.
- Objetivos táctiles de al menos 24 px (40 px en táctil).
- Empresas sin el módulo contratado: la entrada no aparece o muestra su explicación, sin errores.
- Sin nombres de empresa ni dependencias de Big Elephant en la lógica.
- Teléfono: un único acceso en la cabecera (`PhoneButton`); el botón flotante en reposo queda oculto bajo Admin 2.0 y el aviso de llamada entrante se mantiene.

## 6. Laboratorio y comprobaciones

- `scripts/admin2-lab/` sirve el administrador con datos simulados, sin servicios externos. Escenarios: `completa`, `web`, `minima`, `telefonia`, `sinlicencia`.
- Pruebas de contrato: `server/admin2.test.ts`, `server/homeReferencia.test.ts`. La validación pesada se hace en GitHub Actions.
- Comprobar siempre: un único acceso de teléfono, sin desbordamiento a 320/390/768/1440 px, y claro/oscuro.

## 7. Cómo añadir una pantalla

1. Añadir la ruta y la entrada en `shared/adminNavGroups.ts` con textos `es` y `de`.
2. Estilar bajo `html[data-be-admin]` en el CSS de su área, usando solo tokens `--be-*`.
3. Cubrir estado vacío, carga y error.
4. Probar en el laboratorio en claro/oscuro y a 390 px.
5. Si toca archivos compartidos (`routers.ts`, `App.tsx`, `adminNavGroups.ts`, locales), avisar antes a la ventana que los gestione.
