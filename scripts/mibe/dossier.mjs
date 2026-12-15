/**
 * Genera el DOSSIER VISUAL de Mi Big Elephant + Zadarma (PDF único, en español) a partir de las capturas ya hechas.
 *
 *   node scripts/mibe/dossier.mjs
 *
 * Variables opcionales:
 *   CAP      carpeta con capturas_v3 (por defecto ../entrega_mi_big_elephant/capturas_v3)
 *   OUT_PDF  PDF de salida (por defecto ../entrega_mi_big_elephant/DOSSIER_VISUAL_MI_BIG_ELEPHANT_ZADARMA.pdf)
 *
 * Solo usa Playwright (Chromium) y módulos de Node: HTML con CSS de impresión → page.pdf (A4 vertical, cabecera y pie con
 * numeración). Las capturas altas se trocean en vertical con CSS (sin reescalar ni perder resolución). Los números de
 * página del índice se calculan renderizando cada capítulo por separado (cada uno empieza en página nueva).
 * Todo el contenido son datos ficticios del entorno local de demostración: ningún proveedor real, ninguna operación económica.
 */
import { chromium } from "@playwright/test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const CAP = path.resolve(process.env.CAP ?? "../entrega_mi_big_elephant/capturas_v3");
const OUT_PDF = path.resolve(process.env.OUT_PDF ?? "../entrega_mi_big_elephant/DOSSIER_VISUAL_MI_BIG_ELEPHANT_ZADARMA.pdf");
const FECHA = "15/12/2026";

// ── Resolución de capturas ───────────────────────────────────────────────────────────────
const dirs = { mibe: path.join(CAP, "mibe"), zad: path.join(CAP, "zadarma") };
const listing = Object.fromEntries(Object.entries(dirs).map(([k, d]) => [k, fs.readdirSync(d)]));
function find(src, stem, width) {
  const re = new RegExp(`^\\d{2}-${stem.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}-${width}\\.png$`);
  const f = listing[src].find((x) => re.test(x));
  if (!f) throw new Error(`Falta la captura ${src}/${stem}-${width}`);
  const file = path.join(dirs[src], f);
  const b = fs.readFileSync(file);
  return { file, url: pathToFileURL(file).href, w: b.readUInt32BE(16), h: b.readUInt32BE(20), name: f };
}
const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Imagen (troceada en vertical si es alta). */
function figures(img, { maxAspect = 1.0 } = {}) {
  const maxH = Math.round(img.w * maxAspect);
  const n = Math.max(1, Math.ceil(img.h / maxH));
  const sliceH = Math.ceil(img.h / n);
  const out = [];
  for (let i = 0; i < n; i++) {
    const off = i * sliceH;
    const h = Math.min(sliceH, img.h - off);
    out.push(`<figure class="shot"><div class="frame" style="aspect-ratio:${img.w}/${h}"><img src="${img.url}" style="margin-top:-${((off / img.w) * 100).toFixed(4)}%" alt=""></div>${n > 1 ? `<figcaption>Parte ${i + 1} de ${n}</figcaption>` : ""}</figure>`);
  }
  return out;
}

