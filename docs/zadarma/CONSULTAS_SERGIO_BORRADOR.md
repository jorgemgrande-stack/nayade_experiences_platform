# Borrador de consultas para Sergio (Zadarma) — NO ENVIADO

> Estado: borrador para revisión de Dirección. No se ha contactado a Zadarma. No contiene datos de clientes, claves ni importes.
> Origen: lo que la documentación pública no aclara (ver `ASISTENTE_REFERENCIA_ESPANA.md`, §7 y §7 ter).

---

Hola Sergio:

Gracias por tu respuesta sobre el modelo para España (programa de enlace de referencia, cuenta y numeración a nombre del cliente, cliente que contrata y paga directamente en Zadarma). Estamos integrando ese modelo y, para no asumir nada que no esté documentado, necesitamos que nos confirmes lo siguiente:

**Programa de enlace de referencia**

1. ¿Existe alguna exportación, informe o API con los clientes referidos, las comisiones devengadas y los pagos? Si no existe, ¿cómo concilian los socios lo que cobran con lo que han referido?
2. ¿La atribución del enlace alcanza a una cuenta de Zadarma que el cliente ya tenía antes? ¿Cuál es la ventana de atribución (duración de la cookie) y qué ocurre si el cliente se registra sin pasar por el enlace?
3. Las páginas indican una comisión mínima del 10 % «según condiciones individuales». ¿Hay escalones o condiciones superiores, y se aplican durante toda la vida del cliente o por un tiempo limitado?
4. ¿Las reglas del programa tienen requisitos o restricciones específicos para clientes en España?

**Cuenta de distribuidor y API de socios**

5. En la cuenta de distribuidor, ¿qué significa exactamente «(10 %)» en el margen? ¿Los métodos `/v1/reseller/*` exigen cuenta de distribuidor o también sirven con el programa de enlace?

**Configuración de la centralita por API**

6. Si configuramos la centralita de un cliente por API con las claves de su propia cuenta, ¿Zadarma exige alguna autorización escrita del titular? ¿En qué forma?
7. ¿Cómo se calcula exactamente la cabecera `Signature` de los avisos (webhooks)? ¿Hay direcciones IP de emisión además de 185.45.152.40/30?

**Integración con un agente de voz por SIP (Vapi)**

8. Para troncales SIP de terceros contra `pbx.zadarma.com`: ¿qué códecs se admiten, cuántos canales simultáneos por extensión y qué direcciones IP deberíamos permitir?

Con tus respuestas ajustaremos la integración sin prometer a los clientes nada que Zadarma no confirme (por ejemplo, atribución retroactiva).

Gracias de antemano.
