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


# Ampliación 27-11-2026 · antecedentes complementarios (contrato, implementación en A04)

[Contrato 1.0](../contratos/antecedentes-complementarios-v1.0.md) acordado con SIGER 0.9.1 (gate A00). **Implementación en A04; estas rutas aún no existen.** La función nace apagada (`formulario.antecedentes.habilitado=false`) y no arranca encendida sin ClaveÚnica aprobada.

| Método/ruta | Autorización | Contrato |
|---|---|---|
| POST `/integracion/v3/antecedentes/invitaciones` | Bearer de integración + `X-Siger-Clave` y `X-Siger-Firma` (Ed25519 de SIGER sobre `SIGER-INVITACION-v1\n` + cuerpo exacto) | Crea una invitación (huella del token, RUN esperado, texto solicitado, vencimiento, folio). 201/200 idempotente; 409 conflicto o `publicId` revocado; 400 lectura estricta; 401; 403 firma o clave; 503 apagado. |
| POST `/integracion/v3/antecedentes/invitaciones/{publicId}/revocacion` | Igual | Revoca; 200 siempre, también para un `publicId` desconocido (queda REVOCADA y una creación posterior responde 409). |
| GET `/antecedentes` | Pública | Página estática; lee el token del fragmento (`#`), lo canjea y limpia la URL. |
| POST `/api/antecedentes/canje` y aporte | Sesión ClaveÚnica + CSRF | Canje del token y una sola entrega (texto y adjuntos) con RUN coincidente; mensajes genéricos. |

La entrega viaja como versión documental `ANT-1.0` por `/integracion/v3/formulario-completo/entregas`, solo para un consumidor que la pida en `X-Formulario-Versiones`.
