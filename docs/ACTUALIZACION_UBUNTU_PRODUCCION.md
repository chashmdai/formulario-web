# Actualización de producción Ubuntu — procedimiento vigente

> **Histórico: aplica a `/srv/ddn-formulario-produccion`; vigente: [REINSTALACION_LIMPIA_FORMULARIO.md](REINSTALACION_LIMPIA_FORMULARIO.md) §10 y §11.**

15/11/2026, America/Santiago. Procedimiento para actualizar `/srv/ddn-formulario-produccion` a un commit nuevo de `main`. **Este documento no se ha ejecutado en producción** y no autoriza por sí mismo la ventana: la ejecución requiere la autorización del operador y una ventana coordinada con SIGER.

Principios: misma instalación y dominio; se conservan identidades, firmas y confianza histórica, certificados, credenciales, MySQL y su volumen, documentos en custodia, PISEE, configuración privada y la **contraseña temporal entregada a Gobierno Digital**. No se regeneran claves, no se baja Flyway, no se borran volúmenes ni respaldos, no se reactiva el timer de respaldo y no se abre nada que hoy esté cerrado.

## 0. Qué cambia en esta versión

> **Desactualizada para `/srv/formulario`; ver [REINSTALACION_LIMPIA_FORMULARIO.md](REINSTALACION_LIMPIA_FORMULARIO.md) §10.**

Esta actualización lleva todo lo acumulado en `main` desde RC1 (`c16d135`), incluido lo de SIGER 0.9.1 (gates A00 y A04 de `docs/PLAN_0_9_1.md` de SIGER), y se ejecuta **después** del paso U de SIGER 0.9.1 (D73). Todo lo nuevo queda apagado.

| Área | Cambio | Efecto operativo |
|---|---|---|
| Esquema (SIGER 0.9.1, A04) | **V14** `invitaciones_antecedentes` (H2/MySQL): tabla `invitacion_antecedentes` (solo la huella del token; RUN esperado y texto solicitado anulados al quedar usada, revocada o vencida). Aditiva, sin CHECK. | El migrador aplica V13 y V14 desde RC1. Sin datos nuevos hasta encender la función. |
| Antecedentes complementarios (D58-D67) | Rutas firmadas de SIGER `/integracion/v3/antecedentes/invitaciones` (Bearer existente más `X-Siger-Clave`/`X-Siger-Firma`, `SIGER-INVITACION-v1`), página `/antecedentes`, aporte solo con ClaveÚnica y RUN igual al esperado, una entrega `ANT-1.0` por la misma cola `formulario-completo` ([contrato](../contratos/antecedentes-complementarios-v1.0.md)). | **Apagado**: `formulario.antecedentes.habilitado=false` por defecto, sin cambiar la configuración privada. 1.0/1.1, ACK y credenciales sin cambios (D74). |
| Encendido (paso H-0.9.1 de SIGER) | `formulario.antecedentes.habilitado=true` en la configuración privada y recreación de `app`. El arranque se rechaza sin ClaveÚnica aprobada (`callback-approved`), recepción del formulario completo y almacén multimedia. | Solo con ClaveÚnica certificada y **sin acceso temporal** (su pantalla pierde el `#token` del enlace). Reloj sincronizado (`timedatectl`: `System clock synchronized: yes`): la vigencia se mide con el reloj del Formulario. Orden: primero el Formulario y después SIGER (`docs/DESPLIEGUE_VM.md` de SIGER, sección 7). |
| Apagado | `formulario.antecedentes.habilitado=false` y recreación de `app`, **antes** que SIGER, y solo cuando no queden entregas `ANT-1.0` pendientes en la cola. | Si SIGER se apagara primero, dejaría de pedir `ANT-1.0` y esas entregas quedarían esperando. |
| Esquema | **V13** `origen_reserva_multimedia` (H2/MySQL): columna `citizen_journey.media_origin_ref` con valor por defecto e índices. Aditiva. | Requiere ejecutar el migrador. Los recorridos anteriores a V13 comparten el grupo de origen `000…` (24 reservas, 25% de la cuota) hasta vencer (4 h). |
| Multimedia (AUD-01/03/05) | Cuota por origen, vencimiento sin progreso (15 min) e inactividad (30 min), recuperación de inspecciones interrumpidas, permiso de análisis único. | Libera reservas sin `sanear` manual ni ciclo de vida. |
| Transferencias (X-01) | Lectura/escritura no bloqueantes; cupos `formulario.transferencias.*` (6 cargas/1 por origen, 8 descargas/2 por origen, pool exclusivo de 2 para SIGER); plazos totales. Caddy: `read_body 5m`, `write 15m`. | Recrear `app` **y** `proxy` (Caddyfile cambió). |
| Acceso temporal (AUD-02) | Contador por origen (`OrigenCliente`) y tope global `max-fallos-globales` (500/15 min). | Contraseña, hash, propiedades, aprobación y vencimiento **sin cambios**. `limites.json` antiguo se acepta. |
| ACK SIGER (C-02/AUD-04) | ACK válido aceptado aunque venza el lease o esté en CUARENTENA; reposición `POST /operacion/v1/formulario-completo/entregas/{id}/reintentar` (CAS de intentos). | Sin cambio contractual; PULL sigue efectivamente cerrado sin clave ACK. |
| Minimización (C-01) | `formulario.minimizacion-borradores.*`, **apagada**. | Activarla es decisión institucional ([política](MINIMIZACION_BORRADORES.md)). |
| Respaldos | Streaming cifrado, estimación, preflight de capacidad, retención opt-in `--keep`. | El timer permanece **deshabilitado**. |
| Imagen | Sin `curl` en el runtime; healthcheck Java `SaludHttp`. | `verificar-certificacion.py` ejecuta `curl` dentro del contenedor histórico de certificación: no actualizar esa instancia con esta imagen sin adaptar el script. |
| Contratos | Fixtures y nota aditivos NNA/SRCeI; 1.0/1.1 sin cambios. | Confirmar consumidor SIGER antes de abrir PULL. |

