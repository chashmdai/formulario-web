# Reinstalación limpia del Formulario — procedimiento único

15/11/2026, America/Santiago. **`/srv/formulario` es la instalación definitiva del Formulario.** Este documento es el procedimiento vigente para crearla desde la instalación anterior y para operarla después (instalación, actualización, respaldo y recuperación). Sustituye, para la instalación nueva, a `scripts/ubuntu/*` y a los Compose `infra/ubuntu/compose*.yml` (que siguen sirviendo solo a la instalación anterior mientras exista). **No ejecutado en producción.** La ejecución requiere autorización del operador y una ventana coordinada con SIGER.

> **Adenda (01/12/2026, SIGER 0.9.1, gate A08a): ejecutada en producción el 15-16/11/2026.** El texto de las
> secciones 1 a 9 y del anexo se conserva tal como se escribió antes de ejecutarlo ("No ejecutado en producción" era
> cierto entonces). Evidencia (HV-03, inventario de solo lectura del responsable, 01/12/2026): DDN-UBUNTU opera desde el
> 15-16/11/2026 en `/srv/formulario` (proyecto `formulario`, commit `6f886eb`), según `instalacion.json` y el respaldo
> de origen `formulario-transicion-20261116T000516Z.gpg`; la herramienta instalada coincide con la de `release-6f886eb`
> (SHA-256 `13ccac28…`); el inspector en servicio es el `inspector.py` de `c67e359` (SHA-256 `f997639a…`, el mismo de
> `6f886eb`), porque el paquete de entonces no traía su imagen; no había respaldo periódico de la instalación
> definitiva. Docker de DDN-UBUNTU: `Storage Driver: overlayfs`, `driver-type: io.containerd.snapshotter.v1` (dato del
> responsable). Servidor físico con un LV de 100 GiB (72 GiB libres). **Desde 0.9.1 el procedimiento vigente para
> actualizar es la [sección 10](#10-actualización-en-sitio-srvformulario) y para el respaldo periódico la
> [sección 11](#11-respaldo-automático)**; `ACTUALIZACION_UBUNTU_PRODUCCION.md` queda como histórico de la instalación
> anterior (lo que trae siger-v0.9.1 está en [§10.0](#10-actualización-en-sitio-srvformulario)).

## 1. Qué cambia

| Antes (`/srv/ddn-formulario-produccion`) | Ahora (`/srv/formulario`) |
|---|---|
| 3 Compose (`compose.yml` + `compose.production.yml` + `compose.origin-ca.yml` generado fuera del repositorio) | **1 Compose** versionado, `infra/formulario/compose.yml`, copiado a `RAIZ/infra/` |
| `preparar.py`, `productor.py`, `respaldo*.py`, `transicion.py`, `acceso-temporal.py`, … | **1 herramienta**, `scripts/formulario/formulario.py` (solo biblioteca estándar), copiada a `RAIZ/bin/` |
| `installation.json`, `compose.env`, `release/`, `software/`, `updates/` | `instalacion.json`, `formulario.env`, `bin/`, `infra/` (generados) |
| Red `salida` con subred automática: `FORM_TRUSTED_PROXIES` se ajustaba a mano | Subred **fija**: la puerta de enlace por la que entra cloudflared se calcula y se verifica |
| Unidad systemd que hace `compose up` | Unidad que ejecuta `formulario.py arrancar`, que **rechaza** iniciar un segundo nodo PISEE con la misma identidad |

Se conservan sin cambios las rutas **dentro** de los contenedores (`/run/keys`, `/run/pki`, `/run/secrets/…`, `/var/lib/formulario`, …), por lo que `config/application.properties`, la firma Ed25519, la confianza histórica, los certificados, ClaveÚnica, PISEE, las credenciales y la **contraseña temporal entregada a Gobierno Digital** (archivo, hash `pbkdf2-v5_8:`, aprobación, `limites.json` y vencimiento) funcionan sin tocarse.

### Layout

```
/srv/formulario/
  instalacion.json formulario.env bin/formulario.py infra/{compose.yml,Caddyfile,mysql.cnf,clamd.conf,validacion.yml}
  config/ secrets/ keys/ pki/{app,mysql,proxy,authority,…} cu/ mysql/{init,root.cnf,health.cnf}
  store/ acceso-temporal/ pisee/{runtime,state,config.json} clamav/ ipc/ registro/{origen-manifiesto.json,legado/}
  volumen Docker formulario_mysql-data
```

`registro/legado/` guarda, sin uso operativo, `installation.json`, `compose.env`, `compose.origin-ca.yml`, `authorization/`, `transition/`, `intercambio-publico/` y `delivery-private/` de la instalación anterior. `release/`, `software/` y `updates/` no se migran: permanecen en la instalación anterior, que no se borra.

## 2. Cómo se migra sin depender de lo histórico

1. **Inventario de lo real.** `formulario.py plan` lee `installation.json` y `compose.env` del origen y los montajes efectivos de sus contenedores (`docker inspect`). Cada montaje se clasifica como *preservar* (ruta nueva), *release* (lo aporta el paquete) o *efímero*. **Un montaje no clasificado bloquea.** Un archivo montado dentro de un directorio clasificado (p. ej. la CA de origen del overlay) se conserva en su ruta anidada: la instalación nueva ve exactamente lo que veían los contenedores. Además, `plan` reproduce el healthcheck del proxy nuevo (`plan.proxyTls`): la CA elegida —`pki/proxy/origin-ca.crt` si existe, si no `pki/proxy/ca.crt`— debe verificar `pki/proxy/server.crt` (cadena, vigencia y `FORM_HOSTNAME`) mediante un handshake TLS local; si no, **bloquea** antes de interrumpir nada. `compose.origin-ca.yml` del origen solo cambiaba ese healthcheck (sin montajes), por lo que el inventario de montajes no lo refleja.
2. **Respaldo = migración.** El respaldo del origen se escribe ya con el layout nuevo (TAR → gzip → GPG AES256 en streaming, sin copia en claro), con manifiesto SHA-256/modo/propietario por archivo, volcado MySQL, conteos por tabla, versión Flyway e identidad PISEE (SHA-256 del certificado institucional). Se verifica completo (descifrado, integridad GPG, manifiesto) antes de darlo por bueno.
3. **Restaurar** crea la raíz nueva desde el respaldo (propietarios y modos del manifiesto), escribe `infra/`, `bin/` y `formulario.env`, ajusta **solo** `ipPermitidas` de la configuración PISEE a la nueva IP del backend, crea una MySQL nueva, importa el volcado, exige conteos idénticos y aplica las migraciones nuevas (V13).
4. **Validación cerrada**: la instalación nueva arranca en un puerto alternativo **sin nodo PISEE**, con recepción, PISEE, ciclo de vida y minimización cerrados por variables de entorno y **los controles CAS del origen sin cambios** (incluido PULL abierto). La integración no se cierra por propiedad —con `pull_enabled=1` la aplicación no arrancaría—: `FORMULARIO_VALIDACION_CERRADA=true` activa en la aplicación un filtro previo a toda autenticación que responde 503 en `/integracion/**` y `/operacion/**` **incluso con credencial válida**, y el proxy de validación usa `infra/Caddyfile.validacion` (el Caddyfile productivo + bloqueo de esas rutas). Así no se reciben ni reclaman entregas, no se confirman ACK ni se modifican controles. `plan.arranqueValidacion` anticipa la regla de arranque con los controles reales. `verificar --validacion` comprueba hashes y propietarios del material preservado, custodia completa, conteos ≥ origen, Flyway sin fallos, salud de servicios, la puerta de enlace de `salida` y, por HTTP, que cada ruta de integración/operación responde 503 en el proxy (sin llegar a la app) y en la app directamente (`cierreValidacion`); en producción, que la app **no** conserva la marca de validación.
5. **Producción**: se inicia el nodo PISEE solo si **ningún otro contenedor activo** monta el mismo certificado institucional ni declara la misma identidad. Los controles CAS de la base son los del origen al cierre: la instalación nueva queda abierta o cerrada exactamente como estaba la anterior.

## 3. Espacio (límite de 40 GiB)

`plan` estima: material preservado + 3× tamaño de la base (volumen MySQL y volcado) + imagen nueva + 2 GiB de margen, y si el respaldo queda en el mismo disco (`--respaldo-local`) suma su tamaño. **Bloquea** si no cabe en `min(libre, --limite-gib 40)`. El respaldo debe ir preferentemente a un medio externo (`--respaldos`). La instalación anterior no se borra para liberar espacio.

## 4. Procedimiento (como root en DDN-UBUNTU, desde el paquete verificado)

Paquete: `scripts/linux/empaquetar-release.py` en el equipo de build, `sha256sum -c SHA256SUMS` en la VM. `F=$PKG/fuente/scripts/formulario/formulario.py`, `K=/srv/ddn-formulario-custodia/backup-encryption-key`, `E=<medio externo>`.

1. **Plan (solo lectura):**
   ```bash
   python3 "$F" plan --legado /srv/ddn-formulario-produccion --destino /srv/formulario --limite-gib 40
   ```
   Sin `bloqueos`. Revisar `montajes`, `noMigradoPermaneceEnOrigen`, `baseDatos` y `piseeIdentidad`.
2. **Respaldo previo verificado y externo** (**interrumpe el servicio durante toda la copia**: proxy, app y PISEE quedan detenidos desde el volcado hasta que el archivo cifrado está escrito y los servicios vuelven a estar sanos):
   ```bash
   python3 "$F" respaldar --legado /srv/ddn-formulario-produccion --salida "$E/formulario-pre-reinstalacion.gpg" --clave "$K" --mantenimiento
   ```
3. **Ensayo de restauración** (raíz y proyecto propios, puerto y subredes distintos; el origen sigue en servicio):
   ```bash
   python3 "$F" restaurar --archivo "$E/formulario-pre-reinstalacion.gpg" --clave "$K" --raiz /srv/formulario-ensayo \
     --proyecto formulario-ensayo --puerto 30445 --puerto-validacion 30446 \
     --subred-salida 10.203.77.0/28 --subred-pisee 10.203.78.0/29 --imagen-app <imagen nueva>
   python3 "$F" arrancar --raiz /srv/formulario-ensayo --validacion
   python3 "$F" verificar --raiz /srv/formulario-ensayo --validacion
   ```
   Con la contraseña temporal vigente debe abrirse `https://localhost:30446/acceso-temporal` (sin publicar nada). `arrancar` sin `--validacion` **debe rechazarse** mientras el nodo PISEE anterior esté activo. Después: `formulario.py detener`, `docker compose -p formulario-ensayo down` y `docker volume rm formulario-ensayo_mysql-data` (solo recursos de ese proyecto), `rm -rf /srv/formulario-ensayo`.
4. **Transición** (ventana; la interrupción dura el respaldo final, la restauración y dos arranques):
   ```bash
   python3 "$F" transicion --legado /srv/ddn-formulario-produccion --clave "$K" --respaldos "$E" \
     --raiz /srv/formulario --imagen-app <imagen nueva>
   ```
   Pasos que ejecuta: detiene proxy, app y PISEE del origen → respaldo final verificado → detiene el resto del origen (los contenedores se conservan) y **deshabilita** `ddn-formulario-produccion.service` → restaura en `/srv/formulario` → validación cerrada en el puerto alternativo → producción en el **mismo puerto público** (el `FORM_HTTPS_PORT` del origen; 24443 en DDN-UBUNTU) con nodo PISEE único → `verificar` → instala y habilita `formulario.service`. **Cloudflare/cloudflared no cambian**: siguen apuntando a `127.0.0.1:<mismo puerto>`. Ante cualquier fallo revierte solo: detiene lo nuevo, reanuda los contenedores del origen y rehabilita su unidad.
5. **Aceptación**: `verificar` sin problemas, contraseña temporal operativa por el dominio público, recorridos y comprobantes visibles, SIGER informado. Hasta reabrir recepción ciudadana en la nueva, la reversión es sin pérdida.

## 5. Reversión

```bash
python3 /srv/formulario/bin/formulario.py revertir --legado /srv/ddn-formulario-produccion --raiz /srv/formulario
```
Detiene los escritores de la instalación nueva y solo continúa si **demuestra** que ninguna tabla protegida (ciudadanía, custodia, integración, controles CAS) cambió desde la restauración: huellas `CHECKSUM TABLE` contra `registro/linea-base.json`, lo que detecta también modificaciones de filas existentes. Si MySQL nueva no está activa, falta la línea base o hay cambios, **se bloquea** (y reanuda los escritores). Con cambios, primero `respaldar --raiz /srv/formulario … --mantenimiento` y pasar `--clave K --respaldo-nuevo <archivo>`, cuyas huellas deben coincidir exactamente con el estado actual; esos cambios deben conciliarse antes de reabrir el origen (no se pierden: quedan en ese respaldo y en `/srv/formulario`, que no se borra). Durante la transición, un fallo posterior al arranque productivo aplica la misma regla: sin demostración no hay reversión automática. Cualquier fallo de systemd es bloqueante; `--sin-systemd` existe solo para el laboratorio.

## 6. Operación posterior (instalación nueva)

| Tarea | Comando |
|---|---|
| Arranque (systemd) | `formulario.py arrancar --raiz /srv/formulario` |
| Parada | `formulario.py detener --raiz /srv/formulario` (no borra nada) |
| Verificación | `formulario.py verificar --raiz /srv/formulario` (seis servicios obligatorios; `--validacion` para el modo cerrado sin PISEE) |
| Respaldo | `formulario.py respaldar --raiz /srv/formulario --salida <externo>/f.gpg --clave K --mantenimiento` |
| Verificar respaldo | `formulario.py verificar-respaldo --archivo <f.gpg> --clave K` |
| Recuperación | `formulario.py restaurar --archivo <f.gpg> --clave K --raiz <raíz NUEVA> --imagen-app <imagen>` + `arrancar` (con el origen dañado detenido) |
| Actualización | **sección 10** (desde un paquete `DDN_RELEASE_V2`: `formulario.py actualizar --raiz /srv/formulario --clave K --respaldos <externo>`; renueva app e inspector y revierte a las imágenes anteriores si falla) |
| Respaldo automático | **sección 11** (`formulario.py respaldar --raiz /srv/formulario --automatico --mantenimiento --clave K`, por un timer que solo se activa con autorización) |
| Antecedentes complementarios | **sección 12** (encender y apagar, solo con un cambio autorizado de `config/application.properties`) |
| Contraseña temporal y configuración | **sección 13** (`formulario.py cambio-autorizado abrir|cerrar`; lista cerrada, traza en `instalacion.json`) |

El respaldo de la instalación nueva usa el mismo formato y la misma restauración que la migración: la recuperación queda ensayada cada vez que se migra o se prueba un respaldo.

## 7. Invariantes y límites

- Un solo nodo PISEE activo por identidad (comprobado por certificado montado y por etiqueta, también en cada arranque por systemd).
- La instalación anterior nunca se borra: contenedores detenidos, unidad deshabilitada, árbol intacto (comprobado por hash en LAB).
- Sin pérdida de datos: el respaldo final se toma con escritores detenidos; la reversión se bloquea si hay datos nuevos sin respaldar.
- No cambia: hostname, puerto público, callback de ClaveÚnica, certificados, firma, confianza ACK, token de integración, contraseña temporal ni su vencimiento (15/12/2026).
- Cambia: subredes Docker (nuevas, verificadas sin superposición) y, en consecuencia, la IP permitida del backend en la configuración local del nodo PISEE. Si TI tuviera reglas de firewall atadas a las IP Docker antiguas, revisarlas.
- `--overlay` e `--ignorar-montaje` son solo para el laboratorio (stubs); nunca en producción.
- Lo validado en LAB no acredita producción: ver los requisitos pendientes de la sección 8.

## 8. Requisitos pendientes de producción (bloquean la transición)

Cada punto se comprueba en DDN-UBUNTU **antes** de `transicion` y se registra (hashes y contadores, sin secretos). Ninguno está acreditado todavía. Las partes de R3–R6 que solo pueden observarse después (nodo PISEE real sano, unidades `disabled`/`enabled`, dominio público) son **aceptación posterior**, no requisitos previos: ver la separación 1.a/1.b de la [guía operativa](GUIA_OPERATIVA_PRODUCCION.md#1-requisitos-r1r7).

| # | Requisito | Cómo se acredita | Bloquea si |
|---|---|---|---|
| R1 | **Respaldo externo verificado** | `respaldar --legado … --salida <medio externo> --mantenimiento`, luego `verificar-respaldo` sobre la copia **en el medio externo** y comparación de su SHA-256 con el `.sha256`. La clave `K` se custodia aparte, nunca junto a la copia. | No existe copia externa verificable, o la clave no está disponible fuera de la VM |
| R2 | **Espacio disponible** | `plan --limite-gib 40` sin bloqueo; `df -h /srv /var/lib/docker` y `docker system df` registrados. El respaldo va al medio externo (sin `--respaldo-local`). | `bytesRequeridos` > mín(libre, 40 GiB); no se libera espacio borrando respaldos, imágenes ni la instalación anterior |
| R3 | **Identidad PISEE** | `plan.piseeIdentidad` = SHA-256 del certificado institucional en uso; `ensayo` con `arrancar` productivo **rechazado** mientras el nodo anterior está activo; tras la transición, un único contenedor PISEE activo. Confirmar con TI que la IP permitida del backend en la configuración local del nodo puede cambiar (red nueva) y que no hay registros externos atados a la IP Docker antigua. | Otro nodo con la misma identidad activo, o una dependencia externa de la IP antigua |
| R4 | **Subredes** | Elegir con TI `--subred-salida` (por defecto 10.203.76.0/28) y `--subred-pisee` (por defecto 10.203.75.0/29) sin colisión con redes Docker, rutas del anfitrión, VPN ni GATE4A/orquestador; la herramienta rechaza superposiciones con redes Docker existentes. `verificar` confirma que `FORM_TRUSTED_PROXIES` es la puerta de enlace real de `salida` (por la que entra cloudflared). | Colisión, o la IP real de la ciudadanía no llega al backend (comprobar con una solicitud real por el dominio) |
| R5 | **systemd** | Antes: `systemctl cat ddn-formulario-produccion.service` y estado registrados. `transicion` lo deshabilita (no lo borra) e instala `/etc/systemd/system/formulario.service`. Acreditar: `systemctl is-enabled` (anterior `disabled`, nueva `enabled`) y, en una ventana autorizada, que un reinicio del anfitrión levanta **solo** la nueva. | Ambas unidades habilitadas, o el arranque por systemd falla |
| R6 | **Componentes reales** | `plan.proxyTls.verificado = true` (CA del healthcheck del proxy compatible con `server.crt`). Ensayo (paso 3 del procedimiento) con las imágenes y el runtime institucionales: nodo PISEE real (salud local, sin consultas personales), ClamAV con firmas vigentes (prueba EICAR), inspector con aislamiento `LANDLOCK3_SECCOMP`, ClaveÚnica (botón y redirección a `accounts.claveunica.gob.cl` sin ingresar credenciales), contraseña temporal por el puerto alternativo, `compose.origin-ca.yml` real reflejado en `plan.montajes`. Tras la transición: acceso por el dominio público vía cloudflared **sin cambiar su configuración**. | Cualquier componente no saludable o un montaje no clasificado |
| R7 | **Ventana y SIGER** | Autorización del operador, aviso a SIGER (PULL efectivo cerrado sin clave ACK) y responsable de la reversión. | Sin autorización |

## 9. Pasos mínimos de instalación de `/srv/formulario`

1. Equipo de build: `python3 scripts/linux/empaquetar-release.py --commit <SHA con CI verde> --destino <externo>/release-<sha12>`; copiar el paquete a DDN-UBUNTU y `sha256sum -c SHA256SUMS`; `gunzip -c imagen-app.tar.gz | docker load`.
2. `F=<paquete>/fuente/scripts/formulario/formulario.py`; `python3 "$F" plan --legado /srv/ddn-formulario-produccion --destino /srv/formulario` → sin bloqueos (R2, R3, R6 parcial).
3. `python3 "$F" respaldar --legado /srv/ddn-formulario-produccion --salida <externo>/pre.gpg --clave "$K" --mantenimiento` y verificación de la copia externa (R1).
4. Ensayo en `/srv/formulario-ensayo` (sección 4, paso 3) con componentes reales (R3, R4, R6); eliminarlo después solo con recursos de su proyecto.
5. Ventana autorizada (R7): `python3 "$F" transicion --legado /srv/ddn-formulario-produccion --clave "$K" --respaldos <externo> --raiz /srv/formulario --imagen-app <ID de la imagen cargada>` (subredes acordadas en R4).
6. Aceptación: `python3 /srv/formulario/bin/formulario.py verificar --raiz /srv/formulario`, unidades (R5), dominio público y contraseña temporal. Ante cualquier duda: `revertir`.

## 10. Actualización en sitio (`/srv/formulario`)

Vigente desde SIGER 0.9.1 (gate A08a). Se ejecuta como root en DDN-UBUNTU, **después** del paso U de SIGER (D73), en
una ventana autorizada y con todo lo nuevo apagado. No cambia identidad, firmas, confianza ACK, certificados,
credenciales, contraseña temporal, PISEE, puerto ni hostname: solo las imágenes de **app** e **inspector**, `infra/`,
`bin/` y el esquema (Flyway solo avanza). Qué trae esta versión: 10.0 (y 10.0a, la anterior; la sección 0 de
[ACTUALIZACION_UBUNTU_PRODUCCION.md](ACTUALIZACION_UBUNTU_PRODUCCION.md) describe la instalación anterior y está
desactualizada para `/srv/formulario`).

**10.0c Qué trae el paquete del 25/12/2026 desde siger-v1.0.7-r2.** La presentación en teléfonos (hasta 760 px de ancho, y
acostado): portada, cabecera y acción principal fijas, avance, diálogos y comprobante. Y dos correcciones de navegación: al
volver de ClaveÚnica con red lenta ya no reaparece el aviso de privacidad aceptado, y abrir el inicio en el instante de la
recepción no devuelve al comprobante. No cambian la presentación de escritorio, los textos, los datos enviados, la API, los
contratos, el Compose, la configuración ni el esquema (Flyway **V14**); el inspector se reconstruye del mismo código. En 10.7, agregar un recorrido NNA desde un celular, sin enviar: «Salir rápido» debe verse
también con el teclado abierto. La reversión (10.8) vuelve a la imagen anterior sin datos que convertir.

**10.0b Qué trae siger-v1.0.7-r2 desde siger-v1.0.7.** Solo cambia el código de **app** (la imagen del inspector se reconstruye del mismo código). El Compose, `infra/`, la
configuración privada, los contratos y el esquema (Flyway **V14**) no cambian, y la huella del código del inspector es
la misma desde BF1 (`bf0096d3…`). El paquete contiene también todo lo de `siger-v1.0.7` (revisión del backend del
24/12/2026, tampoco con migraciones), de modo que se aplica igual desde `siger-v0.9.2-r3`. Antes de la ventana, confirmar
en `instalacion.json` qué commit está en servicio.

| Área | Cambio | Efecto operativo |
|---|---|---|
| Interfaz ciudadana | Rediseño completo, «Plataforma Digital de Comunicaciones». Mismas direcciones, API y datos enviados. | La aceptación (10.7) se compara con la interfaz nueva. Los guiones `scripts/qa/*.mjs` de octubre y noviembre no se aplican. |
| Contacto adulto (**regla nueva**) | El servidor responde 400 a una comunicación adulta sin correo electrónico ni celular válido. NNA no cambia. | Cualquier prueba o cliente sintético adulto debe incluir un contacto. Los reintentos de lo ya recibido devuelven su mismo comprobante. |
| Archivos de la interfaz | `/assets/**` pasa a `private, immutable` y Brotli. HTML y API siguen `no-store`. | El proxy no cambia. No agregar en el borde reglas que guarden HTML o `/api`. |
| «Salir rápido» | Cierra la sesión y abre `https://www.google.com/`. | Si la red institucional filtra ese sitio, la persona verá el aviso de su navegador; los datos ya no están en la página. |
| Pantalla de acceso temporal | Textos e identidad visual. | Contraseña, límites y vencimiento sin cambios. |

Antes de aplicarlo:

- Ventana de bajo uso: quien esté escribiendo pierde lo no enviado, porque la aplicación recreada no reconoce su sesión (403).
- Decisiones institucionales abiertas: canal para personas adultas sin correo ni celular; textos nuevos; teléfonos 133 y
  147; sitio neutro de «Salir rápido» y cierre de ClaveÚnica al usarlo.
- Pruebas pendientes en el ambiente institucional: teléfonos reales, lectores de pantalla e ingreso con ClaveÚnica real.
- En 10.7, agregar: un recorrido adulto hasta la revisión sin contacto (debe pedirlo) y «Salir rápido» seguido de «Atrás».

La reversión (10.8) vuelve a la imagen anterior sobre la misma V14. No hay datos que convertir en ningún sentido.

**10.0r3 Qué trae siger-v0.9.2-r3 desde siger-v0.9.2.** La base de la actualización es el Formulario de BF1
(`eeb1058`, Flyway V14). El paquete `DDN_RELEASE_V2` de la etiqueta `siger-v0.9.2-r3` incluye el pulido de r2
(10.0r2) y una corrección del recorrido NNA: después de revisar un RUN, «Continuar sin RUN» vuelve a mostrar los
datos que la persona puede declarar (primer nombre y primer apellido obligatorios). El servidor, los contratos y la
persistencia no cambian. Flyway queda en V14 y la huella del código del inspector es la misma que en BF1.

Este paquete se aplica en el paso **F2-0.9.2**, una vez cerrados B13b y el ciclo de B14, en una ventana autorizada.
Usa el procedimiento de esta sección con el paquete de la nueva etiqueta y comprueba el commit y las huellas
según 10.1. La actualización exige que no haya un cambio autorizado abierto (sección 13) y se hace en un día
distinto al retiro del acceso temporal. En 10.7 comprueba la presentación con una sesión nueva de navegador.

**10.0r2 Qué trae siger-v0.9.2-r2 desde siger-v0.9.2.** La base de la actualización es el Formulario de BF1
(`eeb1058`, Flyway V14). El paquete `DDN_RELEASE_V2` de la etiqueta `siger-v0.9.2-r2` incluye el pulido de
la interfaz pública. Con identidad de ClaveÚnica, la revisión se anuncia mientras está en curso y los errores
se muestran si ocurren. Los datos verificados conservan su procedencia y se muestran como texto no editable.
Flyway queda en V14 y la huella del código del inspector es la misma que en BF1. No se despliega; F2-0.9.2 aplica r3.

**10.0 Qué trae siger-v0.9.2 desde 4f94f4a.** Producción corre `4f94f4a` (`siger-v0.9.1`) en `/srv/formulario`,
Flyway V14, desde F-0.9.1 (01/12/2026). El paquete de la etiqueta `siger-v0.9.2` (SIGER 0.9.2, gate BF1) lleva lo
siguiente; la aplicación (backend y front), Flyway, los contratos y el Compose no cambian, y lo nuevo sigue **apagado**:

| Área | Cambio | Efecto operativo |
|---|---|---|
| Esquema | Ninguna migración: Flyway sigue en **V14** (`flywayMaxima` 14). | `actualizar` ejecuta `migrar`, que no aplica nada. La reversión vuelve a `4f94f4a` sobre la misma V14. |
| Aplicación | Sin cambios de código desde `4f94f4a`; la imagen de **app** se reconstruye desde el commit de la etiqueta. | Ninguno visible. Antecedentes y aviso de cierre siguen apagados. |
| Inspector documental (HF-01; **imagen nueva**) | El tipo de la parte principal de DOCX, XLSX y PPTX es el **tipo efectivo OPC**: su `Override` y, si no hay, el `Default` de la extensión `xml`, comparados sin distinguir mayúsculas y exactamente con el tipo esperado. Un `Override` duplicado de la parte o un `Default` duplicado de la extensión se rechazan; `macroEnabled` sigue rechazado. | Un archivo de oficina que declaraba ese tipo solo por `Default` (antes `CONTENIDO_NO_ADMITIDO`) ahora se admite. `actualizar` renueva el inspector antes que la app y 10.6 comprueba su SHA-256. |
| Herramienta (HF-02) | `formulario.py cambio-autorizado abrir|cerrar` (sección 13): lista cerrada de tres archivos, traza solo agregada en `instalacion.json` (`cambiosAutorizados`); `verificar` acepta para ellos solo la huella del último cambio cerrado y falla con un cambio abierto; `actualizar` y `restaurar` no empiezan con un cambio abierto; los respaldos llevan la traza. `registro/origen-manifiesto.json` no se reescribe. | Sin efecto hasta el primer cambio: hoy `instalacion.json` no tiene `cambiosAutorizados` y `verificar` compara con el manifiesto de origen, como antes (sus dos huellas de la contraseña temporal se conciliaron a mano el 01/12). Desde esta versión, la contraseña temporal y la configuración se cambian solo con la sección 13. |
| Procedimientos | 10.4 nombra las cinco redes del ensayo y comprueba que no quede ninguna (HF-03); 10.7 se comprueba en una sesión nueva del navegador (HF-04); secciones 12 (antecedentes) y 13 (cambios autorizados). | Solo documentación operativa. |

**10.0a Qué trajo siger-v0.9.1 desde 6f886eb** (aplicado en producción con F-0.9.1, 01/12/2026). Producción corría
`6f886eb` en `/srv/formulario` desde el 15-16/11/2026 (Flyway V13). El paquete de la etiqueta `siger-v0.9.1` llevó lo
siguiente; todo lo nuevo quedó **apagado**:

| Área | Cambio | Efecto operativo |
|---|---|---|
| Esquema | Solo **V14** `invitaciones_antecedentes` (H2/MySQL): tabla `invitacion_antecedentes` (solo la huella del token; RUN esperado y texto solicitado anulados al quedar usada, revocada o vencida). Aditiva, sin CHECK. | `actualizar` aplica V14 (`flywayMaxima` 14 del manifiesto); V13 ya está aplicada. Sin filas hasta encender la función. La versión anterior funciona sobre V14 (reversión). |
| Antecedentes complementarios (SIGER 0.9.1, A04; D58-D67) | Rutas firmadas por SIGER `/integracion/v3/antecedentes/invitaciones` (Bearer existente más `X-Siger-Clave`/`X-Siger-Firma`, `SIGER-INVITACION-v1`), página `/antecedentes`, aporte solo con ClaveÚnica y RUN igual al esperado, una entrega `ANT-1.0` por la cola `formulario-completo` ([contrato](../contratos/antecedentes-complementarios-v1.0.md)). | **Apagado**: `formulario.antecedentes.habilitado=false` por defecto, sin cambiar la configuración privada. Contratos 1.0/1.1, ACK, identidad y credenciales sin cambios (D74). Encender es el paso H-0.9.1 de SIGER (`docs/DESPLIEGUE_VM.md`, sección 7): solo con ClaveÚnica certificada (`callback-approved`), **sin acceso temporal** (su pantalla pierde el `#token` del enlace) y con el reloj sincronizado; primero el Formulario y después SIGER. Apagar: primero el Formulario, cuando no queden entregas `ANT-1.0` pendientes. |
| Inspector documental (A05b y A06b; **imagen nueva**) | Producción ejecuta el `inspector.py` de `c67e359` (`f997639a…`). El nuevo (`inspectorSha256` del manifiesto) admite documentos legítimos que antes rechazaba (HV-02): vínculos `http`/`https` con servidor y `mailto`, fórmulas sin funciones de red, DDE ni referencias externas, `printerSettings` con su ruta y relación exactas, PDF con `OpenAction` a un destino o `/GoTo`, PDF cifrado solo con contraseña de propietario y TXT en cp1252. Sigue rechazando el contenido activo: macros (también `Basic/` de ODT), objetos incrustados, DDE (también los enlaces `dde-*` de ODT), funciones de red, SVG, PDF con `/AA`, `/EmbeddedFiles` o contraseña de usuario. | `actualizar` renueva el inspector antes que la app (10.5) y 10.6 comprueba su SHA-256. ClamAV antes del inspector, límites, aislamiento, custodia e integridad sin cambios. Un archivo que antes terminaba en `CONTENIDO_NO_ADMITIDO` puede admitirse. |
| Pie de `/antecedentes` (HV-01) | Columna flexible de altura mínima de pantalla: el pie queda al fondo con poco contenido. | Solo esa página; las demás no cambian. |
| Herramienta y respaldo (A08a) | `formulario.py actualizar` con paquete `DDN_RELEASE_V2`: preserva las imágenes de **app** e **inspector** en uso y revierte a ellas por ID (10.5 y 10.8). `respaldar --automatico` y las unidades `formulario-respaldo.service`/`.timer` (sección 11). | `actualizar` copia las unidades a `/srv/formulario/infra/` **sin instalarlas ni habilitarlas**; activar el timer exige autorización expresa del responsable (sección 11). |

Variables: `PKG=<paquete>` (`release-<sha12>` copiado desde el equipo de build), `F=$PKG/fuente/scripts/formulario/formulario.py`,
`K=/srv/ddn-formulario-custodia/backup-encryption-key`, `E=<medio externo>`.

**10.1 Paquete.** Generado con `scripts/linux/empaquetar-release.py --commit <SHA con CI 3/3> --destino <externo>/release-<sha12>`
(equipo de build, nunca la VM). Trae `imagen-app.tar.gz`, `imagen-inspector.tar.gz`, `fuente/`, `manifiesto.json`
(`DDN_RELEASE_V2`) y `SHA256SUMS`. En DDN-UBUNTU:
```bash
cd "$PKG" && sha256sum -c SHA256SUMS && python3 -c 'import json;m=json.load(open("manifiesto.json"));print(m["schema"],m["commit"],m["inspectorSha256"])'
```
Debe decir `DDN_RELEASE_V2`, el commit esperado y todas las líneas `OK`. Un paquete sin imagen del inspector
(`DDN_RELEASE_V1`) se rechaza en `actualizar`.

**10.2 Carga de las dos imágenes.**
```bash
gunzip -c "$PKG/imagen-app.tar.gz" | docker load
gunzip -c "$PKG/imagen-inspector.tar.gz" | docker load
docker image inspect --format '{{.Id}}' "$(python3 -c 'import json;print(json.load(open("'"$PKG"'/manifiesto.json"))["imagen"])')"
```
El ID de cada imagen debe ser `imagenId` (o `imagenConfig`) del manifiesto; lo mismo `imagenInspector`. El ID local
depende del almacén de Docker (containerd en DDN-UBUNTU); el digest de configuración, no: `actualizar` acepta la imagen
si coincide cualquiera de los dos y, si no, se detiene sin cambiar nada.

**10.3 Espacio (LV de 100 GiB).** Antes de la ventana, con `df -h /srv /var/lib/docker`, `du -sh /srv/formulario/store`
y `docker system df`. Se necesita a la vez, en el mismo sistema de archivos: el respaldo previo (≈ el último respaldo
verificado, si va al disco local), las dos exportaciones de las imágenes en uso (≈ 0,5 GiB en total), las dos imágenes
nuevas cargadas (≈ 1,3 GiB en el almacén), el ensayo de 10.4 (≈ `store` + 3 veces la base + 2 GiB, solo mientras
existe) y al menos 10 GiB libres al terminar. Si no cabe, no se libera espacio borrando respaldos ni la instalación:
se detiene y se consulta.

**10.4 Ensayo aislado del último respaldo** (raíz, proyecto, puertos y subredes propios; producción sigue en servicio):
```bash
python3 /srv/formulario/bin/formulario.py respaldar --raiz /srv/formulario --salida "$E/formulario-pre-$(date -u +%Y%m%dT%H%M%SZ).gpg" --clave "$K" --mantenimiento
python3 "$F" restaurar --archivo "$E/formulario-pre-<sello>.gpg" --clave "$K" --raiz /srv/formulario-ensayo \
  --proyecto formulario-ensayo --puerto 30445 --puerto-validacion 30446 \
  --subred-salida 10.203.77.0/28 --subred-pisee 10.203.78.0/29 \
  --imagen-app <imagenId del manifiesto> --imagen-inspector <imagenInspectorId del manifiesto>
python3 "$F" arrancar --raiz /srv/formulario-ensayo --validacion
python3 "$F" verificar --raiz /srv/formulario-ensayo --validacion
```
`restaurar` importa la base y aplica las migraciones nuevas con la imagen candidata (por ejemplo V13 -> V14); `verificar
--validacion` debe terminar con `"ok": true` (sin nodo PISEE, recepción e integración cerradas). Se puede usar también
el último respaldo automático verificado (sección 11). Después se borran **solo** los recursos del ensayo: sus
contenedores, su volumen y sus **cinco redes** (`datos`, `inspeccion`, `salida`, `pisee_privada` y `pisee_salida` de
`infra/compose.yml`, con el prefijo `formulario-ensayo_`):
```bash
python3 "$F" detener --raiz /srv/formulario-ensayo
docker compose -p formulario-ensayo down
docker volume rm formulario-ensayo_mysql-data
docker network rm formulario-ensayo_datos formulario-ensayo_inspeccion formulario-ensayo_salida \
  formulario-ensayo_pisee_privada formulario-ensayo_pisee_salida
rm -rf /srv/formulario-ensayo /srv/.formulario-ensayo.bloqueo
```
`docker network rm` informa `No such network` por cada red que `down` ya borró: es esperado. Al terminar, las cuatro
consultas siguientes deben quedar **vacías**:
```bash
docker ps -aq --filter label=com.docker.compose.project=formulario-ensayo
docker volume ls -q --filter label=com.docker.compose.project=formulario-ensayo
docker network ls -q --filter label=com.docker.compose.project=formulario-ensayo
docker network ls --format '{{.Name}}' --filter name=formulario-ensayo_
```
Nunca `down -v`, `docker network prune` ni un nombre de proyecto distinto de `formulario-ensayo`.

**10.5 Actualizar** (ventana; interrumpe el servicio durante el respaldo previo y la recreación):
```bash
python3 "$F" actualizar --raiz /srv/formulario --clave "$K" --respaldos "$E"
```
Toma las imágenes del manifiesto (`--imagen-app` e `--imagen-inspector` existen solo para forzar) y, en este orden:
(1) comprueba que estén cargadas y sean las del paquete; (2) respaldo verificado `formulario-preactualizacion-<UTC>.gpg`
en `$E`; (3) preserva las imágenes de app e inspector **en uso** (deben coincidir con `formulario.env`): etiqueta
`formulario-previo/<servicio>:<utc>`, exportación `formulario-preactualizacion-<UTC>-<servicio>.tar.gz` con su
`.sha256` en `$E` y registro de sus ID en `instalacion.json` (`imagenesPreservadas`); (4) copia `infra/` (incluidas las
unidades de la sección 11, sin instalarlas) y `bin/`, y cambia en `formulario.env` **solo** `FORM_IMAGE` e
`INSPECTOR_IMAGE`; (5) inspector nuevo (`up --wait`), migración, app y proxy recreados, `verificar`; (6) registra en
`instalacion.json` (`actualizaciones`) las imágenes anteriores y nuevas, el respaldo y el commit. `respaldar`,
`actualizar` y `restaurar` toman el bloqueo `/srv/.formulario.bloqueo`: si el respaldo automático está en curso,
`actualizar` se cancela sin cambios (repetir al terminar).

**10.6 Verificación.**
```bash
python3 /srv/formulario/bin/formulario.py verificar --raiz /srv/formulario
docker exec "$(docker ps -q --filter label=com.docker.compose.project=formulario --filter label=com.docker.compose.service=inspector)" sha256sum /opt/inspector.py
```
`"ok": true` con los seis servicios sanos; el `inspector.py` en servicio igual a `inspectorSha256` del manifiesto;
Flyway en la versión del paquete (`flywayMaxima`).

**10.7 Aceptación.** Dominio público y contraseña temporal operativos, un recorrido sin enviar, SIGER informado y su
PULL sin errores; las funciones nuevas siguen apagadas (ver 10.0). El dominio público y la contraseña temporal se
comprueban en una **sesión nueva del navegador** (ventana privada nueva, o cerrando antes todas las ventanas del sitio):
una sesión abierta antes de la actualización conserva una sesión y un token CSRF que la aplicación recreada ya no
reconoce, y responde **403**. Ese 403 en una sesión vieja es esperado y no es una falla de la actualización.

**10.8 Reversión.** Automática: ante cualquier falla después de preservar (también una excepción inesperada),
`actualizar` restaura `formulario.env`, `infra/` y `bin/` y recrea inspector, app y proxy con las imágenes anteriores
**por ID**; si una ya no está en el almacén, la carga desde su exportación (comprobando su SHA-256 y su identidad).
Termina con código distinto de 0 y, si la reversión misma falla, lo dice ("REVERSIÓN FALLIDA": intervención manual).
La base queda en la versión nueva: las migraciones son aditivas y la versión anterior funciona sobre ella (acreditado en
LAB con `6f886eb` sobre V14). Si un problema aparece **después** de la aceptación: poner en `formulario.env` los ID de
`imagenesPreservadas` de `instalacion.json` (cargar antes sus exportaciones si faltan, `gunzip -c … | docker load`) y
`docker compose --project-name formulario --env-file /srv/formulario/formulario.env -f /srv/formulario/infra/compose.yml up -d --no-deps --force-recreate inspector app proxy`;
`infra/` y `bin/` anteriores están en el paquete anterior. Restaurar datos solo con `restaurar` en una raíz **nueva**
(sección 6).

## 11. Respaldo automático

Política (SIGER 0.9.1, A08a): **diario a las 04:10 (America/Santiago)**, con
`formulario.py respaldar --raiz /srv/formulario --automatico --mantenimiento --clave /srv/ddn-formulario-custodia/backup-encryption-key`:

- Escribe en `/srv/formulario-respaldos-automaticos/` (modo 0700; separado de los respaldos manuales e históricos)
  `formulario-auto-<UTC>.gpg` y su `.sha256`, con el formato y la verificación de `verificar-respaldo`.
- **Antes de detener nada** comprueba el espacio: libre ≥ 2 × el último respaldo automático verificado (o, si no hay,
  una estimación de la base, `store/` y `config/`) + 2 GiB, y al menos 10 GiB libres después del respaldo. Si no se
  cumple, cancela con el motivo y código distinto de 0, sin interrumpir el servicio.
- Interrumpe brevemente proxy, app y PISEE (`--mantenimiento`) y los reanuda; si no quedan sanos, termina con código
  distinto de 0 aunque el respaldo quede escrito y verificado (systemd lo muestra como falla).
- Genera el respaldo con un nombre temporal, lo verifica y solo entonces lo renombra y conserva los **tres** automáticos
  verificados más recientes. Si falla la generación o la verificación, borra solo el temporal y conserva los anteriores.
  Solo borra archivos con su propio patrón en ese directorio.
- Toma el bloqueo `/srv/.formulario.bloqueo`: si hay un `actualizar`, `restaurar` u otro respaldo sobre la misma raíz,
  se cancela con su motivo.
- `formulario.py verificar` informa el último respaldo automático (fecha, tamaño y SHA-256) como dato, sin contarlo
  como falla.
- No reemplaza la **copia externa**, que sigue siendo manual del responsable (respaldos y clave en el mismo servidor no
  protegen ante su pérdida): copiar periódicamente el último `formulario-auto-*.gpg` con su `.sha256` al medio externo y
  comprobarlo con `verificar-respaldo` allí.

Unidades versionadas `infra/formulario/formulario-respaldo.service` (oneshot) y `formulario-respaldo.timer`
(`OnCalendar=*-*-* 04:10:00 America/Santiago`, `Persistent=false`). `actualizar` las copia a `/srv/formulario/infra/`;
**nunca se instalan ni se habilitan solas**. El timer de respaldo de la instalación anterior no se reutiliza.

Instalación, sin habilitar:
```bash
install -m 0644 /srv/formulario/infra/formulario-respaldo.service /srv/formulario/infra/formulario-respaldo.timer /etc/systemd/system/
systemctl daemon-reload
systemd-analyze verify /etc/systemd/system/formulario-respaldo.service /etc/systemd/system/formulario-respaldo.timer
systemctl is-enabled formulario-respaldo.timer   # disabled
```
Prueba manual (opcional; interrumpe el servicio unos instantes): `systemctl start formulario-respaldo.service` y
`journalctl -u formulario-respaldo.service -n 50`.

Activación, **solo con autorización expresa del responsable**:
```bash
systemctl enable --now formulario-respaldo.timer
systemctl list-timers formulario-respaldo.timer
```
Desactivación: `systemctl disable --now formulario-respaldo.timer` (los respaldos existentes se conservan).

## 12. Encender y apagar los antecedentes complementarios

Rige desde `siger-v0.9.2` (la herramienta instalada debe tener `cambio-autorizado`; con `siger-v0.9.1`, primero la
actualización de la sección 10). Es el paso del Formulario de H-0.9.1 de SIGER (`docs/DESPLIEGUE_VM.md` de SIGER,
sección 7.3), que lo ejecuta el responsable con autorización expresa.

Precondiciones de H-0.9.1, todas: F-0.9.1 y C-0.9.1 conformes; **ClaveÚnica certificada** por Gobierno Digital
(`callback-approved` en la configuración); **sin acceso temporal** (sección 13: mientras rige, esa pantalla pierde el
`#token` del enlace); SIGER con el consumidor del Formulario en modo AUTOMATICO; relojes sincronizados en las dos VM
(`timedatectl`: `System clock synchronized: yes`). Orden: **primero el Formulario y después SIGER**, tanto al
encender como al apagar (al apagar, SIGER solo después de reclamar lo que quede en la cola; sección «Apagado de las
solicitudes de antecedentes» de `docs/DESPLIEGUE_VM.md` de SIGER).

Encender (como root en DDN-UBUNTU; `T=/srv/formulario/bin/formulario.py`):
```bash
python3 "$T" cambio-autorizado abrir --raiz /srv/formulario --archivo config/application.properties --motivo "Encender antecedentes (H-0.9.1)"
sed -i '/^formulario.antecedentes.habilitado=/d' /srv/formulario/config/application.properties
printf 'formulario.antecedentes.habilitado=true\n' >> /srv/formulario/config/application.properties
python3 "$T" cambio-autorizado cerrar --raiz /srv/formulario
docker compose --project-name formulario --env-file /srv/formulario/formulario.env -f /srv/formulario/infra/compose.yml up -d --no-deps --force-recreate --wait --wait-timeout 300 app
python3 "$T" verificar --raiz /srv/formulario
```
`sed -i` y `>>` conservan el propietario y el modo del archivo; `cerrar` lo exige (si no coinciden con el manifiesto,
el cambio sigue abierto y se corrige con `chown`/`chmod` a los valores del manifiesto antes de repetir `cerrar`). La
orden de recreación es la de 10.8, solo para `app` y esperando su salud. Resultado esperado: `"ok": true` con los
seis servicios sanos.

**Si `app` no queda sana** (la aplicación se niega a arrancar si falta ClaveÚnica aprobada, la recepción o el almacén
multimedia: `docker logs` de `app` dice «Antecedentes complementarios exigen ClaveÚnica aprobada, recepción del
formulario y almacén multimedia»), se revierte con **el mismo ciclo** y el valor `false`:
```bash
python3 "$T" cambio-autorizado abrir --raiz /srv/formulario --archivo config/application.properties --motivo "Revertir encendido de antecedentes"
sed -i '/^formulario.antecedentes.habilitado=/d' /srv/formulario/config/application.properties
printf 'formulario.antecedentes.habilitado=false\n' >> /srv/formulario/config/application.properties
python3 "$T" cambio-autorizado cerrar --raiz /srv/formulario
docker compose --project-name formulario --env-file /srv/formulario/formulario.env -f /srv/formulario/infra/compose.yml up -d --no-deps --force-recreate --wait --wait-timeout 300 app
python3 "$T" verificar --raiz /srv/formulario
```
**Apagar** es ese mismo ciclo con `false` (motivo «Apagar antecedentes»): el Formulario deja de admitir aportes
nuevos; después SIGER reclama lo que quede en la cola y recién entonces se apaga en SIGER. Acreditado en LAB (SIGER 0.9.2, BF1): con ClaveÚnica sin aprobar, `app` se niega a arrancar y el
ciclo con `false` la deja sana con `verificar` conforme.

## 13. Cambios autorizados (contraseña temporal y configuración)

`verificar` compara el material preservado con `registro/origen-manifiesto.json` (huella, propietario y modo); fuera
de `MUTABLES`, un archivo distinto es una falla y hace revertir a `actualizar`. Ese manifiesto es la evidencia de la
restauración y **no se reescribe**. Los únicos archivos preservados que el responsable cambia en operación son la
**lista cerrada** de `formulario.py`:

| Archivo | Para qué |
|---|---|
| `keys/acceso-temporal-password.hash` | Huella de la contraseña temporal (`pbkdf2-v5_8:`) |
| `secrets/acceso-temporal-password` | Contraseña temporal (la que se entrega a Gobierno Digital) |
| `config/application.properties` | Configuración privada de la aplicación (antecedentes, retiro del acceso temporal) |

Cualquier otra ruta se rechaza (material preservado fuera de la lista, `MUTABLES`, `database.sql`, enlaces o rutas
fuera de la raíz). El cambio tiene dos pasos, ambos como root y con el bloqueo `/srv/.formulario.bloqueo` (no corre a la
vez que `respaldar`, `actualizar` ni `restaurar`):

- `cambio-autorizado abrir --raiz R --archivo <ruta> [--archivo …] --motivo "<1 a 200 caracteres, una línea>"`: exige
  que no haya otro cambio abierto y que cada archivo esté en su **estado autorizado** (la huella del último cambio
  cerrado o, si no hay, la del manifiesto de origen, más el propietario y el modo del manifiesto). Una deriva previa
  (un archivo cambiado sin abrir) se rechaza y **no se legitima**: hay que volverlo a su estado autorizado. Registra
  fecha UTC, motivo, operador (`SUDO_USER` o uid) y la huella anterior de cada archivo.
- `cambio-autorizado cerrar --raiz R`: exige el propietario y el modo del manifiesto y registra la huella nueva de cada
  archivo; si ninguna cambió, el cambio queda **cancelado**.

La traza (`cambiosAutorizados` de `instalacion.json`) solo se agrega, con escritura atómica que conserva el propietario
y el modo del archivo, y lleva rutas, huellas, uid, modo, fechas, motivo y operador: nunca contenido ni secretos, ni en
la traza ni en la salida. Mientras un cambio está abierto, `verificar` falla y `actualizar` y `restaurar` no empiezan;
un respaldo tomado con un cambio abierto no se restaura. Los respaldos llevan la traza y `restaurar` la conserva.
**Límite:** el mecanismo da trazabilidad y detecta derivas; **no protege contra root**, que puede editar la traza o el
manifiesto. `formulario.py` no genera ni rota la contraseña.

**Rotación de la contraseña temporal** (`T=/srv/formulario/bin/formulario.py`; la aplicación lee la huella en cada
ingreso, sin reiniciar):
```bash
python3 "$T" cambio-autorizado abrir --raiz /srv/formulario --archivo keys/acceso-temporal-password.hash --archivo secrets/acceso-temporal-password --motivo "Rotación de la contraseña temporal"
python3 - <<'PY'
import hashlib, secrets
clave, sal = secrets.token_urlsafe(32), secrets.token_bytes(16)
huella = 'pbkdf2-v5_8:' + (sal + hashlib.pbkdf2_hmac('sha256', clave.encode(), sal, 310000, 32)).hex()
open('/srv/formulario/secrets/acceso-temporal-password', 'w').write(clave)  # sobrescribe: conserva propietario y modo
open('/srv/formulario/keys/acceso-temporal-password.hash', 'w').write(huella)
PY
python3 "$T" cambio-autorizado cerrar --raiz /srv/formulario
python3 "$T" verificar --raiz /srv/formulario
```
La contraseña nueva se lee de `secrets/acceso-temporal-password` (como root) para entregarla por el canal acordado; no
se copia a otro archivo ni a la consola compartida. Se comprueba en una sesión nueva del navegador (10.7).

**Retiro del acceso temporal.** El acceso temporal depende solo de `formulario.acceso-temporal.habilitado` en
`config/application.properties` (la salud `/acceso-temporal/salud` responde igual con o sin él, por lo que
`FORM_HEALTH_PATH` no cambia). Se retira con el ciclo de la sección 12 aplicado a esa propiedad, con autorización
expresa del responsable (abre el sitio sin contraseña):
```bash
python3 "$T" cambio-autorizado abrir --raiz /srv/formulario --archivo config/application.properties --motivo "Retiro del acceso temporal"
sed -i '/^formulario.acceso-temporal.habilitado=/d' /srv/formulario/config/application.properties
printf 'formulario.acceso-temporal.habilitado=false\n' >> /srv/formulario/config/application.properties
python3 "$T" cambio-autorizado cerrar --raiz /srv/formulario
docker compose --project-name formulario --env-file /srv/formulario/formulario.env -f /srv/formulario/infra/compose.yml up -d --no-deps --force-recreate --wait --wait-timeout 300 app
python3 "$T" verificar --raiz /srv/formulario
```
`keys/acceso-temporal-password.hash`, `secrets/acceso-temporal-password`, `keys/acceso-temporal-apertura.json` y
`acceso-temporal/` quedan sin cambios. Si el acceso no se retira, al vencer (`formulario.acceso-temporal.expira`) el
sitio queda no disponible salvo que la apertura esté autorizada en `keys/acceso-temporal-apertura.json`, que está fuera
de la lista y no se cambia con este mecanismo.

## Anexo: validación en LAB (15/11/2026)

`scripts/qa/lab_migracion.py` en el equipo de laboratorio CachyOS, como root solo dentro de un contenedor de herramientas efímero; **evidencia local, no acreditación productiva**. Origen emulado con los Compose históricos reales (`infra/ubuntu/compose.yml` + `compose.production.yml`) más un overlay de CA de origen, la aplicación de la versión anterior (`5b17003`, esquema V12), identidad PISEE con certificado sintético, contraseña temporal activa (hash `pbkdf2-v5_8:`), credenciales CU sintéticas y datos sintéticos (3 recorridos, 1 entrega, 3 objetos en custodia). Nodo PISEE, ClamAV e inspector simulados por `infra/formulario/lab/stub.py`.

| Comprobación | Resultado |
|---|---|
| `plan` | 0 bloqueos; 56 archivos preservados; requeridos ≈ 2,8 GiB ≤ 40 GiB |
| Montaje no clasificado (stubs del LAB sin `--ignorar-montaje`) | **bloquea** (comprobado) |
| Respaldo del origen | verificado (descifrado, GPG, manifiesto) |
| Ensayo: restauración + validación cerrada en puerto alternativo | `verificar` sin problemas; contraseña temporal → 303 |
| Arranque productivo del ensayo con el nodo anterior activo | **rechazado**: «Otro nodo PISEE activo con la misma identidad» |
| Transición | respaldo final → origen detenido → restauración (Flyway 12 → 13, conteos iguales) → validación → producción en el mismo puerto |
| Instalación nueva | 6 servicios sanos; puerta de `salida` 10.203.76.1 = `FORM_TRUSTED_PROXIES`; CA de origen del overlay presente con el mismo SHA; PISEE `ipPermitidas` = backend nuevo, resto de la configuración intacto; contraseña temporal → 303 |
| Origen tras la transición | 6 contenedores conservados, 0 activos, árbol idéntico por hash |
| Reversión sin datos nuevos | origen reanudado en el mismo puerto; contraseña temporal → 303 |
| Reversión con una entrega nueva sin respaldar | **rechazada**; permitida tras `respaldar --raiz` y `--respaldo-nuevo` |
| `actualizar` | respaldo previo verificado, migración, recreación y `verificar` correctos |
| Final | origen operativo e intacto por hash; recursos del LAB eliminados por etiqueta de proyecto |

Defectos encontrados y corregidos durante el ensayo: la salud del Compose nuevo usaba `/api/session`, que no responde sin acceso cuando la contraseña temporal está activa; ahora usa `FORM_HEALTH_PATH` heredado del origen (`/acceso-temporal/salud`). Además, un error de lectura al verificar que los archivos no cambian durante el respaldo y el pipe de `stderr` de GPG sin leer.

Repetido el 15/11/2026 tras endurecer la reversión, systemd y `verificar`: mismos resultados; `verificar --validacion` del ensayo y `verificar` productivo correctos; la reversión sin datos nuevos no detecta cambios en las tablas protegidas (`cambiosRespaldados: []`) tras operar la instalación nueva; con la entrega insertada se rechaza señalando `public_delivery`; tras respaldar, se permite porque las huellas del respaldo coinciden con el estado actual.

**Defecto detectado en DDN-UBUNTU (15/11/2026, `plan` del release `7395a3f`, sin interrupción):** en producción `pki/proxy/server.crt` lo emite `origin-ca.crt` y `pki/proxy/ca.crt` es la CA interna hacia `app` (mismo CN, claves distintas); el healthcheck del Compose nuevo usaba siempre `ca.crt`, por lo que el proxy nuevo nunca habría quedado sano y la transición habría revertido tras el corte. Corregido: el healthcheck usa `origin-ca.crt` si existe (si no `ca.crt`), con verificación estricta, y `plan` bloquea si la CA elegida no verifica `server.crt`. El LAB emula ahora ese layout real (CA de origen distinta que emite `server.crt`, overlay que solo cambia el healthcheck). Regresiones en `scripts/qa/test_formulario.py` (`TlsProxyTest`, `HealthcheckProxyComposeTest`).

**Segundo defecto detectado en DDN-UBUNTU (15/11/2026, ensayo con `e3050bd`, sin afectar producción):** la validación cerraba la integración por propiedad y, con PULL persistido abierto en el origen (`operation_control.pull_enabled=1`), la aplicación abortaba al arrancar («Controles persistidos incompatibles con autorización de recepción/confianza ACK»); la transición habría revertido tras el corte. Además, el Caddyfile productivo bloquea `/operacion` pero **no** `/integracion`. Corregido como se describe en §2.4. Regresiones: `ValidacionCerradaTest` (Java: arranque real con PULL abierto/cerrado, controles intactos, 503 con credencial válida y variantes de ruta), `ValidacionConPullTest`, `SondaProxyValidacionTest` y `CaddyValidacionHttpTest` (Caddy real; en CI, job de Docker).

**Tercer defecto (15/11/2026, ensayo 2 con `752b05f`, sin afectar producción):** `validacion.yml` usaba `depends_on: !reset`, que vacía las dependencias de `app` e ignora la lista: la app arrancaba antes que ClamAV y fallaba (`CargasMultimedia`: socket inexistente). Ahora `!override` (mysql, antivirus e inspector `service_healthy`, sin pisee; comprobado con `docker compose config`). Además, el healthcheck de `antivirus` exige `PONG` por TCP 3310 **y** por el socket Unix `LocalSocket /ipc/clamd.sock` (el que la app usa como `/ipc/antivirus/clamd.sock`); antes solo TCP. Regresiones: `DependenciasValidacionTest` y `SaludAntivirusTest`; validado además con clamd real.

No acreditado en LAB: unidades systemd (el contenedor de herramientas no tiene `systemctl`: la herramienta las informa como `omitido`), el nodo PISEE, ClamAV e inspector institucionales reales, cloudflared y el `compose.origin-ca.yml` real de producción. El `plan` en DDN-UBUNTU es el primer paso obligatorio para verificarlo.
