# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Reglas obligatorias (resumen de AGENTS.md)

`AGENTS.md` es la fuente normativa; se resume aquí porque se aplica en cada sesión:

- Comenzar por `git status`/`diff`/historial y conservar trabajo local y remoto. Nunca `reset --hard`, force-push, `docker compose down -v` ni podas de volúmenes como diagnóstico.
- Antes de operar, leer `README.md` y `docs/TRASPASO_DDN_UBUNTU_GATE_H1_2026-11-01.md`; instalación en `docs/INSTALACION_UBUNTU_DOCKER.md` y `docs/INTEGRACIONES_UBUNTU.md`. El estado operativo vigente lo determina `docs/CHECKPOINT_PRODUCCION_SIGER_2026-11-04.md`; los demás documentos fechados son históricos.
- El Formulario es un **receptor transitorio** en Linux; **SIGER** (Windows) es independiente y realiza la custodia definitiva. No tocar su repositorio, BD ni servicios sin un encargo explícito.
- DDN-UBUNTU ya ejecuta GATE 4A y el orquestador `ddn-formulario-lab.service`. Inspeccionar primero; todo candidato usa proyecto, directorio, volumen y puerto propios. No reiniciar ni reemplazar servicios activos sin autorización.
- Ejecutar solo el GATE autorizado. Preparar código **no** autoriza publicación ciudadana, túnel/DNS, recepción/PULL, consultas reales a proveedores, garantías, mantenimiento ni retirada. Preservar la QA WSL integrada (DDN-TEST-SIGER).
- **No editar** migraciones Flyway V1–V12 (ni sus checksums), contratos firmados 1.0/1.1, UUID, COM/ACK ni firmas históricas. Los cambios de esquema van en una migración nueva, en ambos dialectos.
- Secretos, claves privadas, RUN, volcados y evidencias quedan fuera de Git y del contexto Docker (ver `.gitignore`/`.dockerignore`). Informar contadores y hashes, nunca datos personales. Las regresiones no usan proveedores gubernamentales (ClaveÚnica, PISEE/SRCeI) reales.
- Runtime solo con JAR o imagen inmutable; nunca desde `target/` de Maven. Distinguir siempre entre CI remota y evidencia local.

## Comandos

Requisitos: Linux/POSIX (el almacén multimedia y sus pruebas lo exigen), JDK 25, Maven 3.9+, Node 24.15+. Ejecutar desde la raíz.

```bash
# Frontend (React 19 + TS + Vite, Vitest)
npm --prefix formulario-publico/front ci
npm --prefix formulario-publico/front run lint
npm --prefix formulario-publico/front test -- --maxWorkers=2
npm --prefix formulario-publico/front test -- src/formulario/adultRules.test.ts   # un archivo
npm --prefix formulario-publico/front test -- -t "nombre del caso"                 # un caso
npm --prefix formulario-publico/front run build   # tsc, vite build, portada prerrenderizada y variantes .br → front/dist
npm --prefix formulario-publico/front run demo            # dist/ + API simulada en http://localhost:4400 (escenarios en pruebas/servidor.mjs)
npm --prefix formulario-publico/front run test:navegador  # Playwright + axe sobre esa demostración; NAVEGADOR=webkit opcional. No corre en la CI

# Backend (Spring Boot 4.1, H2 en pruebas). Excluir siempre las pruebas de carga.
# siger.build.directory desvía la salida fuera de backend/target en clones compartidos.
mvn -B -ntp -f formulario-publico/backend/pom.xml \
  -Dsiger.build.directory="$(pwd)/.local/desarrollo-target" \
  '-Dtest=*Test,!Carga*Test' verify
mvn -B -ntp -f formulario-publico/backend/pom.xml -Dtest=NombreClaseTest test      # una clase
mvn -B -ntp -f formulario-publico/backend/pom.xml '-Dtest=NombreClaseTest#metodo' test

# Misma suite JDBC sobre MySQL 8.4 (obligatoria si cambia SQL, bloqueos o texto custodiado: H2 no los reproduce).
# Solo admite 127.0.0.1:13306/robust_public_test, que vacía en cada prueba; usar un contenedor desechable.
ROBUST_DB_URL='jdbc:mysql://127.0.0.1:13306/robust_public_test?sslMode=DISABLED&allowPublicKeyRetrieval=true' \
ROBUST_DB_USER=... ROBUST_DB_PASSWORD=... ROBUST_DB_MIGRATION_USER=... ROBUST_DB_MIGRATION_PASSWORD=... \
  mvn -B -ntp -f formulario-publico/backend/pom.xml '-Dtest=cl.nexbyte.siger.robustez.*Test,!Carga*Test' test

# Controles Python sintéticos (los mismos que CI)
python3 scripts/qa/test_media_archive.py
python3 scripts/qa/test_media_storage_report.py
python3 scripts/qa/test_runtime_jar.py
python3 scripts/qa/test_ubuntu_prepare.py
python3 scripts/qa/test_ubuntu_backup.py
python3 scripts/qa/test_ubuntu_preflight.py
python3 scripts/qa/test_simulacro_restauracion.py
python3 scripts/qa/test_actualizacion_desde_anterior.py
python3 scripts/qa/test_formulario.py

# Empaquetado: valida Compose sin crear servicios y construye la imagen completa
docker compose --env-file infra/ubuntu/.env.example -f infra/ubuntu/compose.yml config --quiet
docker build --build-arg SOURCE_REVISION="$(git rev-parse HEAD)" -t formulario-h1:local .
```

