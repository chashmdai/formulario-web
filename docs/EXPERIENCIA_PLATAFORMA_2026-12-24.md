# Plataforma Digital de Comunicaciones: experiencia y arquitectura frontend

Reconstrucción del 24/12/2026 (rama `feat/nueva-experiencia`). No cambia contratos, API, avisos versionados, reglas de validación ni migraciones.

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
- **«Salir rápido»** oculta la página, cierra la sesión y abre un sitio neutro. **«Terminar»**, en el comprobante, cierra la sesión en dispositivos compartidos.
- **Sesión.** Vence tras 20 minutos sin solicitudes; mientras hay actividad real en la página se consulta cada 4 minutos, para que un relato largo no la pierda.
- **Peligro inmediato.** 133 y 147 en la portada, el relato NNA y el riesgo inminente ([ChileAtiende](https://www.chileatiende.gob.cl/fichas/385)).

## Pendiente de validación institucional

- Los números 133 y 147 y su redacción; el sitio neutro de «Salir rápido» (`app/salida.ts`, hoy Google).
- Los textos nuevos de la interfaz. El aviso de privacidad adulto conserva su texto versionado.
- Prueba en teléfonos reales y con lectores de pantalla (NVDA, VoiceOver, TalkBack).

## Verificación

`npm test` (unidad e integración), `npm run test:navegador` (recorridos completos, errores, teclado, 320–1440 px, tres temas, texto al 130 %, WCAG 2.2 AA con axe) y la batería Linux del `Dockerfile`. Los guiones `scripts/qa/*.mjs` de octubre y noviembre describen la interfaz anterior y no se aplican a esta.
