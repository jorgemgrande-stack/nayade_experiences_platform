# Big Elephant Admin 2.0 · Guía de desarrollo y adopción

Para cualquier ventana o persona que cree o modifique pantallas del administrador de las empresas.

## Qué es
Una capa visual **aditiva y reversible** sobre el panel. No cambia rutas, permisos, licencias, datos ni lógica. Se enciende con el atributo `data-be-admin` en `<html>` (solo mientras el administrador está montado) y todos sus estilos cuelgan de él (`client/src/components/be-ui/be-admin.css`).

## Reglas de oro
1. **No toques `:root`, `.dark`, `components/ui/*` ni `index.css`** para el panel nuevo: las webs públicas comparten esos ficheros. Lo nuevo va en `components/be-ui/` bajo `html[data-be-admin] …`.
2. **Usa los tokens `--be-*`** (espacios 4/8 px, radios 6/10/14, tamaños de letra: página 26, sección 18, cuerpo 15, auxiliar 13, mínimo 12). Nada de colores fijos: ya lo vigila `server/panelColoresGuard.test.ts`.
3. **Color de la marca**: `--primary` lo pone cada empresa. Para texto de marca usa `--be-accent-text` (contraste AA garantizado); para fondos suaves, `--be-accent-soft`. Nunca redefinas `--primary`, `--ring`, `--sidebar-primary` ni `--secondary`.
4. **Estructura de pantalla**: monta tu página dentro de `<AdminLayout>`. Cabecera con `h1` + una descripción corta + la acción principal a la derecha. Nada de textos explicativos largos.
5. **Componentes que ya existen y debes reutilizar**: `PanelUi`, `PanelStates` (cargando / vacío / error), `PanelVisual`, `panelTones` (tonos de estado). Ganchos de estilo disponibles: `data-be="sidebar|header|main|search|crumbs|palette|home-tail"`.
6. **Menú**: añade tu entrada solo en `shared/adminNav.ts` (con su capacidad). La paleta Ctrl/Cmd+K y las migas de pan la recogen solas. No hagas menús propios.
7. **Tablas**: los enlaces de celda miden ≥ 24 px de alto; cifras con `tabular-nums`; en móvil, que no desborde la página (el contenedor de la tabla hace scroll, no la página).
8. **Diálogos y paneles laterales**: altura máxima `100dvh - 32px`; el contenido hace scroll dentro. Siempre con título accesible.
9. **Textos**: español y alemán en `shared/i18n/locales/{es,de}/<espacio>.ts` (el alemán con `satisfies Mirror<typeof es>`). Sin textos de infraestructura (Railway, Zadarma, Vapi…) fuera de pantallas técnicas. Nombres comerciales: Elephant Voice, Elephant Reception AI, Elephant WhatsApp AI, Elephant Connect.
10. **Teléfono**: no toques `PhoneDock`, `IncomingCallNotice` ni la lógica de llamadas sin avisar a Connect Phone.

## Cómo comprobar tu pantalla
- Laboratorio local: `localhost` con `?be=1` enciende la interfaz nueva; `?be=0` la apaga. **En producción `?be=1` no tiene efecto**: la interfaz nueva solo se enciende por el ajuste de empresa, y solo en las empresas del piloto.
- Captura y auditoría automática (desborde, texto < 12 px, objetivos < 24 px, contraste real, flotantes fuera de pantalla): `VISUAL_BE=1 VISUAL_AUDIT=1 VISUAL_ONLY=<pantalla> npx playwright test e2e/visual-global.spec.ts` y `node scripts/admin2/resumen-auditoria.mjs <carpeta>`.
- Aislamiento de las webs públicas: `VISUAL_ISOLATION=1 npx playwright test e2e/visual-global.spec.ts -g aislamiento`.
- Anchos a revisar: 360, 390, 768, 1024, 1280, 1366, 1440, 1536, 1920; claro y oscuro; ES y DE.

## Qué no es Admin 2.0
Un botón nuevo no hace «moderna» una pantalla: una pantalla está modernizada cuando se ha revisado su interior (jerarquía, acción principal, tablas, formularios, estados vacíos, móvil), no solo la cabecera y el menú.