- `npm run dev` levanta Vite en localhost y hace proxy de `/api`, `/oauth2`, `/redirect`, `/logout` y `/auth` hacia un backend separado en `127.0.0.1:18080`. No sustituye el origen HTTPS ni los callbacks registrados de ClaveÚnica.
- El JAR incluye `front/dist`, por lo que el backend debe compilarse **después** de `npm run build` si se desea la UI empaquetada. Las pruebas de frontend y backend leen `contratos/fixtures/`.
- CI (`.github/workflows/ci.yml`) tiene cuatro jobs: Linux (React + Maven/H2 + Python), MySQL 8.4 (paquete `robustez`), Windows (agente de custodia con `-Pagente-core`, fixtures NTFS/criptografía para contratos 1.0 y 1.1) y Docker (Compose `config`, `caddy adapt` del Caddyfile y build de la imagen).

## Arquitectura

**Flujo de entrega:** ciudadanía → Caddy (HTTPS) → Spring Boot (sirve React desde el JAR) → recepción transaccional en MySQL + custodia POSIX de originales → inspección (ClamAV + inspector aislado) → SIGER Windows hace **PULL** saliente (reserva, descarga, verificación, COMMIT) y devuelve un **ACK firmado**. El Formulario nunca abre conexiones hacia SIGER. El comprobante ciudadano no equivale a un folio COM ni a un ACK. Los reintentos no deben generar duplicados ni confirmaciones ficticias (idempotencia).

**Backend** (`formulario-publico/backend`, paquete `cl.nexbyte.siger`):
- `formulario`, `nna`, `comunicaciones`: recorridos de adultos (con o sin ClaveÚnica) y de NNA, validación y recepción.
- `identidad`, `srcei`: ClaveÚnica (OAuth/OIDC) y consulta PISEE/SRCeI. Los antecedentes registrales **permanecen en el backend** y nunca se envían al navegador. Consultar SRCeI no autentica a la persona.
- `multimedia`: adjuntos privados, hashes e inspección.
- `custodia`, `entrega`, `contrato`: documento completo 1.0/1.1, firmas Ed25519/SHA-256, API PULL/ACK, retención/hold y retirada.
- `antecedentes` (SIGER 0.9.1, gate A04; contrato `contratos/antecedentes-complementarios-v1.0.md`): invitaciones firmadas por SIGER (`SIGER-INVITACION-v1`, Bearer + `X-Siger-Clave`/`X-Siger-Firma`, firma antes del JSON), canje del token del fragmento, aporte solo con ClaveÚnica y RUN igual al esperado, una entrega `ANT-1.0` en `citizen_submission` (recorrido `ANTECEDENTE`, que no abre las rutas ordinarias). Apagado por defecto (`formulario.antecedentes.habilitado`; `HabilitacionAntecedentes` rechaza encenderlo sin ClaveÚnica aprobada). La custodia lee 1.0/1.1 y `ANT-1.0` con `DocumentoCompleto.leer`. Migración V14 (`invitacion_antecedentes`).
- `robustez`, `config`: límites, seguridad y configuración. La configuración es externa (`application.yml` + variables de entorno o `infra/ubuntu/application.properties.example`); por defecto la recepción/PULL está cerrada y PISEE/mantenimiento/retirada deshabilitados.
- Flyway: `src/main/resources/db/publico/{h2,mysql}/V*.sql`, mantenidas en paralelo por dialecto.
- El perfil Maven `agente-core` genera un JAR clasificado sin controladores ni configuración Spring, que consume `agente-custodia/`.
- Los catálogos `front/src/formulario/territorio.json` y `paises.json` son compartidos: el pom los copia a `catalogos/` dentro del JAR y el Dockerfile verifica que existan junto con `static/index.html`.