// ── Contenido ────────────────────────────────────────────────────────────────────────────
// s(src, stem, título, qué se ve, valor/decisión, permisos)
const s = (src, stem, title, see, value, perms) => ({ src, stem, title, see, value, perms });
const CH = [
  {
    id: "nav", title: "Navegación corporativa",
    intro: "La plantilla de Big Elephant usa su propia plataforma como cualquier cliente, pero sin salir del hilo: una barra corporativa en el panel lleva de vuelta al CRM y permite saltar entre módulos activos sin pasar por el CRM.",
    screens: [
      s("mibe", "nav-crm-dashboard-menu", "El CRM con el bloque «Mi Big Elephant»", "Dashboard del CRM central. En el menú lateral aparece el bloque «Mi Big Elephant»: Mi espacio, Elephant Connect, los módulos activos (Studio, Voice AI, Telefonía), Mis recursos y Configuración.", "Un único punto de entrada para gestionar la plataforma propia. Los módulos aparecen solos al activar su licencia: no es un menú fijo.", "El bloque y cada enlace dependen de los permisos corporativos de la persona (consultar módulos, consultar consumos)."),
      s("mibe", "nav-barra-corporativa", "Barra corporativa dentro del panel", "El panel de la empresa propia con la barra oscura superior: identidad Big Elephant, enlaces al CRM (Dashboard del CRM, Mi espacio, Elephant Connect, Mis recursos), módulos corporativos con licencia activa (Elephant Studio, Voice AI, Telefonía) y «Volver al CRM».", "Se trabaja en la misma pestaña y con la misma sesión. El empleado nunca pierde el hilo ni queda atrapado en el panel.", "Solo aparece con el pase corporativo firmado de la entrada desde el CRM; las empresas clientes no la ven. Los enlaces del CRM respetan los permisos de la persona."),
      s("mibe", "nav-directa-entre-modulos", "Salto directo entre dos módulos", "Se pulsa «Voice AI» en la barra estando en «Telefonía»: se abre la otra pantalla del panel sin volver al CRM; el módulo actual queda resaltado.", "Menos clics y ningún recorrido de ida y vuelta por el CRM para cambiar de herramienta.", "Cada módulo exige su licencia activa; la barra solo enseña los que la empresa tiene."),
      s("mibe", "nav-studio-pantalla-completa", "Elephant Studio a pantalla completa con regreso", "El editor ocupa toda la pantalla y mantiene un botón «Volver al CRM» junto al título de la página.", "El editor no pierde espacio y aun así hay camino de vuelta.", "Entrar exige administrar, editar o publicar contenidos de Studio."),
      s("mibe", "panel-dashboard-licencia-corporativa", "Inicio del panel con licencia corporativa", "Inicio del panel de la empresa propia: indica «Licencia corporativa · Big Elephant». No hay tarjetas «sin acceso» ni «Tu plan: Essential».", "La empresa propia no tiene plan comercial, prueba ni cuota: el panel lo refleja con claridad en lugar de inventar un plan.", "Ninguno específico: lo ve cualquier persona que entra al panel."),
      s("mibe", "nav-regreso-al-crm", "Regreso al CRM", "Al pulsar «Volver al CRM» se vuelve a la pantalla de origen de Mi Big Elephant.", "El regreso conserva el contexto; solo se acepta volver a un destino del propio CRM.", "Sin permiso adicional."),
    ],
  },
  {
    id: "espacio", title: "Mi espacio",
    intro: "Pantalla de inicio de la plataforma propia dentro del CRM.",
    screens: [
      s("mibe", "mi-espacio", "Estado de la plataforma propia", "Estado de la empresa propia (operativa, en prueba, dominio) y los productos activos. Los bloques de actividad solo aparecen cuando un servicio está configurado; no se muestran métricas de servicios que no existen. Accesos a Módulos y licencias e Integraciones.", "Responde a «¿qué tenemos activo y en qué estado?» sin cifras inventadas.", "Consultar módulos."),
    ],
  },
  {
    id: "connect", title: "Elephant Connect",
    intro: "Catálogo único de productos y servicios de Big Elephant, con buscador, que se activan uno a uno y bajo demanda.",
    screens: [
      s("mibe", "connect-catalogo", "Catálogo de Elephant Connect", "Buscador y catálogo por familias (módulos propios, Elephant Net, Elephant Connect, paquetes y extras). Cada tarjeta indica su estado (parcial, en desarrollo, disponible), si tiene licencia y las acciones «Ver ficha» y «Activar».", "Permite descubrir y decidir qué activar sin salir del CRM.", "Consultar módulos para ver; activar exige el permiso de activar módulos."),
      s("mibe", "connect-ficha", "Ficha de producto", "La ficha de Elephant Voice (filtrada por el buscador): qué incluye (también la telefonía), su estado y los costes de terceros que genera su uso.", "Antes de activar se ve qué incluye y qué costes externos tendrá.", "Consultar módulos."),
    ],
  },
  {
    id: "activacion", title: "Activación de módulos",
    intro: "Activar un módulo concede su licencia a la empresa propia; no autoriza ningún gasto. Los costes de terceros se muestran y se aceptan de forma expresa.",
    screens: [
      s("mibe", "activar-confirmacion-costes", "Confirmación de activación con costes de terceros", "Diálogo «Confirmar operación» al activar un producto con costes externos (aquí se cancela: no se activa). Recuerda que activar no autoriza gasto.", "Evita activar sin saber que habrá consumo externo (mensajería, IA, telefonía).", "Activar y desactivar módulos; aceptar costes exige «Autorizar operaciones con coste»."),
      s("mibe", "activar-modulos-activos", "Módulo activo y operativo", "Elephant Voice con licencia activa y operativa tras marcar su configuración como completada. El menú «Activos» ya enseña Elephant Studio, Voice AI y Telefonía.", "La licencia activa y la configuración completada son dos hitos separados: solo con ambos se abre el módulo en el panel.", "Configurar conectores para marcar la configuración como completada."),
      s("zad", "activar-confirmacion-costes", "Telefonía: confirmación con costes (recorrido Zadarma)", "La misma confirmación al activar Elephant Voice, que incluye la telefonía, en el recorrido completo de Zadarma.", "Los minutos de telefonía y la IA de las llamadas se facturan aparte según uso.", "Activar y desactivar módulos; autorizar operaciones con coste."),
    ],
  },
  {
    id: "studio", title: "Elephant Studio",
    intro: "Studio separa editar de publicar: una persona puede preparar contenidos en borrador sin poder publicarlos. El servidor lo exige; la interfaz solo lo explica.",
    screens: [
      s("mibe", "studio-editor-sin-publicar", "Empleada editora: «Publicar» deshabilitado", "El editor con una empleada que tiene permiso de edición (Ana, comercial). El botón «Publicar» está atenuado; al pasar el cursor explica «Necesitas permiso de publicación».", "El equipo comercial prepara páginas con autonomía y la publicación queda bajo control.", "Editar contenidos sí; publicar contenidos no."),
      s("mibe", "studio-aviso-permiso-publicar", "Aviso fijo en la gestión de páginas", "La gestión de páginas con la barra corporativa y un aviso fijo: «Necesitas permiso de publicación. Puedes editar y guardar borradores. Para publicar, despublicar o eliminar pide permiso a un administrador de Big Elephant».", "El motivo y el siguiente paso son explícitos: nadie se queda sin saber por qué no puede publicar.", "Editar contenidos; el aviso aparece si falta «Publicar contenidos»."),
      s("mibe", "studio-publicador", "Empleado con permiso de publicación", "El mismo editor con un empleado al que se concedió el permiso de publicar (Pablo, ajuste individual sobre el rol comercial). «Publicar» está disponible (no se pulsa en la captura).", "Un ajuste individual da justo lo necesario sin convertir a la persona en administrador del panel.", "Publicar contenidos (ajuste individual). No hereda ajustes, usuarios ni dominios del resto del panel."),
    ],
  },
  {
    id: "empleados", title: "Gestión de empleados",
    intro: "Los empleados son los operadores del CRM; su rol marca los permisos corporativos por defecto, que luego se afinan por persona.",
    screens: [
      s("mibe", "empleados-operadores", "Operadores del CRM", "Plantilla ficticia con roles distintos: superadministrador, administrador, comercial (Ana y Pablo), soporte y solo lectura; estado, verificación en dos pasos y último acceso.", "Visión de quién tiene acceso al CRM y con qué rol.", "Gestionar operadores es de administración del CRM (aquí, sesión de superadministrador)."),
      s("mibe", "empleados-nuevo-operador", "Alta de un empleado", "Formulario de nuevo operador (usuario, nombre, correo, rol y contraseña inicial). Se cierra sin enviar.", "El rol elegido determina las capacidades de partida en Mi Big Elephant.", "Solo administración del CRM."),
    ],
  },
  {
    id: "permisos", title: "Permisos",
    intro: "Once capacidades corporativas independientes de los permisos globales de administración: un comercial puede editar Studio o consultar consumos sin ser administrador de la plataforma.",
    screens: [
      s("mibe", "permisos-editor", "Editor de permisos por persona", "Tabla persona × capacidad (consultar módulos, activar, configurar conectores, administrar Studio, editar contenidos…). Las casillas marcadas son lo efectivo; la del superadministrador no se puede retirar. La columna de la persona permanece fija al desplazar.", "Un ajuste por persona sobre lo que da su rol (Pablo: publicar; Marta: sin consultar consumos).", "Solo quien administra personas puede cambiar casillas; nadie puede dejar sin acceso al superadministrador."),
      s("mibe", "permisos-columnas-publicar-administrar", "Ayudas de editar, publicar y administrar", "Columnas de la derecha y leyenda con la ayuda de cada permiso: «Editar contenidos» (crear y modificar en borrador), «Publicar contenidos» (publicar y despublicar), «Administrar Studio» (sitio y ajustes) y el resto.", "La leyenda evita ambigüedad antes de conceder un permiso.", "Igual que la pantalla anterior."),
    ],
  },
  {
    id: "recursos", title: "Mis recursos",
    intro: "Consumo y coste de la plataforma propia, con nombres comprensibles, unidades adecuadas y cuatro conceptos que no se mezclan: consumo, límite, presupuesto y coste.",
    screens: [
      s("mibe", "recursos-resumen-alertas", "Resumen, conceptos y alertas", "Base de cálculo, definición de los cuatro conceptos, coste del mes con proyección, «Sin precio de lista» (el catálogo no da precio de lista a los módulos activos y no se inventa cifra) y las alertas disparadas (presupuesto superado y límites alcanzados).", "Aclara qué es real y qué estimado y avisa antes de que el gasto sorprenda.", "Consultar consumos."),
      s("mibe", "recursos-consumo-coste", "Consumo, coste por módulo y por proveedor", "Consumo por recurso (tráfico, correos, tokens de IA, voz) con su unidad, coste real o estimado, desglose por módulo y por proveedor y evolución diaria de 14 días sembrados.", "Permite ver qué módulo o proveedor concentra el gasto.", "Consultar consumos."),
      s("mibe", "recursos-limites", "Límites de uso", "Topes técnicos por recurso y periodo: consumo, límite, porcentaje, estado (dentro, superado) y qué ocurre al llegar (aquí se rechaza el uso que lo supera).", "Distingue el tope técnico (puede bloquear) del presupuesto en euros (solo avisa).", "Consultar consumos."),
      s("mibe", "recursos-presupuestos", "Presupuestos mensuales", "Presupuesto total de 1,50 € con aviso al 80 %: gastado 4,23 € (282 %), «Presupuesto superado». Formulario para fijar otros por ámbito.", "Un presupuesto es un tope de gasto que informa y avisa; no corta el servicio ni mueve dinero.", "Administrar presupuestos para fijarlos o quitarlos."),
    ],
  },
  {
    id: "config", title: "Configuración",
    intro: "Clase de licencia, historial y preferencias de aviso de la empresa propia.",
    screens: [
      s("mibe", "configuracion-licencia-historial", "Licencia corporativa e historial", "Clase «Corporativa interna» con quién y por qué se designó, y el historial de módulos activados (quién, cuándo, retirada).", "Trazabilidad: la clase solo da derecho a activar módulos; cada uno se activa individualmente. No hay cuota, prueba, Stripe ni facturación.", "Consultar módulos; la auditoría completa es de administración."),
      s("mibe", "configuracion-avisos", "Preferencias y avisos de consumo", "Umbrales de aviso de la empresa y personales (guardados en el servidor), idioma, aviso por correo en modo simulado, avisos ya emitidos y alertas vigentes.", "Los umbrales valen en cualquier navegador; cada umbral avisa una sola vez por periodo.", "Consultar consumos para ver y editar los propios; los de la empresa los fija quien administra presupuestos."),
    ],
  },
  {
    id: "telefonia", title: "Telefonía",
    intro: "Telefonía con Zadarma como proveedor, dentro de Elephant Voice. Los números y el saldo son de la empresa y se pagan directamente a Zadarma. Todas las capturas son de simulación.",
    screens: [
      s("zad", "modulo-telefonia-crm", "Telefonía en Mi Big Elephant", "El producto «Telefonía» ya figura en el menú de Mi Big Elephant tras activar Elephant Voice.", "Entrada directa desde el CRM.", "Configurar conectores."),
      s("zad", "panel-telefonia-sin-cuenta", "Panel sin cuenta vinculada", "Panel de telefonía pendiente de configurar, con el aviso «Recorrido de prueba. Zadarma está simulado».", "Estado honesto antes de configurar: nada consultado, nada contratado.", "Configurar conectores."),
      s("zad", "panel-telefonia", "Panel de telefonía operativo", "Saldo, tarifa, licencias de Big Elephant, llamadas del mes, números contratados y Centralita (datos ficticios).", "Resume lo que factura Zadarma (aparte) y lo que va en la suscripción de Big Elephant.", "Consultar módulos; la configuración exige configurar conectores."),
      s("zad", "mis-numeros", "Mis números", "Números de la empresa y su asignación a cada servicio (Voice AI, WhatsApp AI, Centralita).", "El número sigue siendo de la empresa; Big Elephant solo asigna servicios.", "Configurar conectores."),
      s("zad", "servicios-voice-numero-asignado", "Número asignado a Voice AI", "Asignación de un número a Voice AI.", "Cada servicio usa el número que se le asigna.", "Configurar conectores."),
      s("zad", "servicios-centralita-compatibilidad", "Regla de compatibilidad con Centralita", "Centralita y Voice AI en el mismo número: la regla de compatibilidad es visible y bloquea el conflicto.", "Evita asignaciones incompatibles.", "Configurar conectores."),
      s("zad", "centralita", "Centralita", "Extensiones, grupo de atención y aplicar.", "Configuración de la centralita sobre un número propio.", "Configurar conectores."),
      s("zad", "comprobacion-servicios-whatsapp", "Comprobación por servicio", "Qué funciona y qué necesita intervención, con el estado de WhatsApp AI.", "Diagnóstico sin llamar a nadie.", "Consultar módulos."),
      s("zad", "desactivar-confirmacion", "Desactivar con confirmación", "Confirmación de desactivación: los datos se conservan.", "Reversible y sin pérdida.", "Activar y desactivar módulos."),
      s("zad", "panel-tras-reactivar", "Panel tras reactivar", "Tras reactivar Elephant Voice, cuenta y números se conservan.", "Desactivar no destruye configuración.", "Activar y desactivar módulos."),
    ],
  },
  {
    id: "numeracion", title: "Catálogo de numeración",
    intro: "Catálogo del proveedor de solo consulta: países, destinos, cuotas y documentación necesaria antes de contratar. Datos orientativos.",
    screens: [
      s("zad", "catalogo-paises", "Selector de países", "Catálogo de numeración con selector de países (solo consulta).", "Explorar dónde se puede tener número antes de registrarse.", "Consultar módulos."),
      s("zad", "catalogo-espana", "España", "España seleccionada, nota de contratación directa y destinos.", "El catálogo informa; contratar se hace directamente con el proveedor.", "Consultar módulos."),
      s("zad", "catalogo-destinos-filtrados", "Destinos filtrados por zona", "Destinos de España filtrados por zona con cuota mensual, alta y documentación.", "Comparar coste y requisitos de cada número.", "Consultar módulos."),
    ],
  },
  {
    id: "tarifas", title: "Tarifas",
    intro: "Tarifas y paquetes del proveedor con su origen y aviso de datos orientativos.",
    screens: [
      s("zad", "catalogo-tarifas-paquetes", "Tarifas y paquetes", "Tarifas y paquetes del proveedor con su origen y el aviso de que son datos orientativos.", "Base para estimar el coste mensual de la telefonía.", "Consultar módulos."),
    ],
  },
  {
    id: "asistente", title: "Asistente de Zadarma",
    intro: "Diez pasos para poner en marcha el teléfono de la empresa: elegir cuenta, explorar, registrarse y contratar, vincular, sincronizar, configurar servicios y comprobar. Se puede dejar y seguir otro día.",
    screens: [
      s("zad", "asistente-inicio", "Inicio del asistente", "Asistente de diez pasos con licencias, vinculación técnica y estado de cada servicio.", "Camino guiado y reanudable.", "Configurar conectores."),
      s("zad", "registro-enlace-socio", "Registro con enlace de socio", "Explicación y aviso de qué significa el enlace de socio.", "El enlace solo atribuye el registro; no da permisos de API ni de distribuidor.", "Configurar conectores."),
      s("zad", "registro-enlace-emitido", "Enlace de socio entregado", "Enlace ficticio entregado en simulación; no se abre ninguna web.", "La empresa se registra y contrata directamente con el proveedor.", "Configurar conectores."),
      s("zad", "registro-confirmado", "Registro y contratación confirmados", "La empresa confirma su registro y contratación.", "Se registra el hito sin tocar el proveedor.", "Configurar conectores."),
      s("zad", "vinculacion-claves-ficticias", "Vincular una cuenta existente", "Claves ficticias; el secreto va oculto (campo de contraseña).", "Las claves quedan cifradas en la bóveda de la empresa.", "Gestionar credenciales."),
      s("zad", "vinculacion-cuenta-activa", "Cuenta vinculada", "Cuenta vinculada y activa (consulta de saldo simulada).", "La cuenta pertenece a una sola empresa.", "Gestionar credenciales."),
      s("zad", "numeros-antes-de-sincronizar", "Antes de sincronizar", "Sin números detectados todavía.", "Estado inicial claro.", "Configurar conectores."),
      s("zad", "numeros-sincronizados", "Números sincronizados", "Números traídos desde la cuenta simulada.", "El catálogo propio queda al día.", "Configurar conectores."),
    ],
  },
  {
    id: "socios", title: "Programa de socios",
    intro: "Administración central (CRM › Plataforma › Telefonía): proveedor, métricas por empresa y programa de socios con comisiones. Desde aquí no se llama al proveedor, no se contrata ni se cobra nada.",
    screens: [
      s("zad", "crm-proveedor", "Proveedor", "Modo, modalidades y países de la configuración central.", "Un solo sitio donde decidir qué se ofrece.", "Administración de plataforma."),
      s("zad", "crm-empresas", "Métricas por empresa", "Empresas con vinculación, números y servicios (solo recuentos y estados).", "Seguimiento sin ver teléfonos ni contenidos.", "Administración de plataforma."),
      s("zad", "crm-empresa-detalle", "Detalle de empresa", "Detalle sin teléfonos ni contenidos.", "Privacidad por diseño.", "Administración de plataforma."),
      s("zad", "crm-socios-vacio", "Programa sin configurar", "Programa de socios pendiente de preparación.", "Muestra lo que falta antes de poder entregar enlaces.", "Administración de plataforma."),
      s("zad", "crm-socios-configurado", "Configuración privada guardada", "Enlace enmascarado, porcentaje contractual, condiciones de liquidación (ficticias); preparación con pendientes de contrato y de porcentaje de cálculo.", "La liquidación exige contrato vigente: sin él no se debe esperar comisión.", "Administración de plataforma."),
      s("zad", "crm-comisiones", "Comisiones y métricas", "Porcentaje vigente, atribución confirmada y un apunte ficticio con la comisión estimada.", "Seguimiento de comisiones sin automatizar retiradas.", "Administración de plataforma."),
    ],
  },
];

