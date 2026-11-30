# Antecedentes complementarios · contrato 1.0

Estado: contrato acordado en el gate A00 de SIGER 0.9.1 (decisiones D58-D74 de SIGER). **La implementación del
Formulario es del gate A04 y la de SIGER de A01 y A02; este documento no la despliega ni la activa.** La función nace
apagada en ambos sistemas (`formulario.antecedentes.habilitado=false` y `siger.antecedentes.enabled=false`) y solo se
enciende con ClaveÚnica certificada (D65). No cambia ningún contrato, fixture, firma ni dominio de huella anterior
(1.0, 1.1, NNA, V3).

Tres piezas:

1. **Invitación** (SIGER → Formulario): SIGER publica en el Formulario una invitación a aportar antecedentes a un
   requirente cuyo RUN fue autenticado con ClaveÚnica, y puede revocarla.
2. **Aporte** (ciudadano → Formulario): el requirente abre el enlace del correo, ingresa **solo con ClaveÚnica** y, si
   su RUN coincide con el esperado, entrega una sola vez un texto y adjuntos opcionales.
3. **Entrega `ANT-1.0`** (Formulario → SIGER): el aporte viaja por la cola existente `formulario-completo` como una
   versión documental nueva, con el mismo PULL/ACK.

## 1. Términos y reglas comunes

- **Token**: 32 bytes de un generador criptográfico de SIGER, codificados en base64url sin relleno (43 caracteres
  `[A-Za-z0-9_-]`). Viaja solo en el fragmento del enlace del correo
  (`https://formulario.defensorianinez.gob.cl/antecedentes#<token>`), que el navegador no envía al servidor, y en el
  cuerpo del canje del Formulario. Ningún sistema lo guarda en claro: ambos guardan solo su huella.
- **`tokenSha256`**: SHA-256 de los 43 bytes ASCII del token, en hexadecimal minúsculo (64 caracteres).
- **`publicId`**: UUID versión 4 en minúsculas con guiones, asignado por SIGER; identifica la invitación en ambos
  sistemas y es la clave de idempotencia.
- **Instantes**: texto ISO-8601 en UTC tal como lo escribe `Instant.toString()` de Java (`2026-12-14T02:59:59Z`); un
  instante con otra representación del mismo valor (por ejemplo `.000Z` o `-03:00`) se rechaza.
- **RUN**: número `[1-9][0-9]{0,7}` y dígito verificador `[0-9K]` en mayúscula, válido por módulo 11. Nunca va en una
  URL ni en un registro de la aplicación.
- **Textos**: UTF-8, sin espacios al inicio ni al final, sin caracteres de control salvo el salto de línea `\n`; los
  largos se cuentan en puntos de código Unicode.
- **Lectura estricta**: todo cuerpo JSON de este contrato se lee con lista cerrada de campos, sin claves repetidas, sin
  campos nulos que no estén previstos y con los tipos indicados. Un campo de más o de menos es un error.
- **Errores**: `application/problem+json` sin eco de la entrada; nunca el token, el RUN, el texto solicitado ni el
  texto aportado.

## 2. Invitación (SIGER → Formulario)

### 2.1 Creación

`POST /integracion/v3/antecedentes/invitaciones`

Cabeceras:

| Cabecera | Valor |
|---|---|
| `Authorization` | `Bearer <credencial de integración existente>` (la misma del PULL/ACK; D74: no hay credencial nueva). |
| `Content-Type` | `application/json` |
| `X-Siger-Clave` | keyId `[A-Za-z0-9_-]{1,64}` de la clave de SIGER en el mapa `publico.comprobante.institutional-trusted-keys` del Formulario (la clave del ACK de SIGER). |
| `X-Siger-Firma` | Firma Ed25519, base64url sin relleno (86 caracteres), sobre los bytes UTF-8 de `SIGER-INVITACION-v1` seguidos de un salto de línea (`0x0A`) y de los **bytes exactos del cuerpo** tal como se transmiten. |

Cuerpo (hasta 8 KiB; campos en este orden, que es el que escribe SIGER; el Formulario exige la lista exacta):

