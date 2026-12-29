# ES-048 fase 2 (solo diseño, NO implementada): captura de URL de referencia

Objetivo: que un servidor capture una URL pública y la entregue al comparador. Es la parte con riesgo (SSRF), por eso no se implementa en la fase 1.

## Reglas de seguridad (todas obligatorias)
1. Solo `https` (puerto 443) y `http` (puerto 80). Cualquier otro esquema o puerto se rechaza (`file:`, `ftp:`, `data:`, `javascript:`, puertos propios).
2. Resolución DNS propia (no la del navegador de captura): se resuelve el host una vez, se valida y se conecta a esa IP concreta (fija la IP: evita DNS rebinding).
3. Se rechazan IPv4/IPv6 privadas, loopback, link-local, multicast, no especificadas y de metadatos de nube (`10/8`, `172.16/12`, `192.168/16`, `127/8`, `169.254/16` incl. `169.254.169.254`, `100.64/10`, `0.0.0.0/8`, `::1`, `fc00::/7`, `fe80::/10`, `::ffff:` mapeadas, `fd00:ec2::254`), tanto si vienen en la URL (también decimal/octal/hex) como al resolver el nombre.
4. La misma validación en CADA redirección (máx. 3) y en CADA subpetición del navegador de captura (interceptación de red: se aborta lo que no pase). Sin credenciales en la URL (`user:pass@`).
5. Lista de destinos permitidos por empresa en `system_settings` (clave `studio.refCapture.allowedHosts`, vacía por defecto = función apagada). Solo se capturan hosts de esa lista.
6. Concurrencia 1 (cola global); máx. 20 capturas por empresa y día; timeout total 20 s; tamaño máximo de respuesta y de imagen (8 MB, mismo límite que `reference.ts`); viewport fijado por el servidor.
7. La imagen no se guarda: se devuelve en la respuesta y se descarta; el navegador de captura corre sin sesión, sin cookies y en un perfil efímero, sin acceso a la red interna (reglas de salida del contenedor como segunda barrera).
8. Auditoría: cada captura registra empresa, usuario, host (sin query), resultado y duración; los rechazos por política se registran también.
9. Permiso RBAC propio y apagado por defecto; interruptor por empresa.

## Pruebas exigidas antes de abrir la fase 2
Tabla de URLs hostiles (IPs en decimal/hex/octal, `localhost.`, `[::1]`, `0x7f.1`, DNS que devuelve 127.0.0.1, redirección 302 a 169.254.169.254, subpetición a red interna, rebinding en la segunda resolución), límites de cuota y concurrencia, timeout y ausencia de persistencia.