**Frontend** (`formulario-publico/front/src`; diseño y decisiones en `docs/EXPERIENCIA_PLATAFORMA_2026-12-24.md`):
- `app/`: rutas sobre la History API (`rutas.ts`: mismas direcciones que usa el backend; cada etapa es una entrada del historial), cabecera, preferencias, salida protegida y «Salir rápido». `inicio/`: portada (se prerrenderiza: sin atributos `style`, la CSP los descarta) y aviso de privacidad versionado. `formulario/`: `Asistente` (etapas), `NnaFlow`/`AdultFlow`, estado con suscripción por campo (`estado.ts`, `campos.tsx`), `useIdentificacion`, `useEnvio` (idempotencia), `Revision` y reglas puras `*Rules.ts`. `ui/`: componentes. `estilos/`: tokens y formularios. `provisional/`: ingreso v1 de laboratorio.
- El `id` de cada campo es el nombre del dato en el contrato de recepción: no renombrar. La revisión nunca sobrevive a una edición. El botón de ClaveÚnica (`ui/claveunica.css`) no se adapta ni hereda estilos.
- Los formularios marcan cambios en `change`, no en `input`: un render entre ambos eventos deshace la selección de un `<select>`.
- `scripts/finalizar-build.mjs` cierra la compilación. `/assets/**` se sirve inmutable y en Brotli (`config/RecursosEstaticos`); el HTML y la API siguen `no-store`.
- Las pruebas `*.test.tsx` se ubican junto al código; el doble de la API está en `src/test/api.ts` y el setup en `src/test/setup.ts`.

**Otros componentes:**
- `agente-custodia/`: agente Java nativo para Windows Server (lab 1.1.0), auxiliar y opcional para la recepción; la emisión hacia un Formulario en servicio está bloqueada.
- `contratos/`: especificaciones firmadas y fixtures (inmutables en las versiones 1.0/1.1).
- `infra/ubuntu/`: Compose integrado (MySQL 8.4, aplicación, Caddy, inspector, ClamAV), Caddyfiles, unidades systemd y plantillas. El origen privado publica solo `127.0.0.1:24443`. Los demás `infra/compose.*.yml` y `infra/sandbox` corresponden a laboratorios.
- `scripts/formulario/formulario.py` + `infra/formulario/compose.yml`: instalación única (plan, respaldo, restauración, migración desde la instalación anterior, transición, reversión, actualización); procedimiento en `docs/REINSTALACION_LIMPIA_FORMULARIO.md` (en producción desde el 15-16/11/2026; actualización en sitio en su §10 y respaldo automático en su §11, SIGER 0.9.1 A08a). `actualizar` exige un paquete `DDN_RELEASE_V2` (imágenes de app e inspector; identidad por ID local o digest de configuración), preserva las imágenes en uso y revierte a ellas por ID; `respaldar --automatico` (unidades `infra/formulario/formulario-respaldo.{service,timer}`, nunca habilitadas solas) y el bloqueo `R.parent/.<nombre>.bloqueo`. Cambios autorizados (SIGER 0.9.2 BF1, §13): `cambio-autorizado abrir|cerrar` es la única vía para cambiar material preservado en operación, y solo la lista cerrada `AUTORIZABLES` (`keys/acceso-temporal-password.hash`, `secrets/acceso-temporal-password`, `config/application.properties`); `abrir` exige el estado autorizado (no legitima una deriva), `cerrar` el propietario y el modo del manifiesto; traza solo agregada en `instalacion.json` (`cambiosAutorizados`, sin contenido ni secretos); `verificar` acepta para esas rutas solo la huella del último cambio cerrado y falla con un cambio abierto; `actualizar` y `restaurar` no empiezan con uno abierto; `registro/origen-manifiesto.json` nunca se reescribe; no protege contra root. Encender y apagar los antecedentes: §12. Ensayo de punta a punta con Docker: `scripts/qa/lab_migracion.py` (solo LAB; escenarios `migracion` y `actualizacion`, este con el estado inicial por parámetro, `--flyway-inicial`, y el paso `i` de cambios autorizados; stubs, overlays y envoltorios de inyección inertes en `infra/formulario/lab/`).
- `infra/media/inspector.py`: inspector documental aislado (Landlock y seccomp). En DOCX, XLSX y PPTX el tipo de la parte principal es el tipo efectivo OPC (su `Override` y, si no hay, el `Default` de la extensión, sin distinguir mayúsculas, exactamente el esperado; duplicados rechazados; SIGER 0.9.2 BF1). Corpus de regresión en `scripts/qa/fixtures/inspector/` (archivos reales sintéticos) más los casos de `scripts/qa/generar-corpus-inspector.py`; se prueba con el inspector real según su `LEEME.md` (no corre en la CI).
- `scripts/ubuntu/`: `preparar.py` (inicializa **solo** un destino nuevo fuera de Git; no arranca ni migra), `estado.py`, `respaldo*.py`, `transicion.py`, `acceso-temporal.py`, `validar-rc1.py`, `preflight-actualizacion.py` (solo lectura) y `simulacro-restauracion.py` (proyecto Docker aislado `ddn-simulacro-*`). Actualización productiva: `docs/ACTUALIZACION_UBUNTU_PRODUCCION.md`. `scripts/linux/empaquetar-release.py` genera el paquete de release desde `git archive`. `scripts/linux/`: archivo de medios y lanzador del JAR. `scripts/qa/`: regresiones sintéticas.
- Los scripts `.ps1`/`FORMULARIO.cmd` son lanzadores históricos del laboratorio Windows.
- `.local/` (ignorado por Git) contiene material de trabajo local; no versionarlo.