// Visualización responsive: la misma pantalla en 1440, 768 y 390
const RESP = [
  { stem: "nav-barra-corporativa", title: "Barra corporativa del panel", text: "En móvil la barra desplaza sus enlaces en horizontal sin romper la página; el botón «Volver al CRM» sigue accesible." },
  { stem: "recursos-resumen-alertas", title: "Mis recursos: resumen y alertas", text: "Las tarjetas pasan de tres columnas a una; las tablas se adaptan y las alertas siguen legibles." },
];

const STYLE = `
@page { size: A4; margin: 17mm 14mm 15mm;
  @top-left { content: "Dossier visual · Mi Big Elephant + Zadarma"; font: 7.5pt "Segoe UI", Arial, sans-serif; color: #64748b; }
  @top-right { content: "Documento para Dirección · Borrador, sin publicar · ${FECHA}"; font: 7.5pt "Segoe UI", Arial, sans-serif; color: #64748b; }
  @bottom-left { content: "Datos ficticios · entorno local de demostración"; font: 7.5pt "Segoe UI", Arial, sans-serif; color: #64748b; }
  @bottom-right { content: "Página " counter(page) " de " counter(pages); font: 7.5pt "Segoe UI", Arial, sans-serif; color: #64748b; }
}
@page cover { size: A4; margin: 0; @top-left { content: none; } @top-right { content: none; } @bottom-left { content: none; } @bottom-right { content: none; } }
* { box-sizing: border-box; }
html { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
body { margin: 0; font-family: "Segoe UI", Arial, Helvetica, sans-serif; color: #1e293b; font-size: 10.5pt; line-height: 1.4; }
.page { padding: 0; }
.cover { page: cover; height: 297mm; width: 210mm; position: relative; background: #0f172a; color: #fff; page-break-after: always; break-after: page; overflow: hidden; }
.cover .band { position: absolute; left: 0; top: 0; bottom: 0; width: 14mm; background: #c8102e; }
.cover .inner { position: absolute; left: 30mm; right: 24mm; top: 70mm; }
.cover .kicker { letter-spacing: .18em; text-transform: uppercase; font-size: 10pt; color: #cbd5e1; }
.cover h1 { font-size: 34pt; line-height: 1.12; margin: 10mm 0 6mm; }
.cover h2 { font-size: 15pt; font-weight: 400; color: #e2e8f0; margin: 0 0 18mm; }
.cover dl { margin: 0; display: grid; grid-template-columns: 34mm 1fr; row-gap: 3mm; font-size: 11.5pt; }
.cover dt { color: #94a3b8; } .cover dd { margin: 0; }
.cover .badge { display: inline-block; margin-top: 16mm; padding: 2mm 5mm; border: 1px solid #f59e0b; color: #fbbf24; border-radius: 2mm; font-size: 10.5pt; }
.cover .foot { position: absolute; left: 30mm; right: 24mm; bottom: 18mm; color: #94a3b8; font-size: 9pt; }
.sec { padding: 0; }
.chapter { break-before: page; }
h1.ch { font-size: 20pt; margin: 0 0 3mm; color: #0f172a; border-bottom: 2px solid #c8102e; padding-bottom: 2mm; }
.chnum { color: #c8102e; margin-right: 3mm; }
p.intro { margin: 0 0 6mm; color: #334155; }
.screen { break-inside: avoid-page; margin: 0 0 8mm; }
.screen.tall { break-inside: auto; }
.head { break-inside: avoid; }
.screen h3 { font-size: 12.5pt; margin: 0 0 2mm; color: #0f172a; }
.meta { font-size: 9.5pt; margin: 0 0 3mm; border-left: 3px solid #cbd5e1; padding-left: 3mm; }
.meta p { margin: 0 0 1.2mm; }
.meta b { color: #0f172a; }
figure.shot { margin: 0 0 3mm; break-inside: avoid; }
.screen:not(.tall) figure.shot .frame { width: 82%; }
.frame { width: 100%; overflow: hidden; border: 1px solid #cbd5e1; border-radius: 1.5mm; background: #fff; }
.frame img { display: block; width: 100%; }
figcaption { font-size: 8pt; color: #64748b; text-align: right; margin-top: 1mm; }
.toc { padding: 0; break-after: page; }
.toc h1 { font-size: 20pt; margin: 0 0 6mm; color: #0f172a; border-bottom: 2px solid #c8102e; padding-bottom: 2mm; }
.toc ol { list-style: none; margin: 0; padding: 0; }
.toc li { display: flex; align-items: baseline; gap: 2mm; padding: 1.6mm 0; border-bottom: 1px dotted #cbd5e1; font-size: 11.5pt; }
.toc li .n { color: #c8102e; font-weight: 700; width: 8mm; }
.toc li .t { flex: 1; } .toc li .p { color: #475569; }
.chapter .nota { font-size: 9.5pt; color: #334155; margin: 3mm 0; }
.toc .nota { margin-top: 8mm; font-size: 9.5pt; color: #475569; }
.resp { break-inside: avoid-page; margin-bottom: 6mm; }
.resp .row { display: flex; gap: 6mm; align-items: flex-start; justify-content: center; margin-top: 3mm; }
.resp .row figure { margin: 0; }
.resp .row .f768 { width: 70mm; } .resp .row .f390 { width: 34mm; }
.resp .big { width: 72%; margin: 0 auto; }
.tag { display: inline-block; font-size: 8pt; background: #e2e8f0; color: #334155; border-radius: 1mm; padding: .4mm 2mm; margin-bottom: 1.5mm; }
table.real { width: 100%; border-collapse: collapse; font-size: 10pt; margin: 3mm 0 5mm; }
table.real th, table.real td { border: 1px solid #cbd5e1; padding: 2mm 3mm; text-align: left; vertical-align: top; }
table.real th { background: #f1f5f9; }
.ok { color: #166534; font-weight: 600; } .sim { color: #92400e; font-weight: 600; }
.box { border: 1px solid #f59e0b; background: #fffbeb; border-radius: 2mm; padding: 3mm 4mm; margin: 4mm 0; font-size: 10pt; }
ul.tight { margin: 1mm 0 3mm; padding-left: 5mm; } ul.tight li { margin-bottom: 1mm; }
`;

