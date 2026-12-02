#!/usr/bin/env python3
"""LAB de punta a punta de la reinstalación limpia (scripts/formulario/formulario.py).

Escenario `migracion` (por defecto): emula la instalación anterior con su Compose histórico
(infra/ubuntu/compose.yml + compose.production.yml + un overlay de CA de origen), la versión anterior de la
aplicación (esquema V12), identidad PISEE, contraseña temporal activa y datos sintéticos. Después ejecuta
plan, respaldo verificado, ensayo de restauración, bloqueo de doble nodo PISEE, transición,
reversión, protección contra pérdida de datos y actualización.

Escenario `actualizacion` (A08a de SIGER 0.9.1): parte del estado de producción (/srv/formulario creada por
`transicion`, app e inspector REAL de la versión anterior, Flyway V13, identidad PISEE simulada, entregas y adjuntos
sintéticos) y ejecuta `actualizar` desde un paquete de release DDN_RELEASE_V2: falla inyectada después de migrar, la
misma con las imágenes anteriores borradas, actualización correcta, corpus del inspector desplegado, restauración
aislada del respaldo previo con las imágenes candidatas y respaldo automático (retención, verificación fallida,
espacio insuficiente, concurrencia y archivos ajenos). Las fallas se inyectan con infra/formulario/lab/bin (inertes
sin LAB_INYECCION y la marca /run/ddn-lab-herramientas, que solo monta este LAB). El estado inicial (imágenes y Flyway)
es un parámetro: por defecto el de A08 (6f886eb, V13); BF1 de SIGER 0.9.2 parte de las imágenes del paquete en
producción (siger-v0.9.1, V14). Paso i (BF1): cambios autorizados (rotación de la contraseña temporal, deriva previa,
actualizar con un cambio abierto, encendido de los antecedentes sin ClaveÚnica aprobada y su reversión según §12, y
restauración de un respaldo con cambios cerrados).

Solo recursos propios `ddn-lab-*` / `formulario-lab*`; nunca /srv ni contenedores ajenos.

  python3 scripts/qa/lab_migracion.py --trabajo ~/.cache/fq/labmig --jar-anterior <jar V12> --imagen-app <imagen>
  python3 scripts/qa/lab_migracion.py --escenario actualizacion --trabajo <dir> --jar-anterior <jar V12> \
    --paquete <release-sha12> --imagen-app-anterior <app anterior> --imagen-inspector-anterior <inspector anterior> \
    [--flyway-inicial 14] [--pasos b,c,d,e,f,g,h,i]
"""
import argparse
import hashlib
import html.parser
import http.client
import json
import os
from pathlib import Path
import re
import secrets
import shlex
import socket
import ssl
import subprocess
import sys
import time

REPO = Path(__file__).resolve().parents[2]
TOOL = REPO / 'scripts/formulario/formulario.py'
TOOLS = 'ddn-simulacro-herramientas:local'
STUB_IMAGE = 'python:3.12-slim'
RUNTIME = 'eclipse-temurin:25-jre@sha256:ecdc0adb37bde1a281c4d245a3cd535004b1fc8322d560f5b09463b248c81df0'
HOST = 'formulario-lab.formulario.gob.cl'
LEGADO = 'ddn-lab-legado'
IGN = ['--ignorar-montaje', '/lab/stub.py']
LAB_BIN = REPO / 'infra/formulario/lab/bin'
PATH_LAB = '/lab/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin'

SIN_SYSTEMD = ['--sin-systemd']  # el contenedor de herramientas no tiene systemctl


