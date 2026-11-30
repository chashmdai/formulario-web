> Sesión y vista previa incluyen runNumero/runDv de origen cuando están disponibles; GET /api/identidad/atributos proyecta su procedencia. El RUN concatenado sigue compatible y las listas completas no se limitan por la cantidad de campos visibles.

> Identidad actualizada: [componentes originales y compatibilidad](../contratos/identidad-componentes-v1.1.md). Sesión y vista previa añaden nombresComponentes/apellidosComponentes; las cadenas anteriores se conservan como representación derivada.

> API del backend público. El contrato nuevo de entrega está en [contratos](../contratos/README.md); estas rutas originales se conservan.

# API inicial

Origen único. Sesión mediante cookie `SIGERSESSION`; sin tokens de CU entregados al cliente. Respuestas sin caché. Errores de validación `application/problem+json` sin eco de entrada sensible.

| Método/ruta | Autorización | Contrato |
|---|---|---|
| GET `/oauth2/authorization/claveunica` | Pública | 302 al authorize oficial; 503 mientras callback no esté aprobado. |
| GET `/redirect` | Callback | Spring recibe code/state, valida y autentica; no guarda ni expone parámetros. 409 si ya existe identidad autenticada; callbacks falsos no cierran una sesión activa. |
| GET `/api/session` | Pública | `{authenticated,identity:{run,nombres,apellidos}\|null,environment,loginAvailable}`. |
| GET `/api/csrf` | Pública | `{token,parameterName,headerName}`; token CSRF de aplicación, distinto de tokens CU. Renovar tras login/logout. |
| POST `/api/comunicaciones/preview` | Sesión + CSRF | Cuerpo `{mensaje}`: 1–2000 caracteres, no blanco; campos adicionales rechazados. Respuesta `{identidad:{run,nombres,apellidos},mensaje,almacenada:false}`. No recepción definitiva. |
| POST `/auth/logout` | CSRF | Invalida sesión/cookie local y 302 al logout CU con URI registrada. Formulario HTML de página completa. |
| GET `/logout` | Retorno CU | Invalida sesión residual anónima y 303 al origen público. 409 si existe identidad activa: cierre local requiere POST/CSRF y ya debe haber ocurrido antes de CU. |
| GET `/auth/session-expired` | Sin sesión activa | 303 al logout CU; 409 si existe identidad activa, para exigir POST/CSRF. |

CSRF puede enviarse como el header indicado por `/api/csrf` o como campo de formulario. POST sin CSRF: 403; sin autenticación pero con CSRF válido: 401; mensaje inválido/campos desconocidos: 400. Ningún campo RUN/nombre remitido por cliente se toma como identidad. DTO de Comunicación solo admite mensaje.
# Ampliación 19-10-2026 · NNA provisional

`GET /api/nna/capacidades` es público. `POST /api/nna/comunicaciones` requiere sesión anónima, HTTPS, CSRF, `Idempotency-Key`, campos declarados y aviso; no admite identidad CU aportada por el cliente. Estado y comprobante bajo `/api/nna/comunicaciones/{id}` requieren la sesión originadora. No hay listado ciudadano. [Contrato y errores](../contratos/comunicacion-nna-v2.0.md), [habilitación exclusivamente local](FORMULARIO_NNA_PROVISIONAL.md). El DTO adulto de la API inicial no se amplía con campos NNA. Nuevos ingresos adultos también vinculan estado/comprobante a su sesión. No se restaura ninguna entrega al recargar.


# Ampliación 27-11-2026 · antecedentes complementarios (implementado en A04)

[Contrato 1.0](../contratos/antecedentes-complementarios-v1.0.md) acordado con SIGER 0.9.1 (gate A00) e implementado en el gate A04 (paquete `antecedentes`, migración V14 `invitacion_antecedentes`). La función nace apagada (`formulario.antecedentes.habilitado=false`): sin ella las rutas de integración responden 503 y el aporte no está disponible. Encenderla exige ClaveÚnica habilitada con `callback-approved`, el perfil `jdbc-reception`, `formulario.habilitado` y `formulario.multimedia.habilitada`; si falta algo, el arranque se rechaza (`HabilitacionAntecedentes`).