function screenHtml(sc) {
  const img = find(sc.src, sc.stem, 1440);
  const tall = img.h / img.w > 1.0;
  const figs = figures(img);
  return `<section class="screen${tall ? " tall" : ""}"><div class="head"><h3>${esc(sc.title)}</h3><div class="meta"><p><b>Qué se ve.</b> ${esc(sc.see)}</p><p><b>Valor / decisión.</b> ${esc(sc.value)}</p><p><b>Permisos.</b> ${esc(sc.perms)}</p></div>${figs[0]}</div>${figs.slice(1).join("")}</section>`;
}
function chapterHtml(ch, idx) {
  return `<section class="chapter" id="${ch.id}"><h1 class="ch"><span class="chnum">${idx + 1}.</span>${esc(ch.title)}</h1><p class="intro">${esc(ch.intro)}</p>${ch.screens.map(screenHtml).join("")}</section>`;
}
function respChapterHtml(idx) {
  const items = RESP.map((r) => {
    const a = find("mibe", r.stem, 1440), b = find("mibe", r.stem, 768), c = find("mibe", r.stem, 390);
    const one = (img, cls) => `<figure class="shot ${cls}"><div class="frame" style="aspect-ratio:${img.w}/${img.h}"><img src="${img.url}" alt=""></div><figcaption>${img.w} px de ancho</figcaption></figure>`;
    return `<section class="resp"><h3>${esc(r.title)}</h3><div class="meta"><p><b>Qué se ve.</b> ${esc(r.text)}</p></div><figure class="shot big"><div class="frame" style="aspect-ratio:${a.w}/${a.h}"><img src="${a.url}" alt=""></div><figcaption>1440 px de ancho (escritorio)</figcaption></figure><div class="row">${one(b, "f768")}${one(c, "f390")}</div></section>`;
  }).join("");
  return `<section class="chapter" id="resp"><h1 class="ch"><span class="chnum">${idx + 1}.</span>Visualización responsive</h1><p class="intro">Las mismas pantallas en 1440 px (escritorio), 768 px (tableta) y 390 px (móvil). Todas las capturas del dossier se tomaron además en los tres anchos y están en las carpetas de capturas.</p>${items}</section>`;
}