| Campo | Tipo y regla |
|---|---|
| `version` | `"1.0"` |
| `publicId` | UUID v4 (sección 1). |
| `tokenSha256` | 64 hex minúsculos (sección 1). |
| `runEsperado` | Objeto `{"numero","dv"}` con exactamente esos dos campos (sección 1): RUN del requirente autenticado con ClaveÚnica en la Comunicación de origen. |
| `textoSolicitado` | Lo que el requirente debe aportar (D66), de 1 a 1.000 caracteres. Solo se muestra dentro del Formulario después de ingresar con ClaveÚnica y coincidir el RUN; nunca va al correo, a la auditoría ni a un registro. |
| `venceEn` | Instante de término de la vigencia (D61: fin del día 17 contado desde la creación, 23:59:59 de America/Santiago, calculado por SIGER). Debe ser posterior a la recepción y anterior a 18 días desde ella. |
| `folioSiger` | Folio de la Comunicación de origen del requirente, el mismo de su comprobante institucional (`[A-Z][A-Z0-9]{1,15}-[0-9]{1,19}`). Es el único dato del expediente que el Formulario muestra. |

Ejemplo (fixture `fixtures/antecedentes-invitacion-creacion-v1.0.json`, campo `cuerpo`):

```json
{"version":"1.0","publicId":"77777777-7777-4777-8777-777777777701","tokenSha256":"…","runEsperado":{"numero":"11111111","dv":"1"},"textoSolicitado":"…","venceEn":"2026-12-14T02:59:59Z","folioSiger":"COMA-123"}
```

### 2.2 Revocación

`POST /integracion/v3/antecedentes/invitaciones/{publicId}/revocacion`, con las mismas cabeceras y la misma firma
(etiqueta `SIGER-INVITACION-v1\n` más el cuerpo exacto). Cuerpo:

| Campo | Tipo y regla |
|---|---|
| `version` | `"1.0"` |
| `publicId` | Igual al de la ruta. |
| `causa` | `MANUAL` (el profesional la revocó) o `CIERRE_CASO` (se cerró el Caso que la emitió, D63). |
| `revocadaEn` | Instante de la revocación en SIGER. |

Una revocación nunca borra: deja la invitación en `REVOCADA`. **Un `publicId` desconocido no responde 404**: el
Formulario lo registra como `REVOCADA` (sin token, RUN ni texto) y responde 200; una creación posterior con ese
`publicId` responde 409 y no revive la invitación. Así una revocación que llega antes que su creación (por reintentos
del canal) la deja muerta. Revocar una invitación ya `USADA` no cambia nada: responde 200 con `"estado":"USADA"` y la
entrega sigue su curso; SIGER decide al recibirla (D63).

### 2.3 Orden de verificación en el Formulario

1. `Authorization` ausente o inválido: **401**.
2. Función apagada (`formulario.antecedentes.habilitado=false`) o integración cerrada: **503**.
3. `X-Siger-Clave` ausente, mal formada o fuera de `publico.comprobante.institutional-trusted-keys`; `X-Siger-Firma`
   ausente, mal formada o que no verifica sobre la etiqueta más los bytes del cuerpo: **403**. La firma se verifica
   **antes de interpretar el JSON**. Un cuerpo firmado sin la etiqueta (como un ACK, que firma el JSON del registro sin
   prefijo) no verifica: el Bearer solo, o un ACK reutilizado, no bastan para emitir una invitación.
4. Lectura estricta (sección 1) y reglas de cada campo: **400**. En la revocación, `publicId` distinto del de la ruta:
   **400**.

Precisión (gate A04, sin cambio de versión): el orden anterior rige con la integración abierta. Con toda la integración
cerrada (`publico.integracion.habilitada=false`), el filtro compartido de `/integracion/**` del Formulario responde
**503** antes de mirar el Bearer, como en el resto de la integración; SIGER lo trata igual que cualquier 5xx
(reintentable).

### 2.4 Respuestas

| Caso | Creación | Revocación |
|---|---|---|
| Nueva | 201 `{"publicId","estado":"VIGENTE","venceEn"}` | 200 `{"publicId","estado":"REVOCADA"}` |
| Repetición con los mismos valores en todos los campos | 200, misma respuesta | 200, misma respuesta |
| Mismo `publicId` con otros valores, `publicId` ya `REVOCADA`, o `tokenSha256` de otra invitación | 409 | (no aplica: siempre 200) |
| Invitación ya `USADA` | 409 si los valores difieren; 200 `{"estado":"USADA"}` si son iguales | 200 `{"publicId","estado":"USADA"}` |

SIGER trata 200 y 201 como confirmación; un 4xx como rechazo definitivo; un 5xx o un fallo de red como reintentable.

## 3. Aporte del ciudadano (Formulario)

Lo implementa A04 (`docs/DISENO_0_9_1.md` 7 de SIGER). Reglas que fija este contrato:

