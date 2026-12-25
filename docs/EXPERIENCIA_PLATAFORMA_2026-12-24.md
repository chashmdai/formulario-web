# Plataforma Digital de Comunicaciones: experiencia y arquitectura frontend

Reconstrucción del 24/12/2026 (rama `feat/nueva-experiencia`). No cambia contratos, API, avisos versionados ni migraciones. La única regla de validación nueva es el contacto adulto, descrita abajo.

## Qué hacía lenta la experiencia

| Causa | Corrección |
| :--- | :--- |
| Los archivos con hash se servían con `Cache-Control: no-store` y sin comprimir: cada pantalla volvía a bajar todo. | `/assets/**` queda `immutable, private` y se entrega en Brotli, precomprimido al compilar (`RecursosEstaticos`). HTML y API siguen `no-store`. |
| Pasar de la portada al formulario recargaba la página completa. | Navegación en la misma página; la portada adelanta el código de los formularios (salvo con ahorro de datos). |
| El formulario NNA esperaba cinco solicitudes en cadena antes de mostrar un campo. | Se puede escribir de inmediato; el recorrido se abre en segundo plano y, si falla, lo escrito se conserva. |
| Cada tecla volvía a renderizar todo el formulario. | Estado externo con suscripción por campo. |
| 180 KB de CSS en diez hojas que se corregían entre sí; cuatro archivos de Cabin. | Un sistema de tokens (48 KB en total, repartidos por vista) y Cabin variable (28 KB). |
| Nada visible hasta ejecutar el JavaScript. | Portada prerrenderizada en `index.html`, legible incluso sin JavaScript. |

## Decisiones de experiencia

