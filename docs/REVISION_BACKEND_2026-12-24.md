# Revisión integral del backend · 24/12/2026

Rama local `fix/revision-backend-20261224`, desde `0301581`. Sin publicar, sin fusionar y sin intervenir en
producción. No cambia contratos, huellas, firmas ni migraciones Flyway.

## Defectos corregidos

| Defecto | Efecto | Corrección |
|---|---|---|
| El candado del recorrido exigía cerrarse en el hilo que lo abrió, pero la descarga no bloqueante termina en otro | Con un cliente más lento que el servidor se perdía el final del archivo y el recorrido quedaba tomado hasta reiniciar | Lectura sin dueño de hilo en `AlmacenPrivado` |
| La depuración de contadores antiabuso recorría la tabla sin índice dentro de la transacción del contador | En MySQL, ingresos simultáneos de orígenes distintos se interbloqueaban: 503 al iniciar y consulta SRCeI omitida | Una vez por ventana, fuera de la transacción y por clave |
| Un sustituto UTF-16 suelto (emoji cortado) superaba la validación | MySQL lo guardaba como `?`: comprobante emitido y comunicación ilegible, sin reposición posible | Rechazo 400 antes de custodiar y relectura del documento en la misma transacción |
| `TransactionException` sin traducir | 500 ante falta de conexiones; el navegador daba por rechazado un archivo válido | 503 con `Retry-After` |
| `RECEPTOR_NO_DISPONIBLE` agotaba los diez intentos | Unos 25 minutos de falla en SIGER (calculados con las esperas de ambos sistemas) dejaban comunicaciones íntegras en cuarentena, con reposición manual | No agota intentos; espera máxima de 5 minutos |
| Doble envío simultáneo de antecedentes | 409 en vez del comprobante ya emitido | Devuelve el mismo comprobante |
| Finalizar una carga durante el análisis de otra persona | 429 y «Carga pausada», con reanudación manual | Un análisis a la vez y hasta 8 en espera |
| Borradores vencidos sin archivos ocupaban el lote de mantenimiento | Los posteriores no se liberaban nunca | Solo se eligen recorridos con bytes pendientes |
| Un archivo dañado detenía el mantenimiento o el inicio de cargas ajenas | Capacidad retenida; 503 a otras personas | Cada elemento se aísla y se informa `INCIDENCIA_CONSERVAR` |

La operación puede consultar además la cola activa: `GET /operacion/v1/formulario-completo/entregas` y
`/entregas-pendientes` (ver [operación](ROBUSTEZ_Y_OPERACION.md)).

## Verificación

- Cada regresión nueva falla con el código de `0301581` y pasa con la corrección.
- La suite `robustez` corre también sobre MySQL 8.4; un job nuevo de la CI la repite. Varios de estos defectos no se
  reproducen en H2.
- Ensayo de extremo a extremo con los JAR reales de ambos sistemas, MySQL 8.4, TLS, enlace limitado a 10 MB/s y
  antivirus e inspector simulados:

| Escenario | `0301581` | Esta rama |
|---|---|---|
| 96 inicios simultáneos desde 12 orígenes | 51 a 58 respuestas 503 | 96 aceptados |
| 6 personas que cargan y envían a la vez | 2 terminan | 6 terminan |
| Texto con un emoji cortado | 200 y luego 503 al consultar | 400 |
| Descarga de 40 MB hacia SIGER | Completa, con excepción del servidor | Completa, sin excepciones |

La pérdida del final del archivo se reproduce en `DescargaAlmacenHttpTest`, con y sin TLS; en el ensayo de extremo a
extremo no ocurrió porque depende del momento en que se vacía el último tramo.

## Pendiente

- Ejecutar la CI remota y repetir el ensayo con ClamAV y el inspector reales antes de una entrega.
- Decisión institucional: los archivos `VALIDADO` de borradores nunca enviados conservan su cuota mientras
  `ciclo-vida.eliminacion.habilitada` siga apagada ([capacidad](CAPACIDAD_Y_RETENCION_2026-10-25.md)).
- `RECEPTOR_NO_DISPONIBLE` persistente ya no termina en cuarentena: vigilar `last_error` y la antigüedad en
  `/entregas-pendientes`.
