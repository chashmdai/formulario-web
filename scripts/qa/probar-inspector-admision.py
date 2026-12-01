#!/usr/bin/env python3
"""Prueba de admisión documental contra el inspector real (A05b, SIGER 0.9.1). Ver scripts/qa/fixtures/inspector/LEEME.md.

Modo socket (en el anfitrión, con el contenedor del inspector en marcha):
  probar-inspector-admision.py --socket <ipc>/inspector.sock --corpus scripts/qa/fixtures/inspector --generados <salida> \
    [--evidencia <archivo.json>]
  Envía cada archivo por el protocolo del servicio y exige el resultado esperado: el corpus versionado según
  manifiesto.json (con su SHA-256) y los casos del generador según esperado.json (ok-* admitidos, no-* rechazados y,
  si se indica, la vista). Sale con 1 si algún caso no coincide.

Modo traza (dentro de la imagen del inspector, con el script montado bajo /opt, que el aislamiento puede leer):
  python3 /opt/qa/probar-inspector-admision.py --traza <salida>
  Ejecuta cada negativo con /opt/sandbox y /opt/inspector.py, como el servicio, y exige que lo rechace la línea del
  inspector que indica `control` (y el tipo de error esperado), no otro control ni un error de documento malformado.
"""
import hashlib, importlib.util, json, shutil, socket, subprocess, sys, tempfile, traceback
from pathlib import Path


def inspect_socket(path, socketpath):
    with socket.socket(socket.AF_UNIX) as s:
        s.settimeout(120); s.connect(socketpath)
        s.sendall(json.dumps({'extension': path.suffix[1:], 'tamanio': path.stat().st_size}).encode() + b'\n')
        with path.open('rb') as f:
            while block := f.read(65536): s.sendall(block)
        data = bytearray()
        while not data.endswith(b'\n'):
            block = s.recv(65536)
            if not block: break
            data.extend(block); assert len(data) < 4 * 1024 * 1024
        return json.loads(data)


def socket_mode(socketpath, corpus, generated, evidence):
    results, failures = [], 0
    manifest = json.loads((corpus / 'manifiesto.json').read_text(encoding='utf-8')) if corpus else {}
    expected = json.loads((generated / 'esperado.json').read_text(encoding='utf-8')) if generated else {}
    cases = [(corpus / name, spec, 'corpus') for name, spec in sorted(manifest.items())]
    cases += [(generated / name, spec, 'generado') for name, spec in sorted(expected.items())]
    for path, spec, origin in cases:
        digest = hashlib.sha256(path.read_bytes()).hexdigest()
        if origin == 'corpus' and digest != spec['sha256']:
            print('HUELLA DISTINTA', path.name); failures += 1; continue
        answer = inspect_socket(path, socketpath)
        admitted = 'error' not in answer
        ok = admitted == (spec['esperado'] == 'ADMITIDO') and (not spec.get('vista') or answer.get('vista') == spec['vista'])
        failures += not ok
        results.append({'archivo': path.name, 'origen': origin, 'esperado': spec['esperado'], 'admitido': admitted,
                        'vista': answer.get('vista'), 'conforme': ok, 'sha256': digest, 'tamanio': path.stat().st_size})
        print(('OK    ' if ok else 'FALLA ') + path.name + ': ' + ('ADMITIDO' if admitted else 'RECHAZADO') + (f" ({answer.get('vista')})" if admitted else ''))
    if evidence: Path(evidence).write_text(json.dumps(results, indent=1, ensure_ascii=False) + '\n', encoding='utf-8')
    print(f'{len(results)} casos, {failures} fallas.')
    return 1 if failures else 0


def one(job, ext):
    """Dentro del aislamiento: informa qué línea del inspector rechazó el archivo."""
    spec = importlib.util.spec_from_file_location('inspector', '/opt/inspector.py')
    module = importlib.util.module_from_spec(spec); spec.loader.exec_module(module)
    try:
        module.inspect(Path(job), ext); print(json.dumps({'rechazo': None}))
    except Exception as error:
        frames = [f for f in traceback.extract_tb(error.__traceback__) if f.filename == '/opt/inspector.py']
        print(json.dumps({'rechazo': type(error).__name__, 'linea': frames[-1].lineno, 'texto': frames[-1].line}))


def trace_mode(generated):
    expected = json.loads((generated / 'esperado.json').read_text(encoding='utf-8'))
    failures = 0
    for name, spec in sorted(expected.items()):
        if spec['esperado'] != 'RECHAZADO': continue
        with tempfile.TemporaryDirectory(dir='/scratch') as directory:
            shutil.copyfile(generated / name, Path(directory) / 'input')
            run = subprocess.run(['/opt/sandbox', directory, 'python3', '/opt/qa/probar-inspector-admision.py', '--uno', directory, name.rsplit('.', 1)[1]],
                                 capture_output=True, timeout=60, env={'PATH': '/usr/bin:/bin', 'LANG': 'C.UTF-8', 'TMPDIR': directory, 'PYTHONDONTWRITEBYTECODE': '1'})
        try: result = json.loads(run.stdout.decode().strip().splitlines()[-1])
        except (IndexError, ValueError): result = {'rechazo': 'SIN_RESPUESTA', 'texto': run.stderr.decode()[-200:]}
        ok = result.get('rechazo') == spec['error'] and spec['control'] in (result.get('texto') or '')
        failures += not ok
        print(('OK    ' if ok else 'FALLA ') + f"{name}: {result.get('rechazo')} en la línea {result.get('linea')}" + ('' if ok else f" (se esperaba {spec['control']!r})"))
    print(f'Traza: {failures} fallas.')
    return 1 if failures else 0


if __name__ == '__main__':
    args = sys.argv[1:]
    if args[:1] == ['--uno']: one(args[1], args[2]); sys.exit(0)
    if args[:1] == ['--traza']: sys.exit(trace_mode(Path(args[1])))
    options = dict(zip(args[::2], args[1::2]))
    sys.exit(socket_mode(options['--socket'], Path(options['--corpus']) if '--corpus' in options else None,
                         Path(options['--generados']) if '--generados' in options else None, options.get('--evidencia')))