- **Lenguaje visual.** El isotipo institucional está hecho de trazos de crayón que forman una ronda de niños. Ese es el material de la interfaz: las puertas de entrada son trazos, el avance colorea la ronda y al registrarse la comunicación la ronda se completa. El color pleno se limita a esos lugares; el resto es papel, tinta y el ciruela de «NIÑEZ». Tipografía: Cabin.
- **Primero el relato.** Niños, niñas y adolescentes parten contando qué pasa; sus datos vienen después. Las personas adultas parten por el motivo, y la etapa de personas involucradas aparece solo en vulneraciones.
- **Una página donde había tres diálogos.** Aviso de privacidad (texto íntegro), aceptación e identificación. La orientación previa a consultas también dejó de ser un diálogo.
- **Revisión como etapa**, con «Cambiar» por sección. Editar descarta el resumen: nunca se envía una versión anterior.
- **«Atrás» vuelve una etapa.** Con cambios sin enviar, salir pregunta primero.
- **«Terminar»**, en el comprobante, cierra la sesión en dispositivos compartidos.
- **Contacto adulto.** Se exige al menos un correo electrónico o un celular válido, en la interfaz (`adultRules.ts`) y en el servidor (`ValidacionAdultos`, 400). Lo que se escriba en el otro campo también debe ser válido. El recorrido NNA conserva sus excepciones, incluida «No tengo una forma segura de contacto».
- **Revisión legible** (`presentacion.ts`): fechas `dd-mm-aaaa`, sexo registral completo, `+56 9 1234 5678` y RUN con puntos. El comprobante PDF usa las mismas reglas. Lo que se envía y custodia no cambia de forma.
- **Sesión.** Vence tras 20 minutos sin solicitudes; mientras hay actividad real en la página se consulta cada 4 minutos, para que un relato largo no la pierda.
- **Peligro inmediato.** 133 y 147 en la portada, el relato NNA y el riesgo inminente ([ChileAtiende](https://www.chileatiende.gob.cl/fichas/385)).

## Teléfono (25/12/2026)

Niños, niñas y adolescentes entrarán sobre todo desde un celular. La composición propia del teléfono rige hasta 760 px de ancho (y acostado, hasta 950 × 480); desde ahí el escritorio y el «Sitio de escritorio» del navegador (980 px) no cambian en un solo píxel.

- **Portada.** Titular y ronda completa comparten la primera fila; las dos puertas se reconocen sin desplazarse y su acción se ve como un botón. 133 y 147 son dos botones de llamada.
- **«Salir rápido» siempre a la vista.** La cabecera acompaña la lectura. En Android la página se ajusta al teclado (`interactive-widget=resizes-content`), de modo que tampoco se pierde mientras se escribe; iOS ignora esa indicación y ahí la cabecera reaparece al cerrar el teclado.
- **Avance.** Un trazo de crayón por etapa, junto a la ronda; los ya completados se tocan para volver.
- **«Continuar» al alcance del pulgar.** «Volver» y la acción principal quedan fijos al pie; con el teclado abierto o el teléfono acostado vuelven a su lugar al final. La revisión no la fija: antes de enviar se recorre el resumen.
- **Relato.** La hoja crece con lo escrito, sin un desplazamiento dentro de otro. Tirar hacia abajo no recarga la página.
- **Diálogos.** Suben desde el borde inferior.
- **Foco.** Nada enfocado queda bajo lo fijo (WCAG 2.2, 2.4.11); Safari no respeta `scroll-padding` al tabular y `Asistente` lo corrige.

Probado en un Samsung S24 Ultra (Android 17, Chrome 159) con toques y teclado nativos y datos sintéticos.

## «Salir rápido»: qué protege y qué no

No espera a la red. En el mismo instante la página queda vacía, se interrumpen las cargas, se pide cerrar la sesión y el sitio neutro reemplaza la entrada del historial (`app/salida.ts`, `app/cierre.ts`).

| Situación | Resultado |
| :--- | :--- |
| «Atrás», también si el navegador repone la página desde memoria | Una página sin nada de lo escrito; la sesión anterior ya no abre el recorrido. |
| Carga de archivos en curso | Se interrumpe. Lo ya recibido queda sin sesión que lo abra y vence con las reglas del servidor. |
| Sin conexión, servidor caído o token aún sin cargar | La página se vacía igual. Queda una marca sin datos (`ddn:salida`) y ninguna solicitud de la plataforma se atiende en ese navegador antes de confirmar el cierre. |
| Conexión lenta | En blanco mientras carga el sitio neutro; «Atrás» en ese lapso no detiene la salida. Funciona incluso antes de que cargue la aplicación. |
| Mensaje enviado justo antes | La solicitud continúa (`keepalive`, hasta 60 KB). La persona no alcanza a ver su referencia. |
| Sesión de ClaveÚnica | La del sitio se cierra al salir. La de ClaveÚnica se cierra por su vía oficial cuando alguien vuelve a la plataforma en ese navegador: hacerlo al salir mostraría páginas institucionales y dependería de la red. |

No borra el historial anterior ni la sesión de ClaveÚnica en otros sitios del Estado. Sin conexión, la sesión del servidor sigue viva hasta que el navegador vuelva a conectarse con la plataforma o pasen 20 minutos sin uso. Con el acceso temporal activo, volver tras una salida sin confirmar puede pedir la contraseña dos veces.

## Pendiente de decisión o validación institucional

- **Contacto adulto obligatorio:** quien no tenga correo ni celular no puede enviar por esta vía. Definir qué canal se le ofrece y si el formulario debe mencionarlo.
- **Cierre de ClaveÚnica en «Salir rápido»:** aceptar que se complete al volver, o cerrar siempre de inmediato pasando por páginas institucionales.

- Los números 133 y 147 y su redacción; el sitio neutro de «Salir rápido» (`app/salida.ts`, hoy Google).
- Los textos nuevos de la interfaz. El aviso de privacidad adulto conserva su texto versionado.
- Prueba en iPhone y en teléfonos Android de gama baja, con lectores de pantalla (NVDA, VoiceOver, TalkBack) y con ClaveÚnica real.

## Verificación

`npm test` (unidad e integración), `npm run test:navegador` (recorridos completos, errores, teclado, 320–1440 px, tres temas, texto al 130 %, WCAG 2.2 AA con axe) y la batería Linux del `Dockerfile`. Los guiones `scripts/qa/*.mjs` de octubre y noviembre describen la interfaz anterior y no se aplican a esta.