Propiedades nuevas (todas con valor por defecto seguro; no es necesario añadirlas a la configuración privada): `formulario.acceso-temporal.max-fallos-globales`, `formulario.multimedia.origen-bytes|origen-reservas|sin-progreso-ms|inactividad-ms`, `formulario.transferencias.*`, `formulario.minimizacion-borradores.*`. Ver `infra/ubuntu/application.properties.example`.

## 1. Preparación fuera de la VM productiva

1. Commit aprobado con CI remota verde en los tres jobs (Linux, Windows, Docker). Registrar el SHA completo.
2. Construir y empaquetar en un equipo de build, nunca en la VM productiva durante la ventana:
   ```bash
   python3 scripts/linux/empaquetar-release.py --commit <SHA> --destino /ruta/externa/release-<sha12>
   ```
   Se obtiene `imagen-app.tar.gz`, `fuente/`, `manifiesto.json` y `SHA256SUMS`, sin secretos. Si cambian `infra/sandbox` o `infra/media`, construir y exportar también `ddn-caddy`, `ddn-inspector` y `ddn-clamav` como en [instalación](INSTALACION_UBUNTU_DOCKER.md#2-fuente-y-build).
3. **Ensayo obligatorio de recuperación y migración en un entorno aislado** (equipo de laboratorio o host aislado, nunca la VM productiva):
   ```bash
   python3 scripts/ubuntu/simulacro-restauracion.py origen-lab --trabajo <dir> --jar-anterior <jar-desplegado>
   python3 scripts/ubuntu/simulacro-restauracion.py restaurar --trabajo <dir> --archivo <dir>/respaldos/formulario-lab-*.gpg \
     --clave <dir>/clave-respaldo --imagen <imagen-candidata>
   ```
   Debe informar `appSaludable: true`, `flywayFailed: 0`, la versión Flyway nueva y `coincideConOrigen: true`. Resultado de referencia: [simulacro del 15/11/2026](#anexo-simulacro-local-15112026).

## 2. Ventana productiva (como root en DDN-UBUNTU)

Variables de ejemplo: `R=/srv/ddn-formulario-produccion`, `U=$R/updates/remediacion-20261115` (privado, 0700), `PKG=<paquete release-<sha12> copiado a la VM, fuera de Git>`, `P=$PKG/fuente/scripts/ubuntu`, `K=/srv/ddn-formulario-custodia/backup-encryption-key`, `M=/srv/ddn-formulario-respaldos/manual`.

**Compatibilidad con lo instalado.** `release/` contiene las herramientas de `c16d135` (sin cambios desde el 04/11; copia en `scripts/qa/fixtures/instalado-c16d135/`): `respaldo.py` solo admite `backup|restore` y `respaldo-programado.py` solo `--root` (destino fijo `productivo-diario`, umbral fijo de 16 GiB, formato TAR sin comprimir con copia en claro: ~3× el tamaño). Las herramientas nuevas (`estimate`, `verify`, `--directory`, `--keep`, preflight) se ejecutan **desde el paquete verificado** (`$P`), sin instalarlas. El `respaldo-programado.py` nuevo invoca siempre el `respaldo.py` de su mismo directorio, nunca el de `release/`. `release/` no se modifica hasta el paso 6.

1. **Verificar el paquete antes de usarlo** (sin cargar nada aún):
   ```bash
   cd "$PKG" && sha256sum -c --quiet SHA256SUMS && python3 -c 'import json;print(json.load(open("manifiesto.json"))["commit"])'
   ```
   El commit debe ser el aprobado en la sección 1.
2. **Inventario sin secretos y espacio** (partición de 98 GiB):
   ```bash
   install -d -m 0700 "$U" "$M"
   python3 "$P/preflight-actualizacion.py" --root "$R" --snapshot "$U/preflight-antes.json"
   df -h "$R" "$M" /var/lib/docker; docker system df
   ```
   Debe terminar sin `blockers`. `backupTimer` debe seguir `disabled`. Registrar ID de imagen actual (`docker inspect` del contenedor `app`), `compose.env`, `installation.json` y el estado CAS (`GET /operacion/v1/control`) en `$U` (`*.before`). Coordinar con SIGER: no hay PULL efectivo sin clave ACK, pero registrar el estado.
3. **Respaldo previo obligatorio con las herramientas del paquete** (no existe uno reciente recuperable; el timer no se reactiva):
   ```bash
   python3 "$P/respaldo.py" estimate --private-dir "$R" --project ddn-formulario-produccion \
     --pisee-private-dir "$R/pisee/runtime" --pisee-node-config "$R/pisee/config-produccion.json" \
     --pisee-state-dir "$R/pisee/state" --output "$M/estimacion.gpg"
   python3 "$P/respaldo-programado.py" --root "$R" --directory "$M" --key-file "$K"
   ```
   `estimate` solo lee y no crea `estimacion.gpg`. Si `freeBytes` no supera `requiredFreeBytes` con margen para la imagen nueva (~0,2 GiB comprimida y ~0,6 GiB cargada, medida en el build del 15/11), **detener**: no borrar respaldos, imágenes ni volúmenes para hacer sitio sin autorización. `respaldo-programado.py` cierra el CAS, detiene brevemente solo los escritores del proyecto, respalda en streaming cifrado, ejecuta `verify` (SHA externo, descifrado completo e integridad GPG, manifiesto por archivo), reanuda los servicios con el `release/` actual y restaura el CAS exacto. Sin `--keep` no borra nada. Anotar `archive` y `sha256` de `$R/backup-last-success.json`.
   *Alternativa solo si el paquete no puede usarse:* la herramienta instalada sin opciones, `python3 "$R/release/scripts/ubuntu/respaldo-programado.py" --root "$R"`, que escribe en `/srv/ddn-formulario-respaldos/productivo-diario` en el formato anterior y necesita libre ≥ 2× `bytesByCategory` + volcado + archivo (usar las cifras de `estimate`). Su archivo se verifica igualmente con `python3 "$P/respaldo.py" verify --archive <archivo> --key-file "$K"` (lectura compatible con el formato anterior).
4. **Copia externa comprobada** antes de seguir. La clave `$K` nunca viaja con la copia:
   ```bash
   A=<archive de backup-last-success.json>; E=<medio o host externo montado, fuera de la VM>
   cp --preserve=mode "$A" "$A.sha256" "$E"/
   test "$(sha256sum "$E/$(basename "$A")" | cut -d' ' -f1)" = "$(cat "$A.sha256")" && echo copia-externa-ok
   ```
   Sin `copia-externa-ok` no se continúa. Registrar destino y SHA-256 en `$U` (sin rutas de evidencias ni datos personales).
5. Cerrar recepción/PULL por CAS (`python3 "$R/release/scripts/ubuntu/productor.py" --root "$R" close`, admitido por la versión instalada) y esperar a que no haya leases activos. Importar la imagen nueva (sin build en la VM): `gunzip -c "$PKG/imagen-app.tar.gz" | docker load`. Conservar la imagen anterior para reversión.
6. **Solo ahora** actualizar `release/` con `$PKG/fuente/` (guardar antes el `release/` anterior en `$U/release.before/`), **sin tocar** `config/`, `secrets/`, `keys/`, `pki/`, `cu/`, `acceso-temporal/`, `pisee/`, `store/` ni `mysql*`. Actualizar únicamente `FORM_IMAGE` (y `FORM_SOURCE_REVISION`) en `compose.env`. No ejecutar `preparar.py` (solo inicializa destinos nuevos) ni `acceso-temporal.py provision|rotate|configure`.
7. Migrar hasta V14 con el migrador inmutable (desde RC1 aplica V13 y V14): `<wrapper compose de installation.json> --profile migracion run --rm migrar`. Si falla, **no** continuar: la base queda en V12 o en V13 y la imagen anterior sigue siendo compatible.
8. Recrear solo lo necesario: `... up -d --no-build --wait app proxy`. No recrear `mysql`, `pisee`, `antivirus` ni `inspector` salvo cambio de imagen.
9. Verificar: `python3 "$R/release/scripts/ubuntu/productor.py" --root "$R" verify`; salud de los seis servicios; `python3 "$P/preflight-actualizacion.py" --root "$R" --compare "$U/preflight-antes.json"` **sin blockers** (identidades, certificados, credenciales, contraseña temporal, configuración de acceso temporal y vencimiento idénticos; custodia y estado PISEE sin pérdida). Comprobar con la contraseña temporal vigente que el acceso funciona.
10. Restaurar el CAS exactamente al estado registrado en el paso 2 (revisión esperada), no a uno distinto.

## 3. Preservación explícita

| Material | Ruta bajo `$R` | Regla |
|---|---|---|
| Firma Ed25519 y confianza histórica | `keys/receipt-key.pem`, `keys/receipt-trust.json`, `keys/institutional-trust.json` | No regenerar ni reemplazar. |
| Antiabuso | `keys/abuso.key` | Cambiarla invalida contadores y huellas. |
| Certificados | `pki/` (app, mysql, proxy, origen), `compose.origin-ca.yml` | Renovación solo por custodia institucional. |
| Credenciales | `secrets/`, `mysql/*.cnf`, `cu/` | Sin rotación en esta ventana. |
| Contraseña temporal | `secrets/acceso-temporal-password`, `keys/acceso-temporal-password.hash`, `keys/acceso-temporal-apertura.json`, `acceso-temporal/limites.json`, propiedades `formulario.acceso-temporal.*` (incl. `expira=2026-12-15T00:00:00-03:00[America/Santiago]`) | Intactas. El formato `pbkdf2-v5_8:` y la política de vencimiento no cambian. |
| MySQL | volumen `ddn-formulario-produccion_mysql-data` | Nunca `down -v`. Flyway solo avanza. |
| Custodia | `store/` | Sin limpieza manual. |
| PISEE | `pisee/runtime`, `pisee/state`, `pisee/config-produccion.json` | Sin reinicio salvo cambio de imagen del nodo. |

## 4. Reversión

- **Antes de migrar** (pasos 1–6): reponer `release.before/` y `compose.env.before` y recrear `app`/`proxy` con la imagen anterior.
- **Después de V14**: la imagen anterior es compatible con V13 y V14 (columna aditiva con valor por defecto y tabla nueva `invitacion_antecedentes`; el código anterior no las lee). Revertir solo `compose.env`, `release/` y el Caddyfile anterior y recrear `app`/`proxy`. No bajar Flyway ni restaurar la base salvo corrupción comprobada; en ese caso, restaurar el respaldo del paso 3 en un **destino nuevo** (`python3 "$P/respaldo.py" restore`, que lee ambos formatos) y conciliar ACK/COMMIT con SIGER antes de elegir origen.
- Reabrir el CAS al estado previo registrado.

## 5. Decisiones institucionales pendientes (no se activan aquí)

- **15/12/2026**: al vencer el acceso temporal con aprobación vigente pasa a `OPEN` (`AccesoTemporal`). Decidir renovación o aceptación de exposición antes de esa fecha.
- Riesgo 410 y **C-03** (oráculo de existencia/completitud): [documentados](RIESGO_410_Y_C03_ENUMERACION.md), sin cambio de comportamiento.
- Minimización de borradores (plazo y activación), retención de respaldos (`--keep` y reactivación del timer), presupuesto PISEE diario.
- Defensa en profundidad de `/integracion/**` (Access/mTLS/allowlist) antes de abrir PULL; clave ACK institucional y confirmación del consumidor SIGER 1.0/1.1.

## Anexo: simulacro local 15/11/2026

Ejecutado en el equipo de laboratorio CachyOS (no en DDN-UBUNTU), sin secretos institucionales ni proveedores reales. Evidencia **local**, no acreditación productiva.

- Origen LAB nuevo con `preparar.py --sin-claveunica --sin-confianza-ack` (identidades y certificados sintéticos), base migrada con el JAR del commit desplegable anterior (`5b17003`, esquema **V12**), 3 recorridos y 5 eventos sintéticos, un objeto en `store/` y estado PISEE simulado. Respaldo con `respaldo.py backup` (streaming cifrado) y `verify` completo.
- Restauración con `simulacro-restauracion.py restaurar` en el proyecto `ddn-simulacro-20261115t191414`: destino nuevo, MySQL nueva, importación del volcado, migrador de la imagen candidata (árbol de esta remediación) → **V13** sin fallos, `app` saludable con recepción/PULL/PISEE/CU/multimedia/ciclo de vida cerrados, redes internas, **sin puertos publicados**, conteos idénticos al origen (`coincideConOrigen: true`), 1 objeto restaurado con manifiesto verificado. 37 s. Se eliminó solo el volumen propio (1) y el contenedor de laboratorio preexistente siguió en ejecución.
- Hallazgo corregido durante el ensayo: `respaldo.py` exigía `installation.json`; un origen preparado sin instalar ahora conserva `release/` y `software/` completos (regresión en `test_ubuntu_backup.py`).
- Pendiente de acreditar: ensayo con un respaldo productivo real en un host aislado (requiere las superposiciones `compose.production.yml` y el nodo PISEE institucional), y la ventana productiva.
