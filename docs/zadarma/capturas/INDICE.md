# Índice de capturas de Zadarma en Elephant Connect

PR #1293 (borrador). **Todas las capturas son de la simulación** (`ZADARMA_MODE=simulated`, datos ficticios): ninguna se ha hecho con Zadarma real. La excepción es `mkt-07`, tomada en el panel de una empresa de pruebas real y que no toca Zadarma.

Cómo reproducir el entorno: `docs/zadarma/PILOTO.md`, secciones 1 y 8. Cómo repetirlo con una cuenta real: `docs/zadarma/GUION_CUENTA_REAL.md`.

Los nombres de archivo no se han cambiado (el cuerpo del PR enlaza a ellos); este índice los agrupa por pantalla.

## 1. Marketplace del panel · «Amplía tu empresa»
| Captura | Qué muestra |
|---|---|
| `mkt-01-empresa-con-modulo-whatsapp-gestionar` | Empresa con el módulo: WhatsApp AI primero, «Contratado» y «Gestionar» |
| `mkt-02-empresa-piloto-centralita-y-sms-en-piloto` | Empresa piloto: Centralita y SMS «En piloto» con «Abrir vista simulada» |
| `mkt-03-ficha-whatsapp-numero-asignado-y-conexion` | Ficha de WhatsApp AI: «Número asignado» y «WhatsApp conectado» por separado |
| `mkt-04-movil-centralita-y-sms-en-piloto` | Lo mismo que `mkt-02` en móvil (390 px) |
| `mkt-05-empresa-que-puede-contratar-whatsapp` | Empresa sin el módulo: recorrido de contratación asistida (compras cerradas en la demo) |
| `mkt-06-empresa-sin-voice-centralita-y-sms-llevan-a-voice` | Sin Voice: Centralita y SMS llevan a la ficha de Voice |
| `mkt-07-contratar-ahora-sin-suscripcion-activa` | Entorno de pruebas real, Elephant Full Equipment (plan de cortesía): «Contratar ahora» abre el diálogo y el servidor responde «La empresa no tiene una suscripción activa»; se cancela antes de Stripe. Lo corrige #1301 |

## 2. Telefonía (conectar la cuenta y Mis números)
| Captura | Qué muestra |
|---|---|
| `conectar-01-claves-ficticias` | «Conectar mi cuenta» con claves ficticias |
| `conectar-02-cuenta-activa-tras-recargar` | Cuenta activa tras recargar |
| `conectar-03-cambiar-claves-otra-cuenta-rechazada` | Otra clave rechazada sin tocar lo guardado |
| `conectar-04-teclado-foco-en-el-boton` | Uso con teclado |
| `piloto-conexion-01-confirmar-desconexion` · `02-desconectada-recargada` · `03-reconectada-con-asignaciones` | Desconexión y reconexión con asignaciones intactas |
| `mis-numeros-02-disponible-asignado-pendiente` · `03-asignado-a-dos-modulos` · `04-quitar-whatsapp-voice-sigue` | Estados y reparto de un número entre módulos |
| `piloto-numeros-01-fichas-con-modulos-y-enlaces` | Fichas con el módulo que usa cada número |
| `piloto-movil-01-mis-numeros-ficha` | Mis números en móvil |

## 3. Elephant Voice
| Captura | Qué muestra |
|---|---|
| `voice-01-numero-asignado-destino-humano` | Número asignado y destino humano |
| `piloto-voice-01-numero-agente-y-que-falta` | Número del agente y «Qué queda para recibir llamadas» |
| `piloto-movil-02-voice-que-queda` | Móvil |

## 4. Elephant WhatsApp AI
| Captura | Qué muestra |
|---|---|
| `wa-01-codigo-de-prueba` … `wa-09-paso-de-meta` | Pedido del número: código, coste, documentos, revisión, rechazo con motivo, corrección, número activo y paso de Meta |
| `wa-11-usar-mi-numero-pasos-claros` | «Usar mi número» |
| `piloto-wa-00-elegir-zona-y-numero` · `01-numero-asignado-y-whatsapp-no-conectado` | «Contratar un número» y «Número asignado» ≠ «WhatsApp conectado» |
| `movil-01-wa-contratar-coste-y-requisitos` · `movil-02-wa-grupo-de-documentos` · `piloto-movil-05-whatsapp-numero` | Móvil (390 px) |

## 5. Elephant Centralita
| Captura | Qué muestra |
|---|---|
| `centralita-00` … `centralita-04` | Grupo con extensiones, aplicar por primera y segunda vez sin duplicar, historial de llamadas |
| `piloto-centralita-01-extensiones-y-grupo` · `02-a-donde-ira-una-llamada` | Vista «A dónde irá una llamada» |
| `piloto-movil-03-centralita-a-donde-ira` | Móvil |

## 6. Elephant SMS
| Captura | Qué muestra |
|---|---|
| `sms-01-sin-numeracion-compatible` | Aviso de que un número fijo no envía SMS |
| `sms-02-compositor-historial-bandeja` | Envío, historial y bandeja |
| `piloto-sms-01-historial-aceptado-y-rechazado` | Leyenda de estados |
| `piloto-movil-04-sms-historial` | Móvil |

## 7. Web pública · Elephant Connect (PR #77 de `bigelephant-web`)
| Captura | Qué muestra |
|---|---|
| `web-01-connect-comunicaciones-escritorio` | Área «Comunicaciones», WhatsApp AI primero |
| `web-02-connect-en-piloto-escritorio` | Tarjetas de Centralita y SMS «En piloto» |
| `web-03-connect-en-piloto-movil` | Móvil |