function decisionChapterHtml(idx) {
  const gh = "https://github.com/jorgemgrande-stack";
  return `<section class="chapter" id="decision"><h1 class="ch"><span class="chnum">${idx + 1}.</span>Resumen para la decisión de publicación</h1>
<div class="box">Las cuatro PR siguen <b>en borrador</b>. No se ha fusionado, desplegado, migrado en producción, aprovisionado ni contratado nada. La publicación de <b>Mi Big Elephant</b> (publicación 1) no depende de Zadarma (publicación 2); la publicación 2 sí requiere la 1.</div>
<h3>Estado de cada PR</h3>
<table class="real"><thead><tr><th style="width:11%">PR</th><th style="width:15%">Último commit</th><th>CI (último commit) · dependencias · pruebas · requisitos pendientes</th></tr></thead><tbody>
<tr><td>Core #1344<br>Mi Big Elephant</td><td>241848ec</td><td><span class="ok">CI verde</span>: validación previa completa (todas las pruebas con MySQL, 31 min 48 s) y secretos. <a href="${gh}/nayade_experiences_platform/actions/runs/49603185143">ejecución 49603185143</a>. Depende de: nada (base integration/elephant-source, registro en 0020 → 0021). Pruebas: e2e MySQL de empresa interna, permisos, Studio, recursos y navegación; 115 de 115 en la integración final; tsc con los 6 errores previos. Pendiente: secreto CORPORATE_ACCESS_SECRET, aprobación de aplicar-production.</td></tr>
<tr><td>CRM #289<br>Mi Big Elephant</td><td>8391fc51</td><td><span class="ok">CI verde</span> (build 1 min 43 s). <a href="${gh}/big-elephant-crm/actions/runs/49625636629">ejecución 49625636629</a>. Depende de Core #1344 ya publicado (no fusionar antes). Clasificación de publicación: ordinaria.</td></tr>
<tr><td>Core #1293<br>Zadarma</td><td>9b99a8c8</td><td><span class="ok">CI verde</span> (validación completa 37 min 46 s). <a href="${gh}/nayade_experiences_platform/actions/runs/49615005623">ejecución 49615005623</a>. <b>Apilada sobre #1344</b>: su rama contiene todos los commits de #1344 (la base de la PR sigue siendo integration/elephant-source); aporta registro 0022 y 0023 y empresa 0102. Pruebas: Zadarma 290 unitarias y MySQL 16/16, 9, 5, 5; tsc con los 6 errores previos. Pendiente: validación con proveedor (ver capítulo final).</td></tr>
<tr><td>CRM #288<br>Zadarma</td><td>fa4f3115</td><td><span class="ok">CI verde</span> (build 1 min 40 s). <a href="${gh}/big-elephant-crm/actions/runs/49625650385">ejecución 49625650385</a>. Incluye los commits de CRM #289. Depende de #1293 y #289 publicadas.</td></tr>
</tbody></table>
<p class="nota"><b>Cómo se verificará #1293 sobre la base definitiva.</b> Su CI actual valida el árbol apilado (#1344 + Zadarma) contra integration sin #1344. Tras fusionar #1344 se actualizará #1293 con la nueva integration (queda solo el diff de Zadarma), se comprobará que 0021, 0022 y 0023 siguen libres y consecutivas, se esperará a que su CI vuelva a pasar completa sobre esa base y se repetirá la clasificación de publicación antes de fusionarla. No se fusiona #1293 sin esa ejecución verde.</p>
<h3>Orden de publicación</h3>
<ol><li>Dirección introduce <b>CORPORATE_ACCESS_SECRET</b> (valor distinto en live y production) en los servicios <code>core</code> y <code>controlplane</code> de Railway.</li>
<li>Fusionar <b>Core #1344</b> con merge commit (sin comprimir). Se publica en live automáticamente; comprobar con la acción <code>estado</code>.</li>
<li>Fusionar <b>CRM #289</b> y comprobar su publicación.</li>
<li>Production: lanzar <code>preparar-production</code> y, con la aprobación de Dirección, <code>aplicar-production</code> con el commit exacto.</li>
<li><i>Publicación 2, cuando se decida:</i> actualizar y verificar #1293 (ver arriba) → fusionar #1293 → CRM #288 → <code>aplicar-production</code> con su commit.</li></ol>
<h3>Comprobaciones inmediatas posteriores</h3>
<ul><li>Estado de cada servicio y commit desplegado (acción <code>estado</code>); registro en 0021 (después 0023).</li>
<li>Una empresa comercial existente sigue sirviendo con normalidad (lectura, inicio de sesión, un cobro simulado en live).</li>
<li>Acceso corporativo: pase firmado → entrada al panel (200/302), segundo canje del mismo pase rechazado (403), sin secreto el acceso queda cerrado.</li>
<li>Con la empresa interna designada: barra corporativa, «Licencia corporativa · Big Elephant», Mis recursos con sus datos y Studio con un editor sin permiso de publicar.</li>
<li>Sin errores nuevos en registros de CP y Core durante los primeros minutos; alertas administrativas sin avisos nuevos.</li></ul>
<h3>Procedimiento de recuperación</h3>
<ul><li>Antes de aplicar en production se hace copia de seguridad y simulación de migraciones (acciones del flujo).</li>
<li>Marcha atrás del código con las acciones <code>revertir-*</code> del flujo de despliegue (vuelve al despliegue anterior de cada servicio).</li>
<li>Las migraciones del registro son aditivas: los <code>.down</code> de 0021–0023 devuelven el marcador y <b>conservan tablas y datos</b>; no hace falta ejecutarlos para volver atrás. El <code>.down</code> de la 0102 de empresa es destructivo (borra las tablas de Zadarma): no se usa.</li>
<li>Si el CRM falla, se revierte su publicación; el Core nuevo es compatible con el CRM anterior y viceversa (ensayado).</li></ul>
<h3>Por qué production exige aprobación (clasificación «extraordinaria»)</h3>
<table class="real"><tbody>
<tr><td style="width:34%">server/localAuth.ts (#1344 y #1293)</td><td>Autenticación y sesiones. Añade <code>createCorporateRouter</code>: canje del pase corporativo firmado (un solo uso, 60 s) por una sesión de panel normal. No modifica el inicio de sesión existente ni los usuarios ya creados (conservan rol y permisos). Inactivo sin secreto.</td></tr>
<tr><td>server/internalTenants/budgets.ts y capabilities.ts (#1344 y #1293)</td><td>«Operación destructiva»: sendos <code>DELETE</code> acotados por empresa y clave — quitar un presupuesto (<code>DELETE FROM internal_budgets WHERE tenant_id = ? AND scope = ?</code>) y restablecer un permiso individual a su valor por defecto (<code>DELETE FROM internal_corporate_capabilities WHERE operator_id = ? AND capability = ?</code>). Son acciones de usuario sobre tablas nuevas; no tocan datos existentes.</td></tr>
<tr><td>.gitleaks.toml (solo #1293)</td><td>Control de secretos: añade excepciones para 5 valores ficticios de pruebas históricas de Zadarma (sin reescribir historia). No contiene ni permite secretos reales.</td></tr>
<tr><td>server/zadarma/store.ts (solo #1293)</td><td>«Operación destructiva»: <code>DELETE</code> de asignaciones de número y de plantillas de SMS, acotados por identificador, sobre tablas nuevas de Zadarma.</td></tr>
</tbody></table>
<h3>Resultado del ensayo local de despliegue</h3>
<p>Con una empresa comercial en marcha y un sondeo cada segundo: <b>120 de 120</b> comprobaciones correctas; 0 fallos al solapar versiones de código y esquema; migraciones 0021, 0022 y 0023 en 0,5 s cada una. <b>Único corte observado: de 5 a 7 s (6 fallos 502 seguidos en el primer ensayo, 7 en la repetición) durante el reinicio duro de un servicio</b>; es un resultado del ensayo local, no una medición de Railway. Con healthcheck en <code>core</code> y <code>controlplane</code> se espera evitarlo; hay que confirmarlo en Railway.</p>
<h3>Qué se validó en navegador y qué se simuló</h3>
<table class="real"><thead><tr><th style="width:36%">Recorrido</th><th>Validación</th></tr></thead><tbody>
<tr><td>Navegación corporativa, licencia corporativa, Mi espacio, Connect, activación de módulos</td><td><span class="sim">Navegador real (Playwright/Chromium) sobre la pila real del Core y del plano de control, MySQL local, datos ficticios</span>; 1440, 768 y 390 px; sin errores propios de consola ni red.</td></tr>
<tr><td>Studio: editor sin permiso de publicar y publicador</td><td><span class="sim">Navegador real, entorno local.</span> Además, pruebas de servidor (e2e MySQL): el editor guarda borrador y recibe «Necesitas permiso de publicación» (403 con código estable) al publicar, despublicar, eliminar, tocar dominios o ajustes críticos.</td></tr>
<tr><td>Permisos, empleados, Mis recursos y Configuración</td><td><span class="sim">Navegador real, entorno local</span>; consumos, presupuesto y alertas sembrados con datos ficticios; correo de avisos en modo simulado (no sale ninguno).</td></tr>
<tr><td>Zadarma: los 17 pasos, catálogo, tarifas, asistente, vinculación, numeración, Voice AI, Centralita, WhatsApp AI, desactivar/reactivar y programa de socios</td><td><span class="sim">Navegador real contra el proveedor SIMULADO</span>: ninguna llamada real; registro, vinculación, sincronización y asignaciones son simulados.</td></tr>
<tr><td>Lecturas reales de Zadarma (fase 1)</td><td><span class="ok">Real, solo lectura, no repetida en esta fase</span>: 17 peticiones, 15 correctas, 2 rechazadas por permisos Reseller; saldo 0,40 €, tarifa Standard, 107 países, 162 destinos españoles, 5 tarifas, 8 paquetes.</td></tr>
</tbody></table>
<h3>Zadarma: pendiente con el proveedor</h3>
<ul><li><b>Contratación</b>: alta real del cliente con el enlace de socio, confirmación del formato del enlace y de la atribución verificable.</li>
<li><b>Números</b>: contratación y sincronización de numeración real, requisitos de documentación por país.</li>
<li><b>Llamadas</b> (y SMS): llamadas de prueba reales, avisos firmados del proveedor, cuenta con saldo; SMS está «no disponible todavía».</li>
<li><b>Permisos Reseller</b>: dos peticiones rechazadas en la fase 1; el modelo principal es el programa de socios con contratación directa. El distribuidor oficial queda separado y desactivado.</li>
<li><b>Comisiones y liquidaciones</b>: formato del extracto, contrato y retirada (la retirada no se automatiza).</li>
<li><b>Código compartido con Mi Big Elephant</b>: la publicación 2 comparte con la 1 la cadena de migraciones del registro (0022 y 0023 exigen la 0021), el plano de control (<code>controlPlane/api.ts</code>, <code>main.ts</code>), el montaje de rutas del Core, el menú y las páginas de Elephant Connect y de la barra corporativa, y el banco de pruebas. No comparte flujo de despliegue propio: ambas publicaciones usan el mismo flujo; Zadarma apagada por defecto (sin <code>ZADARMA_MODE</code> la telefonía queda en «off»).</li></ul>
</section>`;
}
function realChapterHtml(idx) {
  return `<section class="chapter" id="real"><h1 class="ch"><span class="chnum">${idx + 1}.</span>Qué es real y qué es simulación</h1>
<div class="box"><b>Todo lo que se ve en este documento son datos ficticios</b> de un entorno local aislado: empresas, personas, correos de ejemplo (@big.example), números de teléfono, claves, saldos, consumos y comisiones están inventados. No hay ninguna llamada a proveedores reales desde las capturas, ni cobros, ni correos enviados.</div>
<h3>Zadarma</h3>
<table class="real"><thead><tr><th style="width:34%">Aspecto</th><th>Estado</th></tr></thead><tbody>
<tr><td>Validación contra el proveedor (fase 1)</td><td><span class="ok">Real, solo lectura.</span> 17 peticiones: 15 correctas y 2 rechazadas por permisos Reseller. Saldo 0,40 €, tarifa Standard, 107 países, 162 destinos españoles, 5 tarifas y 8 paquetes.</td></tr>
<tr><td>Recorrido comercial completo (registro con enlace de socio, vinculación, sincronización de números, asignación a servicios, centralita, programa de socios y comisiones)</td><td><span class="sim">Validado solo en simulación.</span> Pendiente de validar con el proveedor.</td></tr>
<tr><td>Capacidades de distribuidor (Reseller)</td><td>No disponibles con los permisos actuales (2 rechazos). El modelo principal es el programa de socios con contratación directa de la empresa.</td></tr>
<tr><td>Cifras de las pantallas de telefonía</td><td>Ficticias (saldo, números, cuotas, comisiones).</td></tr>
</tbody></table>
<h3>Mi Big Elephant</h3>
<table class="real"><thead><tr><th style="width:34%">Aspecto</th><th>Estado</th></tr></thead><tbody>
<tr><td>Navegación, permisos, Studio, recursos y configuración</td><td><span class="sim">Probado en un entorno local aislado</span> con la pila real del Core y del plano de control sobre MySQL local; no está desplegado.</td></tr>
<tr><td>Consumos, presupuesto y alertas</td><td>Sembrados con datos ficticios de 14 días; el aviso por correo funciona en modo simulado (no sale ningún correo).</td></tr>
<tr><td>Empleados y roles</td><td>Personas ficticias creadas solo para la demostración.</td></tr>
<tr><td>Estado del trabajo</td><td><b>Borrador, sin publicar</b>: nada fusionado, desplegado ni migrado en producción.</td></tr>
</tbody></table>
</section>`;
}