| Método/ruta | Autorización | Contrato |
|---|---|---|
| POST `/integracion/v3/antecedentes/invitaciones` | Bearer de integración + `X-Siger-Clave` y `X-Siger-Firma` (Ed25519 de SIGER sobre `SIGER-INVITACION-v1
` + bytes exactos del cuerpo, verificada antes de leer el JSON) | Crea una invitación (solo la huella del token, RUN esperado, texto solicitado, vencimiento, folio). 201 nueva; 200 repetición con los mismos valores (o `USADA` con los mismos valores); 409 otros valores, `publicId` revocado o `tokenSha256` de otra invitación; 400 lectura estricta; 401; 403 firma o clave; 503 apagado. |
| POST `/integracion/v3/antecedentes/invitaciones/{publicId}/revocacion` | Igual | Revoca; 200 siempre, también para un `publicId` desconocido (queda REVOCADA sin token, RUN ni texto, y una creación posterior responde 409); una `USADA` responde 200 con `"estado":"USADA"`. |
| GET `/antecedentes` | Pública | La misma aplicación estática. El script lee el token del fragmento (`#`), lo quita de la dirección con `history.replaceState` antes de cualquier solicitud y lo canjea. |
| POST `/api/antecedentes/canje` `{"token"}` | HTTPS + CSRF | Siempre 204: no revela si la invitación existe ni su estado. La sesión guarda solo el `publicId` (nunca el token). |
| GET `/api/antecedentes/estado` | HTTPS | `SIN_ENLACE`, `REQUIERE_CLAVEUNICA` (igual para cualquier token antes de ClaveÚnica), `NO_DISPONIBLE` (un solo mensaje para vencida, revocada, usada, RUN distinto o token desconocido), `LISTA` (texto solicitado, folio, vencimiento, recorrido del aporte y versión del aviso, solo con sesión ClaveÚnica y RUN igual al esperado) o `ENTREGADA` (comprobante en pantalla). |
| POST `/api/antecedentes/aporte` `{"texto","avisoVersion"}` | Sesión ClaveÚnica (`ROLE_CIUDADANO` con su evidencia de userinfo) + HTTPS + CSRF | Una sola entrega: texto opcional (1 a 4.000 caracteres) y adjuntos multimedia del recorrido del aporte, al menos uno de los dos; aviso de privacidad de adultos. En una transacción la invitación queda `USADA` y se custodia el documento `ANT-1.0`; `recibidaEn` (reloj del Formulario) debe estar entre la creación de la invitación y `venceEn`. Repetir el mismo envío devuelve el mismo comprobante; otro envío, 409. |

Los adjuntos usan las rutas multimedia existentes (`/api/formulario/recorridos/{recorrido}/cargas`, manifiesto y política) con el recorrido que entrega `estado` (tipo `ANTECEDENTE`, misma inspección, ClamAV y cuotas). Ese recorrido no abre las rutas ordinarias (personas, identificación, declaración, envío, estado ni resumen del formulario: 404). El identificador de la operación `ANT-1.0` es el del recorrido del aporte. Tras ClaveÚnica, una sesión que canjeó un enlace vuelve a `/antecedentes` (sin datos en la URL).

La entrega viaja como versión documental `ANT-1.0` por `/integracion/v3/formulario-completo/entregas`, solo para un consumidor que la pida en `X-Formulario-Versiones` (también con la función apagada, para drenar lo pendiente). El ACK es el comprobante institucional 1.0 del canal `FORMULARIO_WEB_PUBLICO`. La retención, el retiro, el recibo mínimo, la garantía y el respaldo tratan `ANT-1.0` como 1.0/1.1 (`DocumentoCompleto`). Una invitación vencida queda `VENCIDA` y se anulan su RUN esperado y su texto solicitado (también al quedar `USADA` o `REVOCADA`); se conservan `token_sha256` y `cuerpo_sha256` para la idempotencia.

**Precisión del orden de verificación (contrato 2.3).** Con la integración abierta rige 401 (Bearer) → 503 (función apagada) → 403 (clave o firma) → 400 (lectura estricta). Con toda la integración cerrada (`publico.integracion.habilitada=false`), el filtro compartido de `/integracion/**` responde 503 antes de mirar el Bearer, como en el resto de la integración.

**Limitación conocida.** Mientras rija el acceso temporal con contraseña (hasta el 15/12/2026), el paso por su pantalla pierde el fragmento `#token` del enlace: habría que volver a abrir el enlace del correo después de ingresar la contraseña. No se modifica el acceso temporal; las invitaciones se encienden solo con ClaveÚnica certificada (D65).