def sh(args, check=True, input=None):
    r = subprocess.run(args, input=input, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    if check and r.returncode:
        raise SystemExit(f'FALLO {args[:4]}: {r.stderr.decode()[-1500:]}{r.stdout.decode()[-1500:]}')
    return r


class Lab:
    def __init__(self, work, jar, image):
        self.w = Path(work).absolute()
        self.jar, self.image = Path(jar).absolute(), image
        self.legado = self.w / 'srv/ddn-formulario-produccion'
        self.env = {'LAB_STUB_IMAGE': STUB_IMAGE, 'LAB_STUB': str(REPO / 'infra/formulario/lab/stub.py')}
        self.resultado = {}

    montajes = ()   # montajes adicionales del contenedor de herramientas (paquete, envoltorios y marca)
    envoltorios = False

    def root_cmd(self, command, env_extra=None, opciones=()):
        """Comando como root en el contenedor de herramientas (rutas idénticas al anfitrión)."""
        valores = {**self.env, **(env_extra or {})}
        if self.envoltorios:
            valores['PATH'] = PATH_LAB
        env = sum((['-e', f'{k}={v}'] for k, v in valores.items()), [])
        # Red del anfitrión: las sondas de `verificar --validacion` usan 127.0.0.1:<puerto publicado>.
        return ['docker', 'run', '--rm', '--network', 'host', '--user', '0:0', *env, '-v', '/var/run/docker.sock:/var/run/docker.sock',
                '-v', f'{REPO}:{REPO}:ro', '-v', f'{self.w}:{self.w}', *self.montajes, *opciones, '--workdir', str(self.w),
                '--entrypoint', 'sh', TOOLS, '-ec', command]

    def root(self, command, check=True, env_extra=None, opciones=()):
        return sh(self.root_cmd(command, env_extra, opciones), check=check)

    def tool(self, *args, check=True, herramienta=TOOL, env_extra=None, opciones=()):
        r = self.root('python3 ' + shlex.quote(str(herramienta)) + ' ' + ' '.join(shlex.quote(str(a)) for a in args),
                      check=False, env_extra=env_extra, opciones=opciones)
        salida = r.stdout.decode() or r.stderr.decode()
        if check and r.returncode:
            raise SystemExit(f'formulario.py {args[0]} falló: {r.stderr.decode()[-3000:]}')
        try:
            return r.returncode, json.loads(salida)
        except json.JSONDecodeError:
            return r.returncode, {'salida': salida[-2000:]}

    # ------------------------------------------------------------------ origen emulado
    def preparar_legado(self, port):
        self.port = port
        self.root(f'mkdir -p {self.w}/srv && python3 {REPO}/scripts/ubuntu/preparar.py {self.legado} '
                  f'--commit {"0" * 40} --sin-claveunica --sin-confianza-ack --hostname {HOST} '
                  f'--project {LEGADO} --port {port} >/dev/null')
        password = secrets.token_urlsafe(32)
        salt = secrets.token_bytes(16)
        encoded = 'pbkdf2-v5_8:' + (salt + hashlib.pbkdf2_hmac('sha256', password.encode(), salt, 310000, 32)).hex()
        (self.w / 'password').write_text(password)
        L = self.legado
        props = ('formulario.acceso-temporal.habilitado=true\n'
                 'formulario.acceso-temporal.expira=2027-06-30T00:00:00-04:00[America/Santiago]\n')
        compose_env = '\n'.join([
            f'COMPOSE_PROJECT_NAME={LEGADO}', f'FORM_PRIVATE_DIR={L}', f'FORM_HOSTNAME={HOST}',
            f'FORM_HTTPS_PORT={port}', f'FORM_SOURCE_REVISION={"0" * 40}', 'FORM_IMAGE=ddn-lab-anterior:local',
            'MYSQL_IMAGE=mysql:8.4.11', 'PROXY_IMAGE=formulario-proxy:ci-local', f'INSPECTOR_IMAGE={STUB_IMAGE}',
            f'ANTIVIRUS_IMAGE={STUB_IMAGE}', f'PISEE_IMAGE={STUB_IMAGE}', f'PISEE_PRIVATE_DIR={L}/pisee',
            f'PISEE_NODE_CONFIG={L}/pisee/config-produccion.json', f'PISEE_STATE_DIR={L}/pisee/state',
            'PISEE_SUBNET=10.203.74.0/29', 'PISEE_NODE_IPV4=10.203.74.2', 'PISEE_BACKEND_IPV4=10.203.74.3',
            'FORM_TRUSTED_PROXIES=127.0.0.1/32', 'FORM_HEALTH_PATH=/acceso-temporal/salud', f'LAB_STUB_IMAGE={STUB_IMAGE}', f'LAB_STUB={self.env["LAB_STUB"]}', ''])
        # Como en DDN-UBUNTU: server.crt del proxy lo emite una CA de ORIGEN distinta de la CA interna (ca.crt,
        # confianza hacia app) y con el MISMO CN; el overlay real solo cambia el healthcheck del proxy (sin montajes).
        overlay_ca = ('services:\n  proxy:\n    healthcheck:\n      test: ["CMD-SHELL", "curl --fail --silent --cacert '
                      '/run/pki/origin-ca.crt --output /dev/null https://$$FORM_HOSTNAME:8443${FORM_HEALTH_PATH:-/api/session}"]\n')
        origin_ext = ('basicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature,keyEncipherment\n'
                      f'extendedKeyUsage=serverAuth\nsubjectAltName=DNS:{HOST},DNS:localhost\n')
        files = {
            'acceso-temporal.pw': password, 'acceso-temporal.hash': encoded, 'props': props,
            'compose.env': compose_env, 'origin.yml': overlay_ca, 'origin.ext': origin_ext,
            'pisee.json': json.dumps({'servidores': {'interno': {'seguridad': {'ipPermitidas': ['127.0.0.1', '10.203.74.3']}}},
                                      'log': {'nivel': 'error', 'ruta': '/dev/null'}, 'credencialSintetica': 'LAB'}),
            'installation.json': json.dumps({'project': LEGADO, 'hostname': HOST, 'port': port, 'backendIp': '10.203.74.3'}),
        }
        staging = self.w / 'staging'
        staging.mkdir(exist_ok=True)
        for name, value in files.items():
            (staging / name).write_text(value)
        self.root(f'''set -e; L={L}; S={staging}
cd $L
install -m 0400 -o 0 -g 0 $S/acceso-temporal.pw secrets/acceso-temporal-password
install -m 0400 -o 1000 -g 1000 $S/acceso-temporal.hash keys/acceso-temporal-password.hash
printf '{{"authorized":false}}' > keys/acceso-temporal-apertura.json; chown 1000:1000 keys/acceso-temporal-apertura.json; chmod 0400 keys/acceso-temporal-apertura.json
chmod 0600 config/application.properties
sed -i '/^formulario.acceso-temporal.habilitado=/d;/^formulario.acceso-temporal.expira=/d' config/application.properties
cat $S/props >> config/application.properties; chmod 0400 config/application.properties
printf 'SINTETICO-CU-ID' > cu/siger.claveunica.client-id; printf 'SINTETICO-CU-SECRETO-0123456789abcdef0123456789' > cu/siger.claveunica.client-secret
chown 1000:1000 cu/*; chmod 0400 cu/*
mkdir -p pisee/runtime/certsX509-institucional pisee/runtime/assets pisee/runtime/conversiones pisee/state
openssl req -x509 -newkey rsa:2048 -nodes -days 30 -subj /CN=PISEE-LAB -keyout /tmp/k.pem -out pisee/runtime/certsX509-institucional/public.pem 2>/dev/null
head -c 2048 /dev/urandom > pisee/runtime/NodoV2; echo '{{}}' > pisee/runtime/assets/a.json; echo '{{}}' > pisee/runtime/conversiones/c.json
echo '{{"estado":"sintetico"}}' > pisee/state/estado.json
install -m 0400 $S/pisee.json pisee/config-produccion.json
chown -R 1000:1000 pisee
openssl req -x509 -newkey rsa:2048 -nodes -days 30 -subj '/CN=Formulario Origin CA privada' -keyout /tmp/o.pem -out pki/proxy/origin-ca.crt -addext basicConstraints=critical,CA:TRUE -addext keyUsage=critical,keyCertSign,cRLSign 2>/dev/null
openssl req -new -key pki/proxy/server.key -subj /CN={HOST} -out /tmp/o.csr 2>/dev/null
openssl x509 -req -sha256 -days 30 -in /tmp/o.csr -CA pki/proxy/origin-ca.crt -CAkey /tmp/o.pem -set_serial 1 -extfile $S/origin.ext -out pki/proxy/server.crt 2>/dev/null; rm -f /tmp/o.pem /tmp/o.csr
if openssl verify -CAfile pki/proxy/ca.crt pki/proxy/server.crt >/dev/null 2>&1; then echo 'LAB: ca.crt no debe verificar server.crt' >&2; exit 1; fi
openssl verify -CAfile pki/proxy/origin-ca.crt pki/proxy/server.crt >/dev/null
chown 1000:1000 pki/proxy/origin-ca.crt pki/proxy/server.crt; chmod 0664 pki/proxy/origin-ca.crt; chmod 0400 pki/proxy/server.crt
mkdir -p authorization store/objects store/chunks store/incoming store/derived; echo '{{"aprobacion":"sintetica"}}' > authorization/signing-status.json
for i in 1 2 3; do head -c 65536 /dev/urandom > store/objects/$(cat /proc/sys/kernel/random/uuid); done; chown -R 1000:1000 store; chmod 0700 store/*
install -m 0400 $S/compose.env compose.env; install -m 0400 $S/origin.yml compose.origin-ca.yml; install -m 0400 $S/installation.json installation.json
mkdir -p release software; echo historico > release/LEEME; echo binario > software/manifest.json
cp pki/proxy/origin-ca.crt {self.w}/ca.pem; chmod 0644 {self.w}/ca.pem''')
        # Imagen ANTERIOR: JAR del commit desplegado (V12) con la sonda de salud de la imagen actual.
        ctx = self.w / 'imagen-anterior'
        ctx.mkdir(exist_ok=True)
        (ctx / 'anterior.jar').write_bytes(self.jar.read_bytes())
        (ctx / 'Dockerfile').write_text(
            f'FROM {self.image} AS nuevo\nFROM {RUNTIME}\nWORKDIR /app\n'
            'COPY --from=nuevo --chown=1000:1000 /app/healthcheck /app/healthcheck\n'
            'COPY --chown=1000:1000 anterior.jar /app/formulario.jar\nUSER 1000:1000\n'
            'ENTRYPOINT ["java", "-jar", "/app/formulario.jar"]\n')
        sh(['docker', 'build', '-q', '-t', 'ddn-lab-anterior:local', str(ctx)])
        self.compose_legado('up', '-d', '--wait', '--wait-timeout', '300', 'mysql')
        self.compose_legado('--profile', 'migracion', 'run', '--rm', 'migrar')
        self.compose_legado('up', '-d', '--wait', '--wait-timeout', '400')
        now = int(time.time() * 1000)
        rows = ','.join(f"(UUID(),REPEAT('0',64),'ADULTO','LAB',FALSE,'{s}',0,{now},{now + 3600000})"
                        for s in ['BORRADOR', 'CANCELADO', 'RECIBIDO'])
        self.sql_legado('INSERT INTO citizen_journey(id,owner_session,kind,notice_version,accepted_channel,state,'
                        f'query_count,created_ms,expires_ms) VALUES {rows}')
        self.sql_legado("INSERT INTO public_delivery(id,owner_run,request_hash,body,state,created_ms,next_attempt_ms,attempts,"
                        f"lease_until_ms) VALUES (UUID(),'0','{'0' * 64}','{{}}','CONFIRMADA',{now},{now},0,0)")
        # Controles CAS tal como estén: la app rechaza controles abiertos sin autorización de recepción.

    def compose_legado(self, *args):
        L = self.legado
        files = [REPO / 'infra/ubuntu/compose.yml', REPO / 'infra/ubuntu/compose.production.yml',
                 L / 'compose.origin-ca.yml', REPO / 'infra/formulario/lab/legado.lab.yml']
        cmd = ['docker', 'compose', '-p', LEGADO, '--env-file', str(L / 'compose.env')]
        for f in files:
            cmd += ['-f', str(f)]
        return self.root(' '.join(shlex.quote(str(c)) for c in [*cmd, *args]))

    def sql_legado(self, q):
        return self.root(f'docker exec $(docker ps -q --filter label=com.docker.compose.project={LEGADO} '
                         f'--filter label=com.docker.compose.service=mysql) mysql --defaults-extra-file=/run/secrets/root.cnf '
                         f'--batch --skip-column-names formulario_publico -e {shlex.quote(q)}').stdout.decode().strip()

    def huella_legado(self):
        """Huella del árbol anterior (excluye estado mutable del acceso temporal y del nodo)."""
        out = self.root(f'cd {self.legado} && find . -type f ! -path "./acceso-temporal/*" ! -path "./pisee/state/*" '
                        '-exec sha256sum {} + | sort | sha256sum').stdout.decode()
        return out.split()[0]

    # ------------------------------------------------------------------ comprobaciones HTTP
    def acceso_temporal(self, port, password):
        ctx = ssl.create_default_context(cafile=str(self.w / 'ca.pem'))
        cookies = {}

        def request(method, path, body=None, headers=None):
            conn = http.client.HTTPSConnection(HOST, port, context=ctx, timeout=20)
            conn.sock = ctx.wrap_socket(socket.create_connection(('127.0.0.1', port), timeout=20), server_hostname=HOST)
            h = dict(headers or {})
            if cookies:
                h['Cookie'] = '; '.join(f'{k}={v}' for k, v in cookies.items())
            conn.request(method, path, body, h)
            r = conn.getresponse()
            data = r.read()
            for k, v in r.getheaders():
                if k.lower() == 'set-cookie':
                    name, value = v.split(';', 1)[0].split('=', 1)
                    cookies[name] = value
            conn.close()
            return r.status, data

        class Form(html.parser.HTMLParser):
            token = None

            def handle_starttag(self, tag, attrs):
                a = dict(attrs)
                if tag == 'input' and a.get('name') == '_csrf':
                    self.token = a.get('value')
        status, body = request('GET', '/acceso-temporal')
        if status != 200:
            return status
        form = Form()
        form.feed(body.decode())
        data = f'_csrf={form.token}&password={password}'
        status, _ = request('POST', '/acceso-temporal', data, {'Content-Type': 'application/x-www-form-urlencoded'})
        return status

    def esperar_puerto(self, port, timeout=120):
        fin = time.time() + timeout
        while time.time() < fin:
            try:
                socket.create_connection(('127.0.0.1', port), timeout=2).close()
                return
            except OSError:
                time.sleep(2)
        raise SystemExit(f'Puerto {port} no disponible')

    # ------------------------------------------------------------------ limpieza propia
    def limpiar(self):
        for proyecto in [LEGADO, 'formulario-lab', 'formulario-lab-ensayo', 'formulario-lab-2', 'formulario-lab-act']:
            self.root(f'ids=$(docker ps -aq --filter label=com.docker.compose.project={proyecto}); '
                      f'[ -z "$ids" ] || docker rm -f $ids >/dev/null; '
                      f'for v in $(docker volume ls -q --filter label=com.docker.compose.project={proyecto}); do docker volume rm $v >/dev/null; done; '
                      f'for n in $(docker network ls -q --filter label=com.docker.compose.project={proyecto}); do docker network rm $n >/dev/null; done',
                      check=False)
        self.root(f'rm -rf {self.w}/srv {self.w}/staging {self.w}/respaldos {self.w}/estado-* {self.w}/generados', check=False)


# ============================================================================ escenario `actualizacion` (A08a)
ACT, ENSAYO = 'formulario-lab', 'formulario-lab-ensayo'
REDES = ('datos', 'inspeccion', 'salida', 'pisee_privada', 'pisee_salida')  # redes de infra/formulario/compose.yml (§10.4)


def host(args, check=True):
    return sh(args, check=check).stdout.decode().strip()


def contenedor(proyecto, svc):
    ids = host(['docker', 'ps', '-aq', '--filter', f'label=com.docker.compose.project={proyecto}',
                '--filter', f'label=com.docker.compose.service={svc}']).split()
    return json.loads(host(['docker', 'inspect', ids[0]]))[0] if ids else None


def error_de(r):
    texto = r.get('error') or r.get('salida') or ''
    return texto if isinstance(texto, str) else json.dumps(texto)


def informe_de(error, prefijo):
    """JSON del informe embebido en el mensaje de `actualizar` ('<prefijo>: {...}')."""
    i = error.find(prefijo)
    return json.loads(error[i + len(prefijo):]) if i >= 0 else {}


def escenario_actualizacion(a):
    paquete = Path(a.paquete).absolute()
    herramienta_paquete = Path(a.herramienta_paquete or a.paquete).absolute()
    manifiesto = json.loads((paquete / 'manifiesto.json').read_text())
    assert manifiesto['schema'] == 'DDN_RELEASE_V2', manifiesto['schema']
    FINAL = str(manifiesto['flywayMaxima'])
    pasos = set(a.pasos.split(','))
    lab = Lab(a.trabajo, a.jar_anterior, a.imagen_app_anterior)
    lab.w.mkdir(parents=True, exist_ok=True)
    marca = lab.w / 'marca-herramientas'
    marca.write_text('contenedor de herramientas del LAB\n')
    lab.montajes = ('-v', f'{paquete}:{paquete}:ro', '-v', f'{herramienta_paquete}:{herramienta_paquete}:ro',
                    '-v', f'{LAB_BIN}:/lab/bin:ro', '-v', f'{marca}:/run/ddn-lab-herramientas:ro')
    lab.envoltorios = True  # siempre en el PATH: sin LAB_INYECCION son inertes (evidencia de cada paso normal)
    lab.env['LAB_STUB_IMAGE'] = STUB_IMAGE
    sh(['docker', 'pull', '-q', STUB_IMAGE])
    lab.limpiar()
    R = {'checks': {}, 'manifiesto': manifiesto}
    C = R['checks']
    P, V, P2, V2 = 39443, 39444, 39445, 39446
    raiz = lab.w / 'srv/formulario'
    ensayo = lab.w / 'srv/formulario-ensayo'
    automaticos = lab.w / 'srv/formulario-respaldos-automaticos'
    respaldos = lab.w / 'respaldos'
    clave = lab.w / 'clave'
    clave.write_text(secrets.token_urlsafe(48))
    clave.chmod(0o600)
    overlay = REPO / 'infra/formulario/lab/compose.lab.actualizacion.yml'
    del_paquete = herramienta_paquete / 'fuente/scripts/formulario/formulario.py'
    instalada = raiz / 'bin/formulario.py'

    def actualizar(env_extra=None):
        return lab.tool('actualizar', '--raiz', raiz, '--clave', clave, '--respaldos', respaldos, check=False,
                        herramienta=del_paquete, env_extra=env_extra)

    def sql(q, proyecto=ACT):
        return lab.root(f'docker exec $(docker ps -q --filter label=com.docker.compose.project={proyecto} '
                        f'--filter label=com.docker.compose.service=mysql) mysql --defaults-extra-file=/run/secrets/root.cnf '
                        f'--batch --skip-column-names formulario_publico -e {shlex.quote(q)}').stdout.decode().strip()

    def leer(path):
        return lab.root(f'cat {shlex.quote(str(path))}').stdout.decode()

    def estado():
        e = {'imagenes': {}, 'salud': {}}
        for svc in ['mysql', 'antivirus', 'inspector', 'pisee', 'app', 'proxy']:
            c = contenedor(ACT, svc)
            e['imagenes'][svc] = c and c['Image']
            e['salud'][svc] = c and (c['State'].get('Health') or {}).get('Status', 'running' if c['State']['Running'] else 'detenido')
        e['iniciadoApp'] = contenedor(ACT, 'app')['State']['StartedAt']
        tablas = sql("SELECT table_name FROM information_schema.tables WHERE table_schema='formulario_publico' "
                     "AND table_type='BASE TABLE' AND table_name<>'flyway_schema_history' ORDER BY table_name").split()
        e['conteos'] = {t: int(sql(f'SELECT COUNT(*) FROM `{t}`')) for t in tablas}
        e['flyway'] = sql('SELECT version FROM flyway_schema_history WHERE success=1 ORDER BY installed_rank DESC LIMIT 1')
        e['arboles'] = {d: lab.root(f'cd {raiz} && find {d} -type f -exec sha256sum {{}} + | sort | sha256sum').stdout.decode().split()[0]
                        for d in ['keys', 'pki', 'config', 'secrets', 'cu']}
        e['pisee'] = lab.root(f'sha256sum {raiz}/pisee/runtime/certsX509-institucional/public.pem').stdout.decode().split()[0]
        e['env'] = leer(raiz / 'formulario.env')
        e['inspectorPy'] = host(['docker', 'exec', contenedor(ACT, 'inspector')['Id'], 'sha256sum', '/opt/inspector.py']).split()[0]
        return e

    def sanos(e):
        return all(v == 'healthy' for v in e['salud'].values())

    def verificar_ok():
        _, v = lab.tool('verificar', '--raiz', raiz, check=False)
        return v.get('ok') is True, v

    def env_dict(texto):
        return dict(l.split('=', 1) for l in texto.splitlines() if '=' in l)

    def redes_ensayo():
        return sorted(host(['docker', 'network', 'ls', '--format', '{{.Name}}', '--filter',
                            f'label=com.docker.compose.project={ENSAYO}']).split())

    def limpiar_ensayo():
        """Borrado de solo los recursos del ensayo con los comandos de §10.4 (redes nombradas, nunca down -v) y
        comprobación de que no queda ningún contenedor, volumen ni red del proyecto."""
        lab.tool('detener', '--raiz', ensayo, check=False)
        lab.root(f'docker compose -p {ENSAYO} down; docker volume rm {ENSAYO}_mysql-data', check=False)
        R.setdefault('redesTrasDown', []).append(redes_ensayo())  # dato: lo que `down` sin -f dejó
        lab.root('docker network rm ' + ' '.join(f'{ENSAYO}_{r}' for r in REDES) + ' 2>&1 | grep -v "No such network" || true; '
                 f'rm -rf {ensayo} {lab.w}/srv/.formulario-ensayo.bloqueo', check=False)
        restos = [host(['docker', 'ps', '-aq', '--filter', f'label=com.docker.compose.project={ENSAYO}']),
                  host(['docker', 'volume', 'ls', '-q', '--filter', f'label=com.docker.compose.project={ENSAYO}']),
                  host(['docker', 'network', 'ls', '-q', '--filter', f'label=com.docker.compose.project={ENSAYO}']),
                  host(['docker', 'network', 'ls', '-q', '--filter', f'name={ENSAYO}_'])]
        return restos == ['', '', '', ''] and not ensayo.exists()

    try:
        # a) Estado inicial que emula producción: origen anterior -> transición a /srv/formulario con app e
        #    inspector REAL de la versión anterior (Flyway V13), identidad PISEE simulada y datos sintéticos.
        lab.preparar_legado(P)
        lab.esperar_puerto(P)
        lab.root(f'mkdir -p {respaldos}')
        _, R['transicion'] = lab.tool('transicion', '--legado', lab.legado, '--clave', clave, '--respaldos', respaldos,
                                      '--raiz', raiz, '--proyecto', ACT, '--puerto', P, '--puerto-validacion', V,
                                      '--imagen-app', a.imagen_app_anterior, '--imagen-inspector', a.imagen_inspector_anterior,
                                      '--overlay', overlay, *IGN, *SIN_SYSTEMD)
        now = int(time.time() * 1000)
        dias = 30 * 86400000
        j1, j2 = secrets.token_hex(4), secrets.token_hex(4)
        sql('INSERT INTO citizen_journey(id,owner_session,kind,notice_version,accepted_channel,state,query_count,created_ms,'
            f"expires_ms) VALUES ('{j1}-0000-4000-8000-000000000001',REPEAT('0',64),'ADULTO','LAB',FALSE,'RECIBIDO',0,{now},{now + dias}),"
            f"('{j2}-0000-4000-8000-000000000002',REPEAT('0',64),'NNA','LAB',FALSE,'RECIBIDO',0,{now},{now + dias})")
        sql('INSERT INTO citizen_submission(id,journey_id,owner_session,request_hash,body,state,created_ms,next_attempt_ms,'
            f"document_version) VALUES (UUID(),'{j1}-0000-4000-8000-000000000001',REPEAT('0',64),REPEAT('1',64),'{{}}',"
            f"'CONFIRMADA',{now},{now},'1.1'),(UUID(),'{j2}-0000-4000-8000-000000000002',REPEAT('0',64),REPEAT('2',64),"
            f"'{{}}','CONFIRMADA',{now},{now},'1.1')")
        adjunto = os.urandom(4096)
        sql('INSERT INTO citizen_attachment(id,journey_id,name,size_bytes,sha256,media_type,content,storage_kind) VALUES '
            + ','.join(f"(UUID(),'{j1}-0000-4000-8000-000000000001','adjunto-sintetico-{i}.pdf',{len(adjunto)},"
                       f"'{hashlib.sha256(adjunto).hexdigest()}','application/pdf',X'{adjunto.hex()}','MYSQL')" for i in (1, 2)))
        sql("INSERT INTO public_delivery(id,owner_run,request_hash,body,state,created_ms,next_attempt_ms,attempts,"
            f"lease_until_ms) VALUES (UUID(),'0','{'3' * 64}','{{}}','CONFIRMADA',{now},{now},0,0)")
        inicial = estado()
        R['inicial'] = {k: inicial[k] for k in ['imagenes', 'salud', 'conteos', 'flyway', 'inspectorPy']}
        anteriores = {'app': inicial['imagenes']['app'], 'inspector': inicial['imagenes']['inspector']}
        C['a.estadoInicial'] = (inicial['flyway'] == a.flyway_inicial and sanos(inicial)
                                and anteriores['app'] == host(['docker', 'image', 'inspect', '--format', '{{.Id}}', a.imagen_app_anterior])
                                and anteriores['inspector'] == host(['docker', 'image', 'inspect', '--format', '{{.Id}}', a.imagen_inspector_anterior])
                                and inicial['conteos']['citizen_attachment'] >= 2 and inicial['conteos']['citizen_submission'] >= 2)
        # Carga de las dos imágenes del paquete (§10) y su identidad según el manifiesto.
        for nombre in ['imagen-app.tar.gz', 'imagen-inspector.tar.gz']:
            lab.root(f'gunzip -c {paquete}/{nombre} | docker load -q')
        R['cargadas'] = {k: host(['docker', 'image', 'inspect', '--format', '{{.Id}}', manifiesto[k]]) for k in ['imagen', 'imagenInspector']}
        C['a.paqueteCargado'] = (R['cargadas']['imagen'] in (manifiesto['imagenId'], manifiesto['imagenConfig'])
                                 and R['cargadas']['imagenInspector'] in (manifiesto['imagenInspectorId'], manifiesto['imagenInspectorConfig']))

        def revertido(r, rc, origen):
            e = estado()
            ok_v, _ = verificar_ok()
            informe = informe_de(error_de(r), 'revertida a las imágenes anteriores: ')
            antes, despues = env_dict(inicial['env']), env_dict(e['env'])
            cambiadas = {k for k in set(antes) | set(despues) if antes.get(k) != despues.get(k)}
            ajustadas = (informe.get('reversion') or {}).get('envAjustado') or []
            # Sin borrar imágenes, formulario.env queda idéntico. Si la etiqueta que nombraba se borró con la imagen,
            # solo cambian esas variables, al ID local de la imagen recuperada (el mismo de antes).
            env_ok = (cambiadas == set(ajustadas) <= {'FORM_IMAGE', 'INSPECTOR_IMAGE'}
                      and all(despues[v] == anteriores['app' if v == 'FORM_IMAGE' else 'inspector'] for v in ajustadas))
            R.setdefault('envAjustado', {})[origen] = sorted(ajustadas)
            return {'rc': rc != 0, 'revertida': bool(informe), 'imagenes': {s: e['imagenes'][s] for s in anteriores} == anteriores,
                    'sanos': sanos(e), 'flywayFinal': e['flyway'] == FINAL, 'env': env_ok, 'verificar': ok_v,
                    'origen': (informe.get('reversion') or {}).get('imagenes') == {'inspector': origen, 'app': origen}}

        if 'b' in pasos:
            # b) Falla inyectada después de migrar: inspector, app y proxy anteriores sanos sobre la versión final.
            lab.root(f'mkdir -p {lab.w}/estado-b')
            rc, r = actualizar({'LAB_INYECCION': 'falla-actualizar', 'LAB_ESTADO': f'{lab.w}/estado-b'})
            R['b'] = revertido(r, rc, 'local')
            R['b']['inyectada'] = (lab.w / 'estado-b/falla-actualizar').exists()
            C['b.fallaDespuesDeMigrarRevierte'] = all(R['b'].values())
        if 'c' in pasos:
            # c) Misma falla con las imágenes anteriores borradas del almacén: se recuperan desde la exportación.
            lab.root(f'mkdir -p {lab.w}/estado-c')
            rc, r = actualizar({'LAB_INYECCION': 'falla-actualizar,borrar-previas', 'LAB_ESTADO': f'{lab.w}/estado-c',
                                'LAB_BORRAR_IMAGENES': f'{anteriores["app"]} {anteriores["inspector"]}'})
            R['c'] = revertido(r, rc, 'exportacion')
            R['c']['inyectada'] = (lab.w / 'estado-c/falla-actualizar').exists()
            C['c.recuperaDesdeLaExportacion'] = all(R['c'].values())
        if 'd' in pasos:
            # d) Actualización correcta con el paquete candidato.
            rc, r = actualizar()
            e = estado()
            ok_v, _ = verificar_ok()
            datos = json.loads(leer(raiz / 'instalacion.json'))
            ultima = datos['actualizaciones'][-1]
            antes, despues = env_dict(inicial['env']), env_dict(e['env'])
            commit_py = sh(['git', '-C', str(REPO), 'show', f'{manifiesto["commit"]}:infra/media/inspector.py']).stdout
            R['d'] = {'rc0': rc == 0, 'verificar': ok_v, 'flywayFinal': e['flyway'] == FINAL, 'sanos': sanos(e),
                      'appDelPaquete': e['imagenes']['app'] == R['cargadas']['imagen'],
                      'inspectorDelPaquete': e['imagenes']['inspector'] == R['cargadas']['imagenInspector'],
                      'inspectorPyDelCommit': e['inspectorPy'] == manifiesto['inspectorSha256'] == hashlib.sha256(commit_py).hexdigest(),
                      'conteosIguales': {t: e['conteos'].get(t) for t in inicial['conteos']} == inicial['conteos'],
                      'arbolesIguales': e['arboles'] == inicial['arboles'], 'piseeIgual': e['pisee'] == inicial['pisee'],
                      'envSoloImagenes': {k for k in set(antes) | set(despues) if antes.get(k) != despues.get(k)} == {'FORM_IMAGE', 'INSPECTOR_IMAGE'},
                      'registro': ultima.get('commit') == manifiesto['commit']
                      and {s: v['id'] for s, v in ultima['imagenesAnteriores'].items()} == anteriores,
                      'exportaciones': all(lab.root(f'test -s {v["exportacion"]} && test -s {v["exportacion"]}.sha256', check=False).returncode == 0
                                           for v in ultima['imagenesAnteriores'].values())}
            R['d']['nuevasTablas'] = {t: n for t, n in e['conteos'].items() if t not in inicial['conteos']}
            C['d.actualizacionCorrecta'] = all(v for k, v in R['d'].items() if k != 'nuevasTablas')
            despues_d = e
        if 'e' in pasos:
            # e) Corpus de A05b y A06b contra el inspector desplegado (socket de la instalación).
            gen = lab.w / 'generados'
            gen.mkdir(exist_ok=True)
            gen.chmod(0o777)
            sh(['docker', 'run', '--rm', '--network', 'none', '--user', '1000:1000', '--read-only', '--tmpfs', '/tmp',
                '--entrypoint', 'python3', '-v', f'{REPO}/scripts/qa/generar-corpus-inspector.py:/qa/g.py:ro',
                '-v', f'{gen}:/out', manifiesto['imagenInspector'], '/qa/g.py', '/out'])
            r = lab.root(f'python3 {REPO}/scripts/qa/probar-inspector-admision.py --socket {raiz}/ipc/inspector/inspector.sock '
                         f'--corpus {REPO}/scripts/qa/fixtures/inspector --generados {gen} --evidencia {lab.w}/corpus.json', check=False)
            salida = r.stdout.decode()
            R['e'] = {'rc0': r.returncode == 0, 'resumen': salida.strip().splitlines()[-1] if salida.strip() else ''}
            total = (len(json.loads((REPO / 'scripts/qa/fixtures/inspector/manifiesto.json').read_text()))
                     + len(json.loads(leer(gen / 'esperado.json'))))
            R['e']['casos'] = total
            C['e.corpus'] = r.returncode == 0 and R['e']['resumen'] == f'{total} casos, 0 fallas.'
        if 'f' in pasos:
            # f) Restauración aislada del respaldo previo (el primero: estado inicial) con las imágenes candidatas; validación
            #    cerrada; borrado solo de sus recursos con los comandos de §10.
            previo = sorted(p for p in lab.root(f'ls {respaldos}').stdout.decode().split()
                            if p.startswith('formulario-preactualizacion-') and p.endswith('.gpg'))[0]
            _, R['fRestauracion'] = lab.tool('restaurar', '--archivo', respaldos / previo, '--clave', clave, '--raiz', ensayo,
                                             '--proyecto', ENSAYO, '--puerto', P2, '--puerto-validacion', V2,
                                             '--subred-salida', '10.203.77.0/28', '--subred-pisee', '10.203.78.0/29',
                                             '--imagen-app', manifiesto['imagenId'], '--imagen-inspector', manifiesto['imagenInspectorId'],
                                             '--overlay', overlay, herramienta=del_paquete)  # restaurar usa infra/ del paquete (§10.4)
            lab.tool('arrancar', '--raiz', ensayo, '--validacion')
            _, v = lab.tool('verificar', '--raiz', ensayo, '--validacion', check=False)
            ins = contenedor(ENSAYO, 'inspector')
            R['fRedes'] = redes_ensayo()  # antes de borrar: las cinco del proyecto
            sin_restos = limpiar_ensayo()
            ok_v, _ = verificar_ok()
            R['f'] = {'flyway': (R['fRestauracion'].get('flywayAntes'), R['fRestauracion'].get('flywayDespues')),
                      'validacion': v.get('ok') is True, 'inspectorCandidato': ins['Image'] == R['cargadas']['imagenInspector'],
                      'sinRestos': sin_restos, 'produccionIntacta': ok_v}
            C['f.ensayoAislado'] = (R['f']['flyway'] == (a.flyway_inicial, FINAL) and R['f']['validacion']
                                    and R['f']['inspectorCandidato'] and R['f']['sinRestos'] and R['f']['produccionIntacta'])
        if 'g' in pasos:
            # g) Respaldo automático con la herramienta instalada (la que ejecuta la unidad systemd).
            auto = ['respaldar', '--raiz', raiz, '--automatico', '--mantenimiento', '--clave', clave]
            ajenos = ['notas.txt', 'formulario-auto-manual.gpg', 'formulario-auto-20200101T000000Z.gpg.bak',
                      'formulario-20200101T000000Z.gpg', 'otro/formulario-auto-20200101T000000Z.gpg']
            lab.root(f'mkdir -p {automaticos}/otro && chmod 0700 {automaticos} && cd {automaticos} && '
                     + ' && '.join(f'echo ajeno-{i} > {n}' for i, n in enumerate(ajenos)))

            def huellas_dir():
                salida = lab.root(f'cd {automaticos} && find . -type f -exec sha256sum {{}} + | sort -k2').stdout.decode()
                return {l.split()[1][2:]: l.split()[0] for l in salida.splitlines()}

            def finales():
                return sorted(n for n in huellas_dir() if re.fullmatch(r'formulario-auto-\d{8}T\d{6}Z\.gpg', n))
            ajenos_antes = {n: h for n, h in huellas_dir().items() if n in ajenos}
            R['g1'] = []
            for _ in range(4):
                rc, r = lab.tool(*auto, check=False, herramienta=instalada)
                R['g1'].append({'rc': rc, 'archivo': Path(r.get('archivo', '')).name, 'borrados': r.get('borrados')})
                time.sleep(1.1)
            hechos = [x['archivo'] for x in R['g1']]
            C['g1.cuatroDejanTres'] = all(x['rc'] == 0 for x in R['g1']) and finales() == sorted(hechos[1:])
            conservados = {n: h for n, h in huellas_dir().items() if n in finales() or n[:-7] in finales()}
            # Verificación fallida inyectada (gpg --decrypt): los anteriores intactos, sin temporal.
            rc, r = lab.tool(*auto, check=False, herramienta=instalada, env_extra={'LAB_INYECCION': 'falla-verificacion'})
            e = estado()
            C['g2.verificacionFallida'] = (rc != 0 and {n: h for n, h in huellas_dir().items() if n in conservados} == conservados
                                           and not [n for n in huellas_dir() if n.startswith('.parcial')] and sanos(e))
            R['g2'] = {'rc': rc, 'error': error_de(r)[:300]}
            # Espacio insuficiente (tmpfs de 64 MiB sobre el directorio): se cancela sin interrumpir el servicio.
            inicio = contenedor(ACT, 'app')['State']['StartedAt']
            rc, r = lab.tool(*auto, check=False, herramienta=instalada,
                             opciones=('--tmpfs', f'{automaticos}:size=64m,mode=0700'))
            e = estado()
            C['g3.espacioInsuficiente'] = (rc != 0 and 'Espacio insuficiente' in error_de(r) and e['iniciadoApp'] == inicio
                                           and sanos(e))
            R['g3'] = {'rc': rc, 'error': error_de(r)[:300]}
            # Respaldo y actualizar simultáneos: el segundo se cancela con su motivo.
            env_previo = leer(raiz / 'formulario.env')
            fondo = subprocess.Popen(lab.root_cmd('python3 ' + shlex.quote(str(instalada)) + ' '
                                                  + ' '.join(shlex.quote(str(x)) for x in auto)),
                                     stdout=subprocess.PIPE, stderr=subprocess.PIPE)
            fin = time.time() + 180
            while time.time() < fin and contenedor(ACT, 'app')['State']['Running']:
                time.sleep(0.5)
            en_curso = not contenedor(ACT, 'app')['State']['Running']  # el respaldo ya tomó el bloqueo y detuvo app
            rc, r = actualizar() if en_curso else (0, {'error': 'el respaldo de fondo no llegó a detener app'})
            salida_fondo, _ = fondo.communicate(timeout=900)
            e = estado()
            R['g4'] = {'rc': rc, 'error': error_de(r)[:400], 'rcRespaldo': fondo.returncode}
            C['g4.concurrencia'] = (en_curso and rc != 0 and 'en curso' in error_de(r) and 'respaldar --automatico' in error_de(r)
                                    and fondo.returncode == 0 and len(finales()) == 3 and sanos(e)
                                    and leer(raiz / 'formulario.env') == env_previo)
            # Archivos ajenos intactos tras todas las ejecuciones; verificar informa el último como dato.
            C['g5.ajenosIntactos'] = {n: h for n, h in huellas_dir().items() if n in ajenos} == ajenos_antes
            ok_v, v = verificar_ok()
            R['g5'] = v.get('respaldoAutomatico')
            C['g5.verificarInforma'] = ok_v and bool(v.get('respaldoAutomatico')) and Path(v['respaldoAutomatico']['archivo']).name == finales()[-1]
        if 'h' in pasos:
            # h) Unidades del paquete: systemd-analyze verify y calendar (en el anfitrión).
            unidades = [str(paquete / 'fuente/infra/formulario' / n) for n in ['formulario-respaldo.service', 'formulario-respaldo.timer']]
            r1 = sh(['systemd-analyze', 'verify', *unidades], check=False)
            r2 = sh(['systemd-analyze', 'calendar', '*-*-* 04:10:00 America/Santiago'], check=False)
            R['h'] = {'verify': r1.returncode, 'calendar': r2.stdout.decode().strip().splitlines()[:2]}
            C['h.systemd'] = r1.returncode == 0 and r2.returncode == 0
        if 'i' in pasos:
            # i) Cambios autorizados (BF1 de SIGER 0.9.2) con la herramienta instalada (la del paquete desde d).
            HASH, CLARA, CONFIG = 'keys/acceso-temporal-password.hash', 'secrets/acceso-temporal-password', 'config/application.properties'
            staging = lab.w / 'staging'

            def ca(*args):
                return lab.tool('cambio-autorizado', *args, '--raiz', raiz, check=False, herramienta=instalada)

            def verif():
                _, v = lab.tool('verificar', '--raiz', raiz, check=False, herramienta=instalada)
                return v.get('ok') is True, v.get('problemas', [])

            def copia(rel):  # copia con propietario y modo, para volver al estado autorizado sin cambiar el inodo
                lab.root(f'cp -p {raiz}/{rel} {staging}/i-{Path(rel).name}')

            def volver(rel):
                lab.root(f'cat {staging}/i-{Path(rel).name} > {raiz}/{rel}')

            def huella(rel):
                return lab.root(f'sha256sum {raiz}/{rel}').stdout.decode().split()[0]

            def recrear_app():  # orden de §10.8 (solo app), con los overlays del LAB
                datos = json.loads(leer(raiz / 'instalacion.json'))
                archivos = ' '.join(f'-f {shlex.quote(str(x))}' for x in [raiz / 'infra/compose.yml', *datos.get('overlays', [])])
                return lab.root(f'docker compose --project-name {ACT} --env-file {raiz}/formulario.env {archivos} '
                                'up -d --no-deps --force-recreate --wait --wait-timeout 180 app', check=False).returncode

            def antecedentes(valor):  # §12: abrir, editar la propiedad, cerrar
                rc1, _ = ca('abrir', '--archivo', CONFIG, '--motivo', f'Antecedentes {valor} (LAB)')
                lab.root(f"sed -i '/^formulario.antecedentes.habilitado=/d' {raiz}/{CONFIG} && "
                         f"printf 'formulario.antecedentes.habilitado={valor}\\n' >> {raiz}/{CONFIG}")
                rc2, r = ca('cerrar')
                return rc1 == 0 and rc2 == 0 and r.get('estado') == 'CERRADO'

            password_antes = (lab.w / 'password').read_text()
            nueva, sal = secrets.token_urlsafe(32), secrets.token_bytes(16)
            (staging / 'i-nueva.pw').write_text(nueva)
            (staging / 'i-nueva.hash').write_text('pbkdf2-v5_8:' + (sal + hashlib.pbkdf2_hmac('sha256', nueva.encode(), sal, 310000, 32)).hex())

            def rotar():
                lab.root(f'cat {staging}/i-nueva.pw > {raiz}/{CLARA} && cat {staging}/i-nueva.hash > {raiz}/{HASH}')
            origen_antes = huella('registro/origen-manifiesto.json')
            # i1) Rotación sin abrir: verificar falla; vuelta al estado autorizado: conforme.
            for rel in (CLARA, HASH, CONFIG):
                copia(rel)
            rotar()
            ok1, prob1 = verif()
            for rel in (CLARA, HASH):
                volver(rel)
            ok1b, _ = verif()
            R['i1'] = {'falla': not ok1, 'problemas': [x for x in prob1 if x.startswith('Distinto')], 'vuelve': ok1b}
            C['i1.rotacionSinAbrirFalla'] = (not ok1 and {f'Distinto {CLARA}', f'Distinto {HASH}'} <= set(prob1) and ok1b)
            # i2) Abrir, actualizar con el cambio abierto (se niega), cambiar, cerrar: verificar conforme y acceso
            #     temporal con la contraseña nueva (la anterior ya no vale).
            rc, r = ca('abrir', '--archivo', HASH, '--archivo', CLARA, '--motivo', 'Rotación de la contraseña temporal (LAB)')
            ok2a, prob2a = verif()
            env_previo = leer(raiz / 'formulario.env')
            n_respaldos = len(lab.root(f'ls {respaldos}').stdout.decode().split())
            rc_act, r_act = actualizar()
            R['i2actualizar'] = {'rc': rc_act, 'error': error_de(r_act)[:300]}
            C['i2.actualizarConCambioAbiertoSeNiega'] = (rc_act != 0 and 'abierto' in error_de(r_act)
                                                         and leer(raiz / 'formulario.env') == env_previo
                                                         and len(lab.root(f'ls {respaldos}').stdout.decode().split()) == n_respaldos)
            rotar()
            rc_c, r_c = ca('cerrar')
            ok2, prob2 = verif()
            acceso = {'nueva': lab.acceso_temporal(P, nueva), 'anterior': lab.acceso_temporal(P, password_antes)}
            traza = json.loads(leer(raiz / 'instalacion.json')).get('cambiosAutorizados', [])
            texto = leer(raiz / 'instalacion.json')
            R['i2'] = {'abrir': rc, 'abiertoFalla': (ok2a, [x for x in prob2a if x.startswith('Cambio')]), 'cerrar': r_c,
                       'verificar': ok2, 'problemas': prob2, 'acceso': acceso, 'eventos': [(e['evento'], e['id']) for e in traza]}
            C['i2.abrirCambiarCerrar'] = (rc == 0 and not ok2a and any(x.startswith('Cambio autorizado') for x in prob2a)
                                          and rc_c == 0 and r_c.get('estado') == 'CERRADO' and ok2 and acceso['nueva'] == 303
                                          and acceso['anterior'] != 303 and nueva not in texto and 'pbkdf2' not in texto
                                          and huella('registro/origen-manifiesto.json') == origen_antes)
            # i3) Deriva previa: abrir se rechaza y no la legitima.
            lab.root(f"printf '\\n# deriva del LAB\\n' >> {raiz}/{CONFIG}")
            rc, r = ca('abrir', '--archivo', CONFIG, '--motivo', 'Legitimar una deriva (LAB)')
            ok3, prob3 = verif()
            volver(CONFIG)
            ok3b, _ = verif()
            R['i3'] = {'rc': rc, 'error': error_de(r)[:200], 'verificar': (ok3, prob3), 'vuelve': ok3b}
            C['i3.derivaPreviaRechazada'] = rc != 0 and 'deriva previa' in error_de(r) and not ok3 and ok3b
            # i4) §12: encender sin ClaveÚnica aprobada -> app se niega a arrancar; el mismo ciclo para revertir.
            encendido = antecedentes('true')
            rc_on = recrear_app()
            app = contenedor(ACT, 'app')
            negativa = int(lab.root(f"docker logs {app['Id']} 2>&1 | grep -c 'exigen ClaveÚnica aprobada' || true").stdout.decode().strip() or 0)
            apagado = antecedentes('false')
            rc_off = recrear_app()
            ok4, prob4 = verif()
            e4 = estado()
            acceso4 = lab.acceso_temporal(P, nueva)
            R['i4'] = {'encendidoCerrado': encendido, 'rcEncendido': rc_on, 'appSeNiega': negativa, 'apagadoCerrado': apagado,
                       'rcReversion': rc_off, 'verificar': ok4, 'problemas': prob4, 'sanos': sanos(e4), 'acceso': acceso4}
            C['i4.encendidoSinClaveUnicaYReversion'] = (encendido and rc_on != 0 and negativa > 0 and apagado and rc_off == 0
                                                        and ok4 and sanos(e4) and acceso4 == 303)
            # i5) Respaldo con cambios cerrados -> restauración aislada: verificar conforme en la raíz nueva y la traza
            #     conservada; borrado de solo sus recursos (§10.4).
            _, rres = lab.tool('respaldar', '--raiz', raiz, '--salida', respaldos / f'formulario-bf1-{int(time.time())}.gpg',
                               '--clave', clave, '--mantenimiento', herramienta=instalada)
            _, R['i5Restauracion'] = lab.tool('restaurar', '--archivo', rres['archivo'], '--clave', clave, '--raiz', ensayo,
                                              '--proyecto', ENSAYO, '--puerto', P2, '--puerto-validacion', V2,
                                              '--subred-salida', '10.203.77.0/28', '--subred-pisee', '10.203.78.0/29',
                                              '--imagen-app', manifiesto['imagenId'], '--imagen-inspector', manifiesto['imagenInspectorId'],
                                              '--overlay', overlay, herramienta=del_paquete)
            lab.tool('arrancar', '--raiz', ensayo, '--validacion')
            _, v5 = lab.tool('verificar', '--raiz', ensayo, '--validacion', check=False)
            traza_ensayo = json.loads(leer(ensayo / 'instalacion.json')).get('cambiosAutorizados', [])
            traza_prod = json.loads(leer(raiz / 'instalacion.json')).get('cambiosAutorizados', [])
            sin_restos = limpiar_ensayo()
            ok5, _ = verif()
            R['i5'] = {'validacion': v5.get('ok') is True, 'problemas': v5.get('problemas'), 'trazaConservada': traza_ensayo == traza_prod,
                       'eventos': len(traza_ensayo), 'sinRestos': sin_restos, 'produccionIntacta': ok5}
            C['i5.restaurarConCambiosCerrados'] = all(R['i5'][k] for k in ['validacion', 'trazaConservada', 'sinRestos', 'produccionIntacta'])
            lab.root(f'rm -f {staging}/i-*')
    finally:
        (lab.w / 'resultado.json').write_text(json.dumps(R, indent=2, default=str))
        if not a.conservar:
            lab.limpiar()
    print(json.dumps(R, indent=2, default=str))
    return 0 if C and all(C.values()) else 1


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument('--escenario', choices=['migracion', 'actualizacion'], default='migracion')
    p.add_argument('--trabajo', required=True)
    p.add_argument('--jar-anterior', required=True)
    p.add_argument('--imagen-app', help='migracion: imagen nueva de la aplicación')
    p.add_argument('--paquete', help='actualizacion: paquete de release DDN_RELEASE_V2 (directorio)')
    p.add_argument('--herramienta-paquete', help='actualizacion: paquete cuyo formulario.py se ejecuta (mutaciones); '
                   'por defecto, --paquete')
    p.add_argument('--imagen-app-anterior', help='actualizacion: imagen de la aplicación en producción')
    p.add_argument('--imagen-inspector-anterior', help='actualizacion: imagen del inspector en producción')
    p.add_argument('--pasos', default='b,c,d,e,f,g,h,i', help='actualizacion: escenarios a ejecutar (a siempre)')
    p.add_argument('--flyway-inicial', default='13', help='actualizacion: versión de Flyway del estado inicial (A08: 13; BF1: 14)')
    p.add_argument('--conservar', action='store_true')
    a = p.parse_args()
    if a.escenario == 'actualizacion':
        if not (a.paquete and a.imagen_app_anterior and a.imagen_inspector_anterior):
            p.error('actualizacion requiere --paquete, --imagen-app-anterior e --imagen-inspector-anterior')
        return escenario_actualizacion(a)
    if not a.imagen_app:
        p.error('migracion requiere --imagen-app')
    lab = Lab(a.trabajo, a.jar_anterior, a.imagen_app)
    lab.w.mkdir(parents=True, exist_ok=True)
    sh(['docker', 'pull', '-q', STUB_IMAGE])
    lab.limpiar()
    R = lab.resultado
    P, V, P2, V2 = 39443, 39444, 39445, 39446
    clave = lab.w / 'clave'
    clave.write_text(secrets.token_urlsafe(48))
    clave.chmod(0o600)
    respaldos = lab.w / 'respaldos'
    try:
        lab.preparar_legado(P)
        password = (lab.w / 'password').read_text()
        lab.esperar_puerto(P)
        R['origenAccesoTemporal'] = {'correcta': lab.acceso_temporal(P, password), 'incorrecta': lab.acceso_temporal(P, 'x' * 40)}
        huella = lab.huella_legado()
        # 1. Plan solo lectura.
        _, R['plan'] = lab.tool('plan', '--legado', lab.legado, '--destino', lab.w / 'srv/formulario', '--limite-gib', 40, *IGN)
        assert not R['plan']['bloqueos'], R['plan']['bloqueos']
        # 2. Respaldo verificado y ensayo de restauración con validación cerrada.
        lab.root(f'mkdir -p {respaldos}')
        _, R['respaldoEnsayo'] = lab.tool('respaldar', '--legado', lab.legado, '--salida', respaldos / 'ensayo.gpg',
                                          '--clave', clave, '--mantenimiento', *IGN)
        lab.esperar_puerto(P)
        comun = ['--imagen-app', a.imagen_app, '--overlay', REPO / 'infra/formulario/lab/compose.lab.yml']
        _, R['restauracionEnsayo'] = lab.tool('restaurar', '--archivo', respaldos / 'ensayo.gpg', '--clave', clave,
                                              '--raiz', lab.w / 'srv/formulario-ensayo', '--proyecto', 'formulario-lab-ensayo',
                                              '--puerto', P2, '--puerto-validacion', V2, '--subred-salida', '10.203.77.0/28',
                                              '--subred-pisee', '10.203.78.0/29', *comun)
        lab.tool('arrancar', '--raiz', lab.w / 'srv/formulario-ensayo', '--validacion')
        lab.esperar_puerto(V2)
        R['ensayoAccesoTemporal'] = lab.acceso_temporal(V2, password)
        _, R['ensayoVerificacion'] = lab.tool('verificar', '--raiz', lab.w / 'srv/formulario-ensayo', '--validacion', check=False)
        # 3. Invariante PISEE: con el nodo anterior activo, el arranque productivo se rechaza.
        code, R['ensayoDobleNodo'] = lab.tool('arrancar', '--raiz', lab.w / 'srv/formulario-ensayo', check=False)
        R['ensayoDobleNodoRechazado'] = code != 0 and 'PISEE' in json.dumps(R['ensayoDobleNodo'])
        lab.tool('detener', '--raiz', lab.w / 'srv/formulario-ensayo')
        # 4. Transición al puerto público con respaldo final, validación cerrada y nodo único.
        _, R['transicion'] = lab.tool('transicion', '--legado', lab.legado, '--clave', clave, '--respaldos', respaldos,
                                      '--raiz', lab.w / 'srv/formulario', '--proyecto', 'formulario-lab', '--puerto', P,
                                      '--puerto-validacion', V, *IGN, *SIN_SYSTEMD, *comun)
        lab.esperar_puerto(P)
        R['nuevaAccesoTemporal'] = lab.acceso_temporal(P, password)
        R['nuevaOrigenCa'] = lab.root(f'sha256sum {lab.w}/srv/formulario/pki/proxy/origin-ca.crt '
                                      f'{lab.legado}/pki/proxy/origin-ca.crt | cut -c1-64 | uniq | wc -l').stdout.decode().strip() == '1'
        R['nuevaPiseeIps'] = json.loads(lab.root(f'cat {lab.w}/srv/formulario/pisee/config.json').stdout)['servidores']['interno']['seguridad']['ipPermitidas']
        R['nuevaCredencialPiseeIntacta'] = 'credencialSintetica' in lab.root(f'cat {lab.w}/srv/formulario/pisee/config.json').stdout.decode()
        R['nuevaControlCas'] = lab.root(f'docker exec $(docker ps -q --filter label=com.docker.compose.project=formulario-lab '
                                        f'--filter label=com.docker.compose.service=mysql) mysql --defaults-extra-file=/run/secrets/root.cnf '
                                        f'--batch --skip-column-names formulario_publico -e "SELECT accept_new FROM operation_control"').stdout.decode().strip()
        R['origenContenedoresConservados'] = len(lab.root(f'docker ps -aq --filter label=com.docker.compose.project={LEGADO}').stdout.split())
        R['origenActivos'] = len(lab.root(f'docker ps -q --filter label=com.docker.compose.project={LEGADO}').stdout.split())
        R['origenArbolIntacto'] = lab.huella_legado() == huella
        # 5. Reversión sin datos nuevos: origen intacto en el mismo puerto.
        _, R['reversion'] = lab.tool('revertir', '--legado', lab.legado, '--raiz', lab.w / 'srv/formulario', *SIN_SYSTEMD)
        lab.esperar_puerto(P)
        R['revertidoAccesoTemporal'] = lab.acceso_temporal(P, password)
        # 6. Segunda transición; datos nuevos bloquean la reversión hasta respaldarlos.
        _, R['transicion2'] = lab.tool('transicion', '--legado', lab.legado, '--clave', clave, '--respaldos', respaldos,
                                       '--raiz', lab.w / 'srv/formulario-2', '--proyecto', 'formulario-lab-2', '--puerto', P,
                                       '--puerto-validacion', V, '--subred-salida', '10.203.79.0/28',
                                       '--subred-pisee', '10.203.80.0/29', *IGN, *SIN_SYSTEMD, *comun)
        now = int(time.time() * 1000)
        lab.root(f'docker exec $(docker ps -q --filter label=com.docker.compose.project=formulario-lab-2 '
                 f'--filter label=com.docker.compose.service=mysql) mysql --defaults-extra-file=/run/secrets/root.cnf '
                 f'formulario_publico -e "INSERT INTO public_delivery(id,owner_run,request_hash,body,state,created_ms,'
                 f"next_attempt_ms,attempts,lease_until_ms) VALUES (UUID(),'0','{'1' * 64}','{{}}','PENDIENTE',{now},{now},0,0)\"")
        code, R['reversionConDatosNuevos'] = lab.tool('revertir', '--legado', lab.legado, '--raiz', lab.w / 'srv/formulario-2', *SIN_SYSTEMD, check=False)
        R['reversionConDatosNuevosRechazada'] = code != 0
        # 7. Actualización sobre la instalación nueva (respaldo previo verificado + migración + verificación).
        # Desde el repositorio (sin manifiesto de paquete) se fuerzan las dos imágenes; el inspector es el simulado.
        _, R['actualizacion'] = lab.tool('actualizar', '--raiz', lab.w / 'srv/formulario-2', '--imagen-app', a.imagen_app,
                                         '--imagen-inspector', STUB_IMAGE, '--clave', clave, '--respaldos', respaldos)
        _, R['respaldoNuevo'] = lab.tool('respaldar', '--raiz', lab.w / 'srv/formulario-2', '--salida',
                                         respaldos / 'nueva-con-datos.gpg', '--clave', clave, '--mantenimiento')
        _, R['reversionTrasRespaldar'] = lab.tool('revertir', '--legado', lab.legado, '--raiz', lab.w / 'srv/formulario-2',
                                                  '--clave', clave, '--respaldo-nuevo', respaldos / 'nueva-con-datos.gpg',
                                                  *SIN_SYSTEMD)
        lab.esperar_puerto(P)
        R['finalOrigenAccesoTemporal'] = lab.acceso_temporal(P, password)
        R['finalOrigenArbolIntacto'] = lab.huella_legado() == huella
    finally:
        (lab.w / 'resultado.json').write_text(json.dumps(R, indent=2, default=str))
        if not a.conservar:
            lab.limpiar()
    print(json.dumps(R, indent=2, default=str))
    esperado = [R['origenAccesoTemporal'] == {'correcta': 303, 'incorrecta': 401}, R['ensayoAccesoTemporal'] == 303,
                R['ensayoDobleNodoRechazado'], R['nuevaAccesoTemporal'] == 303, R['nuevaOrigenCa'],
                R['origenActivos'] == 0, R['origenArbolIntacto'], R['revertidoAccesoTemporal'] == 303,
                R['reversionConDatosNuevosRechazada'], R['finalOrigenAccesoTemporal'] == 303, R['finalOrigenArbolIntacto'],
                R['transicion']['verificacion']['ok'], R['nuevaCredencialPiseeIntacta']]
    return 0 if all(esperado) else 1


if __name__ == '__main__':
    raise SystemExit(main())