// El orden pedido: Navegación … Configuración · Telefonía · Catálogo · Tarifas · Asistente · Socios · Responsive · Real/Simulación
const ORDER = [{ id: "decision", title: "Resumen para la decisión de publicación", html: (n) => decisionChapterHtml(n) }, ...CH.map((c, i) => ({ id: c.id, title: c.title, html: (n) => chapterHtml(c, n) })), { id: "resp", title: "Visualización responsive", html: (n) => respChapterHtml(n) }, { id: "real", title: "Qué es real y qué es simulación", html: (n) => realChapterHtml(n) }];

const coverHtml = `<section class="cover"><div class="band"></div><div class="inner"><div class="kicker">Big Elephant · Documento para Dirección</div><h1>Dossier visual<br>Mi Big Elephant + Zadarma</h1><h2>Recorrido funcional por pantallas, con permisos y límites de lo validado</h2>
<dl><dt>Fecha</dt><dd>${FECHA}</dd><dt>Destinatario</dt><dd>Dirección</dd><dt>Estado</dt><dd>Borrador, sin publicar</dd><dt>Datos</dt><dd>Ficticios (entorno local de demostración)</dd></dl><div class="badge">BORRADOR · SIN PUBLICAR · NO DESPLEGADO</div></div>
<div class="foot">Generado con scripts/mibe/dossier.mjs a partir de las capturas de capturas_v3. Capturas en 1440, 768 y 390 px.</div></section>`;
const tocHtml = (pages) => `<section class="toc"><h1>Índice</h1><ol>${ORDER.map((c, i) => `<li><span class="n">${i + 1}</span><span class="t">${esc(c.title)}</span><span class="p">${pages ? pages[i] : ""}</span></li>`).join("")}</ol><p class="nota">Cada capítulo explica qué se ve, qué decisión o valor aporta y qué permisos aplican. Los permisos corporativos de Mi Big Elephant son once capacidades independientes de los permisos globales del CRM. Las páginas indicadas cuentan la portada como página 1.</p></section>`;

