/**
 * Último paso de la compilación, sobre `dist/`:
 *  1. inserta la portada prerrenderizada en index.html (se ve sin esperar el JavaScript);
 *  2. da al script de arranque un nombre con hash y adelanta la fuente, para que todo `/assets/` pueda almacenarse
 *     indefinidamente en el navegador;
 *  3. escribe la variante .br de cada texto, que el servidor entrega tal cual, sin comprimir en cada solicitud.
 */
import { createHash } from 'node:crypto';
import { readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { brotliCompressSync, constants } from 'node:zlib';

const raiz = path.resolve(import.meta.dirname, '..'), dist = path.join(raiz, 'dist'), assets = path.join(dist, 'assets'), ssr = path.join(raiz, 'node_modules/.prerender');
const { portada } = await import(pathToFileURL(path.join(ssr, 'prerender.js')).href);
const html = portada();
// La CSP vigente (`style-src 'self'`) descarta atributos style del HTML: un prerender que los use se vería distinto.
if (!html.includes('Estamos aquí para escucharte') || / style="/.test(html)) throw new Error('Portada prerrenderizada inválida');

const arranque = await readFile(path.join(assets, 'arranque.js')), nombre = `arranque-${createHash('sha256').update(arranque).digest('base64url').slice(0, 8)}.js`;
await rename(path.join(assets, 'arranque.js'), path.join(assets, nombre));
const archivos = await readdir(assets), fuente = archivos.find(archivo => /^cabin-latin-wght-normal-.*\.woff2$/.test(archivo));
if (!fuente) throw new Error('Fuente principal ausente');
for (const [, referido] of html.matchAll(/(?:src|href)="\/assets\/([^"]+)"/g)) if (!archivos.includes(referido)) throw new Error(`La portada cita un archivo inexistente: ${referido}`);
const documento = (await readFile(path.join(dist, 'index.html'), 'utf8')).replace('<!--portada-->', () => html).replace('/assets/arranque.js', `/assets/${nombre}`)
  .replace('</title>', `</title>\n    <link rel="preload" as="font" type="font/woff2" crossorigin href="/assets/${fuente}" />`);
await writeFile(path.join(dist, 'index.html'), documento);

let original = 0, comprimido = 0;
for (const archivo of [path.join(dist, 'index.html'), ...archivos.map(a => path.join(assets, a))]) {
  if (!/\.(js|css|html|svg)$/.test(archivo)) continue;
  const bytes = await readFile(archivo);
  if (bytes.length < 600) continue;
  const br = brotliCompressSync(bytes, { params: { [constants.BROTLI_PARAM_QUALITY]: 11, [constants.BROTLI_PARAM_SIZE_HINT]: bytes.length } });
  await writeFile(`${archivo}.br`, br);
  original += bytes.length; comprimido += br.length;
}
await rm(ssr, { recursive: true, force: true });
console.log(`Portada prerrenderizada (${html.length} caracteres) · texto ${Math.round(original / 1024)} KB → ${Math.round(comprimido / 1024)} KB (br)`);