- `/antecedentes` lee el token del fragmento, lo canjea por POST y limpia el fragmento. El canje compara la huella y
  guarda en la sesión solo el `publicId`. Ante cualquier falla, un mensaje genérico que no revela si la invitación
  existe, venció, fue revocada o ya se usó (D60).
- El aporte exige una sesión **ClaveÚnica** (sin la vía de identificación declarada) cuyo RUN de `IdentidadVerificada`
  (`runNumero` y `runDv`, este en mayúscula) sea igual a `runEsperado`. Si no coincide, el mismo mensaje genérico.
- Vigente = `VIGENTE` y antes de `venceEn`. Una sola entrega por invitación: la invitación pasa a `USADA` en la misma
  transacción que crea la entrega; un segundo envío se rechaza.
- Texto opcional (1 a 4.000 caracteres) y adjuntos opcionales con los componentes, límites, inspector y ClamAV del
  documento 1.1; al menos uno de los dos.

## 4. Entrega `ANT-1.0` (Formulario → SIGER)

### 4.1 Vía

La misma cola y las mismas rutas de `/integracion/v3/formulario-completo/entregas` (decisión de A00):
`POST /reclamar`, `GET|HEAD /{id}/adjuntos/{adjuntoId}` con `X-Reserva` y rangos, `POST /{id}/confirmacion` y
`POST /{id}/fallo`. La versión documental es `ANT-1.0` (cabe en `citizen_submission.document_version VARCHAR(8)`). Un
consumidor la recibe solo si la pide en `X-Formulario-Versiones` (por ejemplo `1.0,1.1,ANT-1.0`); quien no la pide no
la recibe. **La versión productiva RC1 del Formulario responde 400 a una versión desconocida**, por lo que SIGER la pide
solo con `siger.antecedentes.enabled=true`, que se enciende después de actualizar el Formulario (D65, D73). La reserva
filtra por la versión persistida y comprueba que coincide con la del documento firmado, como en 1.1.

El elemento del lote es el mismo: `{"reserva","venceEn","intento","entrega"}`, con `entrega` = el sobre de 4.2.

### 4.2 Documento

Sobre `{comunicacion, sha256, huellaProcedencia, custodia}`, igual que 1.0/1.1. `comunicacion` tiene exactamente estos
campos, en este orden:

| Campo | Tipo y regla |
|---|---|
| `version` | `"ANT-1.0"` |
| `id` | UUID de la operación (único; es el `operacionPublicaId` del ACK). |
| `invitacion` | `publicId` de la invitación que se usó. |
| `recibidaEn` | Instante de recepción en el Formulario. |
| `avisoVersion` | Versión del aviso de privacidad aceptado (texto no vacío). |
| `identidad` | Objeto de 4.3. |
| `texto` | Texto aportado (1 a 4.000 caracteres) o `null`. |
| `adjuntos` | Lista de 0 a 12 descriptores `{id,nombre,tamanio,sha256,tipo,estado}` con las reglas del documento 1.1 (UUID, nombre de 1 a 180 caracteres sin controles, 1 B a 250 MiB cada uno y 250 MiB en total, SHA-256 hex de los bytes, tipo MIME, `estado` = `VALIDADO`). |

Al menos uno de `texto` o `adjuntos` no vacío. No hay `recorridoId`, `tipo`, `personas`, `datos` ni nombres: la entrega
no trae datos de personas distintos del RUN autenticado.

### 4.3 `identidad`

Exactamente estos campos, en este orden:

| Campo | Valor |
|---|---|
| `runNumero` | Número del RUN de la sesión ClaveÚnica (`IdentidadVerificada.runNumero`). |
| `runDv` | Dígito verificador en mayúscula. |
| `fuente` | `CLAVE_UNICA_USERINFO` |
| `nivel` | `IDENTIDAD_AUTENTICADA` |
| `verificadaEn` | Instante de `EvidenciaAutenticacion.verificadaEn` (no posterior a `recibidaEn`). |
| `evidencia` | UUID de `EvidenciaAutenticacion.id`: referencia de auditoría aleatoria que el Formulario crea después de leer userinfo, la misma que usan los atributos `CLAVE_UNICA_USERINFO` del documento 1.0/1.1. |

**`identidad.evidencia` no contiene ni deriva de identificadores de sesión, cookies, tokens de ClaveÚnica (de acceso,
de identidad o de refresco), el `state` ni el `code` del flujo OAuth, ni la huella `identidadHash`.** No se agregan
nombres, apellidos ni otros atributos.