const wrap = (body) => `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Dossier visual Mi Big Elephant + Zadarma</title><style>${STYLE}</style></head><body>${body}</body></html>`;

// ── Render ───────────────────────────────────────────────────────────────────────────────
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dossier-"));
const browser = await chromium.launch();
const ctx = await browser.newContext();
async function render(html) {
  const f = path.join(tmp, `p${Math.random().toString(36).slice(2)}.html`);
  fs.writeFileSync(f, html);
  const page = await ctx.newPage();
  await page.goto(pathToFileURL(f).href, { waitUntil: "load" });
  await page.evaluate(() => Promise.all([...document.images].map((i) => (i.complete ? 0 : new Promise((r) => { i.onload = i.onerror = r; })))));
  const buf = await page.pdf({ format: "A4", printBackground: true, preferCSSPageSize: true });
  await page.close();
  return buf;
}
const countPages = (buf) => (buf.toString("latin1").match(/\/Type\s*\/Page[^s]/g) ?? []).length;

// 1) páginas por capítulo (cada uno empieza en página nueva)
const counts = [];
for (let i = 0; i < ORDER.length; i++) {
  const buf = await render(wrap(ORDER[i].html(i)));
  counts.push(countPages(buf));
  console.log(`capítulo ${i + 1} ${ORDER[i].title}: ${counts[i]} páginas`);
}
if (counts.some((c) => c < 1)) throw new Error("No se pudieron contar las páginas de un capítulo");
const tocPages = countPages(await render(wrap(tocHtml(null))));
let p = 1 + tocPages + 1;
const starts = counts.map((c) => { const s0 = p; p += c; return s0; });
// 2) documento completo (portada + índice + capítulos) con numeración correcta en el índice
const body = coverHtml + tocHtml(starts) + ORDER.map((c, i) => c.html(i)).join("");
if (process.env.DUMP_HTML) fs.writeFileSync(process.env.DUMP_HTML, wrap(body));
const full = await render(wrap(body));
fs.mkdirSync(path.dirname(OUT_PDF), { recursive: true });
fs.writeFileSync(OUT_PDF, full);
await browser.close();
fs.rmSync(tmp, { recursive: true, force: true });
console.log(`PDF: ${OUT_PDF} · ${countPages(full)} páginas (esperadas ${p - 1}) · ${(full.length / 1048576).toFixed(1)} MB`);
