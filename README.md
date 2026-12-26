<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset=".github/readme/portada-oscuro.svg" />
    <img src=".github/readme/portada-claro.svg" alt="Formulario Público. Recibir con cuidado lo que alguien se atreve a contar. Plataforma Digital de Comunicaciones, Defensoría de la Niñez." width="100%" />
  </picture>
</p>

<p align="center">
  <a href="#qué-hace">Qué hace</a> ·
  <a href="#dos-sistemas-una-comunicación">Dos sistemas</a> ·
  <a href="#arquitectura">Arquitectura</a> ·
  <a href="#empezar">Empezar</a> ·
  <a href="#operar">Operar</a> ·
  <a href="#privacidad-y-seguridad">Privacidad</a> ·
  <a href="#mantener">Mantener</a> ·
  <a href="#documentación">Documentación</a>
</p>

<p align="center">
  <a href="https://github.com/chashmdai/formulario-web/actions/workflows/ci.yml?query=branch%3Amain"><img src="https://github.com/chashmdai/formulario-web/actions/workflows/ci.yml/badge.svg?branch=main" alt="Estado de la integración continua en main" /></a>
</p>

El **Formulario Público** es la puerta digital de la Defensoría de la Niñez. Aquí un niño, una niña, un adolescente o una persona adulta cuenta lo que pasa, adjunta lo que tenga y se lleva un comprobante. El sistema valida, inspecciona, sella y custodia cada Comunicación hasta que [SIGER](https://github.com/chashmdai/siger-a), el sistema interno de la institución, la retira, le asigna un folio y se hace cargo.

Se publica en [formulario.defensorianinez.gob.cl](https://formulario.defensorianinez.gob.cl). Este repositorio reúne la interfaz, el servicio, los contratos con SIGER y la herramienta con que se opera.

<p align="center">
  <img src=".github/readme/interfaz-portada.webp" alt="Portada del Formulario en escritorio: «Estamos aquí para escucharte», con una puerta para niños, niñas y adolescentes y otra para personas adultas." width="70%" />
  &nbsp;
  <img src=".github/readme/interfaz-telefono.webp" alt="Primer paso en un teléfono: «¿Qué quieres contarnos?», con un relato de ejemplo y el botón «Salir rápido» a la vista." width="22%" />
</p>

## Qué hace

- **Parte por el relato.** Niños, niñas y adolescentes primero cuentan qué pasa; sus datos vienen después. No necesitan ClaveÚnica ni conocer su RUN.
- **Atiende a personas adultas** que consultan, informan una vulneración de derechos o solicitan una actividad, con ClaveÚnica o con datos declarados. Siempre pide al menos un correo o un celular válido.
- **Permite irse sin dejar rastro en la página.** «Salir rápido» la vacía al instante, incluso sin conexión, y pide cerrar la sesión. [Qué protege y qué no](docs/EXPERIENCIA_PLATAFORMA_2026-12-24.md#salir-rápido-qué-protege-y-qué-no).
- **Recibe archivos sin confiar en ellos.** Cada uno pasa por antivirus y por un inspector aislado antes de aceptarse.
- **Entrega un comprobante firmado** y, si la sesión sigue abierta, muestra el folio en cuanto SIGER lo confirma.
- **Se deja leer.** Tema claro, oscuro y de alto contraste, tamaño de texto ajustable, uso con teclado y una composición propia para teléfonos.
- **Pide antecedentes complementarios** cuando SIGER los solicita: enlace personal, ingreso solo con ClaveÚnica y una única entrega. Nace apagado.

<details>
<summary><strong>Archivos admitidos y límites predeterminados</strong></summary>

| Tipo | Formatos | Máximo por archivo |
| :--- | :--- | ---: |
| Imagen | JPG, PNG, WebP | 25 MiB |
| Documento | PDF, TXT, DOCX, ODT, XLSX, PPTX | 50 MiB |
| Audio | MP3, M4A, WAV, OGG | 75 MiB |
| Video | MP4, MOV, WebM | 150 MiB |

Hasta 12 archivos y 250 MiB por Comunicación. HEIC y HEIF, los documentos con macros y los que incrustan otros archivos se rechazan. La fuente es [`PoliticaMultimedia`](formulario-publico/backend/src/main/java/cl/nexbyte/siger/multimedia/PoliticaMultimedia.java).

</details>

## Dos sistemas, una Comunicación

El Formulario y SIGER son aplicaciones independientes: no comparten base de datos, servidor ni código. Las une un contrato firmado.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset=".github/readme/recorrido-oscuro.svg" />
    <img src=".github/readme/recorrido-claro.svg" alt="El Formulario, en Linux y con custodia transitoria, escucha, inspecciona y sella. SIGER, en Windows y con custodia definitiva, reclama la entrega, la verifica, la registra con un folio, la confirma y la gestiona. El Formulario nunca abre conexiones hacia SIGER." width="100%" />
  </picture>
</p>

| | **Formulario Público** (este repositorio) | **[SIGER](https://github.com/chashmdai/siger-a)** |
| :--- | :--- | :--- |
| Lo usa | La ciudadanía | El personal de la Defensoría |
| Funciona en | Linux, en contenedores | Windows Server, como servicio |
| Su custodia es | Transitoria: hasta entregar y cumplir la retención | Definitiva: fuente institucional |
| Identifica con | Un UUID por envío | Un folio de Comunicación (COM) |
| Firma | El sello de custodia de cada entrega | El comprobante institucional (ACK) |
| Si el otro no responde | Sigue recibiendo y guarda en cola | Sigue gestionando sus expedientes |

### Cómo viaja una entrega

```mermaid
sequenceDiagram
    autonumber
    actor P as Persona
    participant F as Formulario
    participant S as SIGER
    P->>F: Envía su Comunicación
    F->>F: Valida, sella y guarda en una transacción
    F-->>P: Comprobante de recepción
    S->>F: POST /reclamar
    F-->>S: Entrega firmada, reservada por 5 minutos
    S->>S: Verifica contrato, huellas y sello
    S->>F: GET /{id}/adjuntos/{adjunto}
    F-->>S: Archivos originales
    S->>S: Custodia los originales y registra la COM en un COMMIT
    S->>F: POST /{id}/confirmacion con el ACK firmado
    F-->>S: 204
    F-->>P: Folio visible si la sesión sigue abierta
```

Las rutas cuelgan de `/integracion/v3/formulario-completo/entregas` y exigen una credencial técnica distinta de la sesión ciudadana.

| Ruta | Qué resuelve |
| :--- | :--- |
| `POST /reclamar` | Reserva entregas. `X-Formulario-Versiones` declara lo que el consumidor entiende; sin esa cabecera solo salen documentos `1.0`. |
| `GET /{id}/adjuntos/{adjunto}` | Entrega un original a quien presenta la reserva vigente en `X-Reserva`. Admite `HEAD` y rangos. |
| `POST /{id}/confirmacion` | Recibe el ACK. Repetir el mismo devuelve `204`; uno distinto, `409`. Un ACK válido se acepta aunque la reserva haya vencido, porque prueba un registro que ya ocurrió. |
| `POST /{id}/fallo` | Informa por qué no se registró y decide el reintento. |

```mermaid
stateDiagram-v2
    [*] --> PENDIENTE: la persona envía
    PENDIENTE --> RESERVADA: SIGER reclama
    RESERVADA --> CONFIRMADA: ACK válido
    PENDIENTE --> CONFIRMADA: ACK tardío
    RESERVADA --> PENDIENTE: fallo recuperable
    RESERVADA --> RESERVADA: vence y se vuelve a reclamar
    RESERVADA --> CUARENTENA: contrato inválido o 10 intentos
    CUARENTENA --> PENDIENTE: reposición manual
    CUARENTENA --> CONFIRMADA: ACK válido
    CONFIRMADA --> [*]
```

`RECEPTOR_NO_DISPONIBLE` nunca agota los intentos: una caída larga de SIGER no manda a cuarentena Comunicaciones íntegras. La espera entre intentos crece hasta un máximo de 5 minutos.

### Lo que ambos lados dan por cierto

1. **SIGER siempre inicia.** El Formulario no conoce su dirección ni abre conexiones hacia él.
2. **Nada se confirma antes del COMMIT**, en ninguno de los dos lados.
3. **Reintentar no duplica.** El UUID del envío, la reserva y el ACK son idempotentes.
4. **El comprobante ciudadano no es un folio.** Acredita la recepción; el folio existe solo cuando SIGER registra.
5. **Hay un solo consumidor por cola.** Dos instancias de SIGER sobre el mismo Formulario es un error de operación.
6. **Lo firmado no se reinterpreta.** Un cambio de contrato es una versión nueva y se prueba en ambos repositorios.

> [!NOTE]
> Tres numeraciones conviven y no son equivalentes: la ruta HTTP (`v3`), el documento (`1.0` sin archivos del almacén multimedia, `1.1` con ellos, `ANT-1.0` para antecedentes) y el ACK (`1.0` para el canal público, `1.1` para el de niños, niñas y adolescentes).

Contratos: [documento 1.0 y 1.1](contratos/formulario-completo-multimedia-v1.1.md) · [antecedentes `ANT-1.0`](contratos/antecedentes-complementarios-v1.0.md) · [procedencia del RUN](contratos/NOTA_PROCEDENCIA_RUN_SRCEI.md). El lado de SIGER está en su [módulo de recepción](https://github.com/chashmdai/siger-a/blob/main/docs/arquitectura/formulario.md).

## Arquitectura

Seis servicios en un solo Compose. La aplicación es un JAR de Spring Boot que sirve la interfaz React compilada dentro de él.

```mermaid
flowchart TB
    P(["Ciudadanía"]) -->|HTTPS| proxy
    S(["SIGER"]) -->|"PULL y ACK"| proxy
    subgraph C["Servidor Linux"]
        proxy["proxy<br/>Caddy"] --> app["app<br/>Spring Boot + React"]
        app --> mysql[("mysql<br/>MySQL 8.4")]
        app --> store[("store<br/>originales")]
        app --> antivirus["antivirus<br/>ClamAV"]
        app --> inspector["inspector<br/>sin red"]
        app --> pisee["pisee<br/>nodo del Estado"]
    end
    app <-->|"OAuth / OIDC"| CU(["ClaveÚnica"])
    pisee <--> R(["Registro Civil"])
```

| Servicio | Responsabilidad |
| :--- | :--- |
| `proxy` | Única entrada. Se publica solo en loopback del servidor y verifica el nombre de host. |
| `app` | Recorridos, validación, recepción, comprobantes, custodia e integración. |
| `mysql` | Persistencia transaccional. Red interna, sin salida. |
| `inspector` | Abre los archivos en un proceso sin red, confinado con Landlock y seccomp. |
| `antivirus` | Analiza cada archivo antes que el inspector. |
| `pisee` | Consulta registral. Lo que responde el Registro Civil se queda en el servidor. |

Todos menos `mysql` corren sin privilegios, sin *capabilities* y con el sistema de archivos de solo lectura. La definición es [`infra/formulario/compose.yml`](infra/formulario/compose.yml).

### Mapa del código

| Carpeta | Qué contiene |
| :--- | :--- |
| `formulario-publico/front` | React 19, TypeScript y Vite, con CSS propio. `app/` (rutas y salida protegida), `inicio/` (portada prerrenderizada), `formulario/` (recorridos, reglas y envío), `ui/` y `estilos/`. |
| `formulario-publico/backend` | Java 25, Spring Boot 4.1 y JDBC. Paquete `cl.nexbyte.siger`, detallado abajo. |
| `contratos/` | Especificaciones y vectores firmados que ambos sistemas usan en sus pruebas. |
| `infra/formulario/` | Compose, unidades systemd y laboratorio de la instalación vigente. |
| `infra/media/` | Inspector aislado y antivirus. |
| `scripts/formulario/` | `formulario.py`, la herramienta de operación. |
| `scripts/linux/`, `scripts/qa/` | Empaquetado de entregas y pruebas sintéticas. |
| `agente-custodia/` | Agente Windows opcional para garantías de custodia. Es de laboratorio: su emisión está bloqueada. |

<details>
<summary><strong>Paquetes del backend</strong></summary>

| Paquete | Se ocupa de |
| :--- | :--- |
| `formulario` | Recorridos, identificación, validación, recepción y cola de entregas completas. |
| `identidad` | ClaveÚnica, sesión, CSRF y acceso temporal. |
| `srcei` | Cliente PISEE y política de consulta al Registro Civil. |
| `multimedia` | Cargas por bloques, cuotas, inspección, almacén y transferencias. |
| `antecedentes` | Invitaciones firmadas por SIGER y aporte del requirente. |
| `custodia` | Retención, garantías, recibo mínimo y minimización de borradores. |
| `robustez` | JDBC, límites, comprobantes, controles de operación y migraciones. |
| `config`, `contrato` | Errores, origen del cliente, archivos estáticos, salud e identidad por componentes. |
| `comunicaciones`, `entrega`, `nna` | Ingreso y entrega anteriores, conservados por compatibilidad. |

</details>

## Empezar

### Ver la interfaz sin backend

Solo necesitas Node 24.15 o superior. No hay credenciales ni datos reales: la API está simulada.

```bash
npm --prefix formulario-publico/front ci
npm --prefix formulario-publico/front run build
npm --prefix formulario-publico/front run demo
```

Abre <http://localhost:4400>. Para ver cómo se comporta cuando algo falla, visita `/escenario?es=` con uno o más de estos valores unidos por `+`: `lento`, `cerrado`, `limite`, `caido`, `envio-falla`, `envio-perdido`, `siger-pendiente`, `sin-multimedia`, `cu-fuera`. Los RUN de ejemplo están al comienzo de [`pruebas/servidor.mjs`](formulario-publico/front/pruebas/servidor.mjs).

### Compilar y probar

Requiere Linux o WSL, porque el almacén de archivos depende de un sistema POSIX, además de JDK 25 y Maven 3.9 o superior.

```bash
# Interfaz
npm --prefix formulario-publico/front run lint
npm --prefix formulario-publico/front test -- --maxWorkers=2

# Servicio, con H2 en memoria (después de compilar la interfaz)
mvn -B -ntp -f formulario-publico/backend/pom.xml \
  -Dsiger.build.directory="$(pwd)/.local/desarrollo-target" \
  '-Dtest=*Test,!Carga*Test' verify

# Herramienta de operación
python3 scripts/qa/test_formulario.py

# Imagen completa, con todas las verificaciones dentro
docker build --build-arg SOURCE_REVISION="$(git rev-parse HEAD)" -t formulario:local .
```

| Si cambias… | Ejecuta también |
| :--- | :--- |
| Pantallas o recorridos | `npm --prefix formulario-publico/front run test:navegador` (Playwright y axe). No corre en la CI; la primera vez exige `npx playwright install chromium-headless-shell`. |
| SQL, bloqueos o texto custodiado | La suite `robustez` sobre MySQL 8.4 desechable. H2 no reproduce sus bloqueos ni su codificación. Las variables están en el trabajo `mysql` de [`ci.yml`](.github/workflows/ci.yml). |
| El inspector | Su corpus, según [`LEEME.md`](scripts/qa/fixtures/inspector/LEEME.md). Tampoco corre en la CI. |

`npm run dev` levanta Vite en `localhost:5173` y reenvía la API a un backend propio en `127.0.0.1:18080`. No reemplaza el origen HTTPS ni los retornos registrados en ClaveÚnica.

La CI compila y prueba en cuatro trabajos: Linux, MySQL 8.4, agente Windows y empaquetado Docker. Ninguno usa proveedores del Estado.

## Operar

La instalación vive en una sola carpeta, `/srv/formulario`, y se maneja con una sola herramienta. `formulario.py` no imprime secretos, bloquea operaciones simultáneas y se niega a continuar cuando no puede demostrar que es seguro.

| Quiero… | Orden de `formulario.py` |
| :--- | :--- |
| Saber si está sana | `verificar --raiz R` |
| Arrancar o detener | `arrancar --raiz R` · `detener --raiz R` |
| Respaldar | `respaldar --raiz R --salida ARCHIVO --clave K --mantenimiento` |
| Comprobar un respaldo | `verificar-respaldo --archivo ARCHIVO --clave K` |
| Ensayar o recuperar | `restaurar --archivo ARCHIVO --clave K --raiz NUEVA --imagen-app IMAGEN` |
| Actualizar | `actualizar --raiz R --clave K --respaldos DIR` |
| Cambiar la configuración privada | `cambio-autorizado abrir` … `cambio-autorizado cerrar` |

`R` es la raíz de la instalación, `K` la clave de respaldo y `DIR` un medio externo. `respaldar` y `actualizar` interrumpen brevemente el servicio.

**Una actualización, de principio a fin:**

1. Con la CI en verde, genera el paquete en un equipo de compilación, nunca en el servidor: `python3 scripts/linux/empaquetar-release.py --commit SHA --destino DIR`.
2. En el servidor, comprueba `SHA256SUMS` y carga las dos imágenes.
3. Ensaya el último respaldo en una raíz aislada con `restaurar` y `verificar --validacion`.
4. Ejecuta `actualizar`. Respalda, guarda las imágenes en uso, migra, reemplaza y verifica. Si algo falla, vuelve sola a las imágenes anteriores.

El paso a paso con todas sus condiciones está en el [procedimiento de operación](docs/REINSTALACION_LIMPIA_FORMULARIO.md): §10 actualización, §11 respaldo automático, §12 antecedentes y §13 cambios autorizados.

> [!IMPORTANT]
> Nunca uses `docker compose down -v`, podas de volúmenes ni ediciones directas de la configuración preservada. Tampoco inicies dos nodos PISEE con la misma identidad; la herramienta lo impide y no debe evitarse.

### Qué mirar cuando SIGER no recibe

La operación tiene su propia API, `/operacion/v1`, con una credencial distinta y cerrada en el proxy público.

| Pregunta | Dónde |
| :--- | :--- |
| ¿Está abierta la recepción y el retiro? | `GET /control` |
| ¿Cuántas entregas hay en cada estado? | `GET /formulario-completo/entregas` |
| ¿Cuáles esperan y cuál fue su último error? | `GET /formulario-completo/entregas-pendientes` |
| ¿Cómo repongo una en cuarentena, ya resuelta la causa? | `POST /formulario-completo/entregas/{id}/reintentar` |

Después mira el otro lado: `Estado.ps1` y «Auditoría y operación» en SIGER informan el último ciclo y su incidente.

### Qué nace apagado

El código no se habilita solo. Cada capacidad exige configuración explícita y, varias, una autorización institucional.

| Capacidad | Propiedad | Valor inicial |
| :--- | :--- | :--- |
| Recepción de Comunicaciones | `formulario.recepcion.habilitada` | `false` |
| Recorrido adulto | `formulario.adultos.habilitado` | `false` |
| Archivos multimedia | `formulario.multimedia.habilitada` | `false` |
| Consulta al Registro Civil | `PISEE_SRCEI_ENABLED` | `false` |
| Antecedentes complementarios | `formulario.antecedentes.habilitado` | `false` |
| Retiro de copias ya entregadas | `ciclo-vida.eliminacion.habilitada` | `false` |
| Minimización de borradores | `formulario.minimizacion-borradores.habilitada` | `false` |

La recepción y el retiro tienen, además, un interruptor en la base que se cambia desde `/operacion/v1/control`. La referencia comentada es [`application.properties.example`](infra/ubuntu/application.properties.example).

## Privacidad y seguridad

- **Consultar no es autenticar.** Contrastar un RUN con el Registro Civil no acredita quién escribe. Cada dato conserva su procedencia: ClaveÚnica, registral o declarado.
- **El navegador recibe lo mínimo.** Los antecedentes registrales nunca salen del servidor; la interfaz solo sabe qué campos faltan.
- **Nada personal queda en el navegador.** Solo se guardan preferencias de lectura y una marca de salida sin datos.
- **La integridad se demuestra.** Huellas SHA-256 sobre el contenido y los originales, sello Ed25519 y claves separadas para cada firmante.
- **Solo se confirma lo que la base devuelve idéntico.** Antes de emitir el comprobante, el documento guardado se vuelve a leer y comparar.
- **El abuso se limita sin guardar direcciones IP en claro.** Los contadores usan un HMAC del origen.
- **Los secretos viven fuera de Git y de las imágenes**, montados como archivos de solo lectura.

Estos mecanismos describen la implementación; no constituyen una certificación externa.

## Mantener

Lo que este sistema ya recibió depende de que algunas cosas no cambien.

| No cambies | Porque |
| :--- | :--- |
| Migraciones Flyway existentes | Sus sumas de control se verifican. Agrega la siguiente, en `h2/` y en `mysql/`. |
| Contratos, vectores y firmas publicados | Hay documentos sellados con ellos. Un cambio es una versión nueva. |
| El `id` de los campos del formulario | Es el nombre del dato en el contrato de recepción. |
| `territorio.json` y `paises.json` por separado | SIGER usa copias idénticas y sus pruebas comparan las huellas. |
| El botón oficial de ClaveÚnica | No hereda estilos ni se adapta; lo exige el proveedor. |
| La versión de un aviso de privacidad | Cada Comunicación firma la que la persona aceptó. |

**Un cambio que toca a SIGER** parte por `contratos/`: especificación nueva, vectores sintéticos y pruebas en ambos repositorios. Se publica apagado. Al encender va primero el Formulario y después SIGER; al apagar, SIGER espera a retirar lo que quede en la cola.

Antes de intervenir, lee [`AGENTS.md`](AGENTS.md): son las reglas de trabajo del repositorio, para personas y para agentes. [`CLAUDE.md`](CLAUDE.md) las resume junto con los comandos y la arquitectura.

## Documentación

`docs/` guarda la bitácora completa del proyecto. Los documentos con fecha cuentan lo que era cierto ese día; estos son los que conviene leer primero.

| Para… | Lee |
| :--- | :--- |
| Entender el papel del Formulario y su retención | [Receptor transitorio](docs/ARQUITECTURA_RECEPTOR_TRANSITORIO.md) |
| Instalar, actualizar, respaldar o recuperar | [Procedimiento de operación](docs/REINSTALACION_LIMPIA_FORMULARIO.md) |
| Trabajar la interfaz | [Experiencia y arquitectura frontend](docs/EXPERIENCIA_PLATAFORMA_2026-12-24.md) |
| Conocer la última revisión del servicio | [Revisión del backend](docs/REVISION_BACKEND_2026-12-24.md) |
| Integrar un consumidor | [Contratos](contratos/README.md) y [ejemplos sintéticos](docs/smr-ejemplos/README.md) |
| Configurar ClaveÚnica y PISEE | [Integraciones](docs/INTEGRACIONES_UBUNTU.md) |
| Operar los archivos | [Operación multimedia](docs/OPERACION_MULTIMEDIA.md) |
| Conocer el agente de custodia | [Agente Windows](agente-custodia/README.md) |

Para saber qué versión está en servicio, pregúntale a la instalación y no a un documento: `verificar` informa su estado e `instalacion.json` registra el commit y cada actualización.

---

<p align="center">
  <img src=".github/readme/cierre.svg" alt="Las dos mitades, Formulario Público y SIGER, alrededor de una misma Comunicación." width="150" />
</p>

<p align="center">
  Este sistema existe para un momento difícil: el de alguien que decide contar.<br />
  Si vas a cambiarlo, prueba el recorrido completo desde un teléfono, con calma,<br />
  y piensa en quién podría estar al otro lado de la pantalla.
</p>

<p align="center">
  <img src=".github/readme/nexbyte.png" alt="Nexbyte" width="44" /><br />
  <strong>Nexbyte</strong> · Ingeniería de software<br />
  <sub>Hecho para la Defensoría de la Niñez de Chile · 2026</sub>
</p>