### 4.4 Huellas y sello

- `sha256` = `CanonFormulario.huella("ANTECEDENTES_CONTENIDO", comunicacion)` y `huellaProcedencia` =
  `CanonFormulario.huella("ANTECEDENTES_PROCEDENCIA", comunicacion.identidad)`: SHA-256 hexadecimal con el prefijo
  `SIGER_FORMULARIO_COMPLETO_1\0<dominio>\0` sobre el JSON con claves ordenadas recursivamente. Los dos dominios son
  propios de esta variante; los de 1.0/1.1 (`CONTENIDO`, `PROCEDENCIA`) no cambian.
- `custodia` = `ComprobanteDigital` **sin cambios**: Ed25519 con la clave del Formulario, `payload` = JSON compacto de
  `{version:"1.0", id, recibidaEn, tipoRecepcion:"CUSTODIA_PUBLICA", huellaContenido, huellaProcedencia,
  emisor:"FORMULARIO_PUBLICO_DDN", avisoVersion}` en ese orden, con `id`, `recibidaEn` y `avisoVersion` iguales a los de
  `comunicacion` y las huellas iguales a las del sobre.

### 4.5 ACK y fallos

- El ACK es el comprobante institucional vigente **sin cambios**: versión `1.0`, `canalOrigen` `FORMULARIO_WEB_PUBLICO`,
  `operacionPublicaId` = `comunicacion.id`, `sha256` y `huellaProcedencia` iguales a los del sobre, firmado por SIGER con
  su clave ACK sin etiqueta (fixture `registro-antecedentes-v1.0.json`). El Formulario lo valida como en 1.0/1.1, con el
  canal `FORMULARIO_WEB_PUBLICO` para `ANT-1.0`.
- `/fallo` admite los mismos códigos (`TRANSITORIO`, `CONTRATO_INVALIDO`, `RECEPTOR_NO_DISPONIBLE`,
  `CONFIRMACION_AMBIGUA`). SIGER informa `CONTRATO_INVALIDO` ante una entrega que no cumple este contrato, incluida una
  cuyo RUN autenticado no coincide con el `runEsperado` de su invitación (defensa en profundidad: el Formulario ya lo
  valida al recibir).
- Lo que SIGER hace con la entrega (admisión automática al Caso, o Comunicación nueva a Distribución si la invitación ya
  no estaba vigente o el Caso se cerró: D62, D63) es interno de SIGER y no cambia este contrato.

## 5. Fixtures

En `fixtures/`, generados por `AntecedentesFixtures` de las pruebas de SIGER con claves efímeras (las privadas nunca se
escribieron). Datos exclusivamente sintéticos (RUN 11111111-1). Las claves son solo de prueba: no se instalan en un
ambiente operativo.

| Archivo | Contenido |
|---|---|
| `antecedentes-invitacion-creacion-v1.0.json` | Creación: `ruta`, `cabeceras` (`X-Siger-Clave`, `X-Siger-Firma`), `cuerpo` como texto exacto (los bytes firmados), `tokenPrueba` (el token sintético cuya huella lleva el cuerpo) y `resultadoEsperado` 201. |
| `antecedentes-invitacion-revocacion-v1.0.json` | Revocación de la misma invitación, `resultadoEsperado` 200. |
| `antecedentes-invitacion-sin-etiqueta-v1.0.json` | Vector negativo: el mismo cuerpo firmado **sin** la etiqueta; `resultadoEsperado` 403. |
| `antecedentes-entrega-texto-v1.0.json` | Entrega `ANT-1.0` solo con texto. |
| `antecedentes-entrega-adjunto-v1.0.json` | Entrega `ANT-1.0` con texto y un adjunto `text/plain` de 46 bytes: `Antecedente exclusivamente sintetico ANT-1.0.` seguido de un salto de línea (SHA-256 en el descriptor). |
| `registro-antecedentes-v1.0.json` | ACK sintético de la entrega con adjunto. |
| `public-antecedentes-test.json` | Clave pública de prueba del Formulario (`antecedentes-formulario-test`), para el sello. |
| `institution-public-antecedentes-test.json` | Clave pública de prueba de SIGER (`antecedentes-siger-test`), para las invitaciones y el ACK. |

El cuerpo de cada invitación se guarda como texto dentro del fixture para que la firma no dependa del fin de línea de la
copia de trabajo. SIGER conserva una copia byte a byte en `backend/src/test/resources/formulario/` con `PROCEDENCIA.txt`
(commit, ruta y SHA-256).
