# Corpus del inspector documental (A05b, SIGER 0.9.1)

Archivos reales de herramientas de oficina con contenido **completamente sintético**: sin datos personales, con metadatos
de autor vacíos, sin nombres de impresora ni rutas. Sirven de regresión contra los falsos positivos de
`infra/media/inspector.py` (HV-02). Todos deben **admitirse**. `manifiesto.json` registra, por archivo, la aplicación
y la versión (de `docProps/app.xml`, `meta.xml` o `/Producer` del PDF), el SHA-256, el resultado esperado y lo que
ejercita. Nunca se agregan documentos reales; un archivo nuevo exige actualizar el manifiesto.

- `office-*`: Microsoft Office, entregados por el responsable y revisados por Claude Padre; se copiaron sin modificarlos.
- `libreoffice-*`: LibreOffice 24.2.7.2 (paquetes `libreoffice-writer-nogui` y `libreoffice-calc-nogui` de Ubuntu
  24.04, en un contenedor volátil) desde un texto plano OpenDocument sintético (`.fodt` y `.fods`).
- `chromium-pagina.pdf`: `chromium --headless --print-to-pdf` de una página HTML sintética.
- `ghostscript-pagina.pdf`: `gs -sDEVICE=pdfwrite` de un PostScript sintético.

Los casos que cubren cada regla, positivos (`ok-*`) y negativos (`no-*`), los genera
`scripts/qa/generar-corpus-inspector.py` y no se versionan. Desde SIGER 0.9.2 (BF1, HF-01) incluyen el tipo efectivo
OPC de la parte principal: `ok-xlsx-default` y `ok-xlsx-default-mayusculas` (tipo declarado solo por `Default`) y los
negativos `no-xlsx-default-macroenabled`, `no-xlsx-override-macroenabled`, `no-xlsx-sin-tipo`,
`no-xlsx-default-generico`, `no-xlsx-override-generico` (un `Override` genérico prevalece sobre un `Default` correcto),
`no-xlsx-default-duplicado` y `no-xlsx-override-duplicado`.

**Limitación registrada (BF1):** el falso positivo HF-01 apareció en F-0.9.1 con un XLSX real que declaraba el tipo
solo por `Default`. Ese archivo no se versiona (es un documento real) ni se reprodujo con una herramienta de oficina
disponible en el LAB: el positivo de esa forma sale **solo del generador** (`ok-xlsx-default`). Si se obtiene un archivo
sintético de una herramienta real con esa forma, se agrega aquí con su entrada en `manifiesto.json`.

## Cómo se prueba (Linux con Docker y BuildKit; contenedores volátiles)

```bash
docker build -t inspector-prueba:local infra/media
mkdir -p /tmp/ipc /tmp/generados && chmod 0777 /tmp/ipc
# Generador, dentro de la imagen (usa qpdf para los PDF cifrados)
docker run --rm --network none --user 1000:1000 --read-only --tmpfs /tmp --entrypoint python3 \
  -v "$PWD/scripts/qa/generar-corpus-inspector.py:/qa/g.py:ro" -v /tmp/generados:/out inspector-prueba:local /qa/g.py /out
# Inspector con las restricciones de infra/ubuntu/compose.yml
docker run -d --rm --name inspector-prueba --user 1000:1000 --network none --read-only --cap-drop ALL \
  --security-opt no-new-privileges:true --memory 768m --cpus 1 --pids-limit 32 \
  --tmpfs /scratch:size=192m,uid=1000,gid=1000,mode=0700 --tmpfs /tmp:size=8m,mode=1777 -v /tmp/ipc:/ipc inspector-prueba:local
python3 scripts/qa/probar-inspector-admision.py --socket /tmp/ipc/inspector.sock \
  --corpus scripts/qa/fixtures/inspector --generados /tmp/generados
# Traza: cada negativo debe rechazarlo la regla indicada, dentro del aislamiento real (Landlock y seccomp)
docker run --rm --user 1000:1000 --network none --read-only --cap-drop ALL --security-opt no-new-privileges:true \
  --tmpfs /scratch:size=192m,uid=1000,gid=1000,mode=0700 --tmpfs /tmp:size=8m,mode=1777 --entrypoint python3 \
  -v "$PWD/scripts/qa/probar-inspector-admision.py:/opt/qa/probar-inspector-admision.py:ro" -v /tmp/generados:/gen:ro \
  inspector-prueba:local /opt/qa/probar-inspector-admision.py --traza /gen
docker rm -f inspector-prueba
```

La prueba requiere el inspector real con su aislamiento; por eso no corre en la CI. El antivirus no interviene: se prueba
solo el inspector.
