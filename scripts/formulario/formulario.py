#!/usr/bin/env python3
"""Operación única del Formulario: instalación, respaldo, restauración, migración, transición,
actualización y reversión, con un solo layout y un solo Compose (infra/formulario/compose.yml).

Layout de la instalación (RAIZ, p. ej. /srv/formulario):
  instalacion.json formulario.env bin/ infra/          generados por esta herramienta
  config/ secrets/ keys/ pki/ cu/ mysql/ store/        material preservado (identidad, firmas, custodia)
  acceso-temporal/ pisee/{runtime,state,config.json}   contraseña temporal y nodo PISEE
  clamav/ ipc/ registro/                                firmas AV, sockets efímeros, registros de origen
  volumen Docker <proyecto>_mysql-data                  base MySQL (se puebla desde el volcado)

Migración desde la instalación anterior: no usa sus scripts ni sus overlays. Inventaría los
montajes REALES de sus contenedores (`docker inspect`), los clasifica (preservar / release /
efímero) y BLOQUEA ante cualquier montaje no clasificado. El respaldo de la instalación anterior
se escribe ya con el layout nuevo, de modo que migrar = restaurar un respaldo verificado.

Actualización en sitio (desde un paquete DDN_RELEASE_V2): respaldo verificado, preservación de las imágenes de app e
inspector en uso (etiqueta protectora y exportación con SHA-256), inspector nuevo, migración, app y proxy, verificación;
ante cualquier fallo, reversión a las imágenes anteriores por ID (cargadas desde su exportación si faltan).
Respaldo automático (`respaldar --automatico`): directorio hermano de la raíz, control de espacio antes de detener nada,
verificación antes de la retención de tres. `respaldar --raiz`, `actualizar` y `restaurar` toman un bloqueo exclusivo
sobre R.parent/.<nombre>.bloqueo: la segunda operación sobre la misma raíz se cancela.
Cambios autorizados (`cambio-autorizado abrir|cerrar`, SIGER 0.9.2 BF1): lista cerrada de material preservado que el
responsable puede cambiar (contraseña temporal y configuración), con traza solo agregada en instalacion.json
(`cambiosAutorizados`); registro/origen-manifiesto.json no se reescribe. Da trazabilidad y detecta derivas; no protege
contra root. La herramienta no rota la contraseña.

Invariantes: nunca dos nodos PISEE activos con la misma identidad; nunca se borra la instalación
anterior (sus contenedores solo se detienen y su unidad systemd solo se deshabilita); nunca se
revierte si la instalación nueva tiene datos posteriores sin respaldar. No imprime secretos.
"""
import argparse
import datetime
import fcntl
import gzip
import hashlib
import http.client
import io
import ipaddress
import json
import os
from pathlib import Path, PurePosixPath
import re
import shutil
import socket
import ssl
import stat
import subprocess
import sys
import tarfile
import tempfile
import time

ESQUEMA = 'DDN_FORMULARIO_RESPALDO_V1'
PAQUETE = Path(__file__).resolve().parents[2]
INFRA = {'compose.yml': 'infra/formulario/compose.yml', 'Caddyfile': 'infra/ubuntu/Caddyfile.production',
         'mysql.cnf': 'infra/ubuntu/mysql.cnf', 'clamd.conf': 'infra/ubuntu/clamd.conf',
         'formulario.service': 'infra/formulario/formulario.service',
         # Respaldo automático: se copian a infra/ y nunca se instalan ni habilitan solas (§11 del procedimiento).
         'formulario-respaldo.service': 'infra/formulario/formulario-respaldo.service',
         'formulario-respaldo.timer': 'infra/formulario/formulario-respaldo.timer'}
# Paquete de release con imagen del inspector (scripts/linux/empaquetar-release.py).
MANIFIESTO_PAQUETE = 'DDN_RELEASE_V2'
# Imágenes que renueva `actualizar` (servicio -> variable de formulario.env), en el orden en que se recrean.
IMAGENES_ACTUALIZADAS = {'inspector': 'INSPECTOR_IMAGE', 'app': 'FORM_IMAGE'}
# Respaldo automático: directorio hermano de la raíz, patrón propio y retención.
PATRON_AUTOMATICO = re.compile(r'formulario-auto-(\d{8}T\d{6}Z)\.gpg')
CONSERVAR_AUTOMATICOS = 3
LIBRE_MINIMO_AUTOMATICO = 10 * 2 ** 30
PISEE_PEM = 'pisee/runtime/certsX509-institucional/public.pem'
# CA con la que el healthcheck del proxy (infra/formulario/compose.yml) verifica pki/proxy/server.crt:
# la PRIMERA que exista, en este orden. Debe coincidir con el `test` de ese healthcheck.
PROXY_CA_SALUD = ('origin-ca.crt', 'ca.crt')
GIB = 2 ** 30
ESCRITORES = ['proxy', 'app', 'pisee']
ORDEN_ARRANQUE = ['mysql', 'antivirus', 'inspector', 'pisee', 'app', 'proxy']
# Base copiada desde la raíz anterior (ruta nueva, ruta anterior). Los montajes efectivos la sobrescriben.
BASE_LEGADO = [
    ('config', 'config'), ('secrets', 'secrets'), ('keys', 'keys'), ('pki', 'pki'), ('cu', 'cu'),
    ('store', 'store'), ('acceso-temporal', 'acceso-temporal'), ('mysql/init', 'mysql-init'),
    ('mysql/root.cnf', 'mysql/root.cnf'), ('mysql/health.cnf', 'mysql/health.cnf'),
    ('pisee/runtime', 'pisee/runtime'), ('pisee/state', 'pisee/state'),
    ('pisee/config.json', 'pisee/config-produccion.json'), ('clamav', 'clamav'),
    ('registro/legado/installation.json', 'installation.json'), ('registro/legado/compose.env', 'compose.env'),
    ('registro/legado/compose.origin-ca.yml', 'compose.origin-ca.yml'),
    ('registro/legado/authorization', 'authorization'), ('registro/legado/transition', 'transition'),
    ('registro/legado/intercambio-publico', 'intercambio-publico'),
    ('registro/legado/delivery-private', 'delivery-private'),
]
# (servicio, destino en el contenedor) -> ruta nueva | 'release' | 'efimero' | 'base'
MONTAJES = {
    ('mysql', '/var/lib/mysql'): 'base', ('mysql', '/docker-entrypoint-initdb.d'): 'mysql/init',
    ('mysql', '/run/pki'): 'pki/mysql', ('mysql', '/run/secrets/root.cnf'): 'mysql/root.cnf',
    ('mysql', '/run/secrets/health.cnf'): 'mysql/health.cnf',
    ('mysql', '/run/secrets/mysql-root-password'): 'secrets/mysql-root-password',
    ('mysql', '/etc/mysql/conf.d/formulario.cnf'): 'release',
    ('app', '/run/cu'): 'cu', ('app', '/run/config/application.properties'): 'config/application.properties',
    ('app', '/run/keys'): 'keys', ('app', '/run/pki'): 'pki/app', ('app', '/var/lib/formulario'): 'store',
    ('app', '/var/lib/acceso-temporal'): 'acceso-temporal', ('app', '/run/pisee/public.pem'): PISEE_PEM,
    ('app', '/ipc/inspector'): 'efimero', ('app', '/ipc/antivirus'): 'efimero',
    ('app', '/run/config/clamd.conf'): 'release',
    ('app', '/run/secrets/publico.db.password'): 'secrets/app-password',
    ('app', '/run/secrets/server.ssl.key-store-password'): 'secrets/keystore-password',
    ('app', '/run/secrets/operacion.token'): 'secrets/operations-token',
    ('app', '/run/secrets/publico.integracion.token'): 'secrets/integration-token',
    ('proxy', '/etc/caddy/Caddyfile'): 'release', ('proxy', '/run/pki'): 'pki/proxy',
    ('inspector', '/ipc'): 'efimero', ('antivirus', '/ipc'): 'efimero', ('antivirus', '/var/lib/clamav'): 'clamav',
    ('antivirus', '/etc/clamd-media.conf'): 'release',
    ('pisee', '/opt/pisee'): 'pisee/runtime', ('pisee', '/var/lib/pisee/config.json'): 'pisee/config.json',
    ('pisee', '/var/lib/pisee/assets'): 'pisee/runtime/assets',
    ('pisee', '/var/lib/pisee/conversiones'): 'pisee/runtime/conversiones', ('pisee', '/var/lib/pisee'): 'pisee/state',
}
# Cambian legítimamente durante la operación: no se exige igualdad tras restaurar/arrancar.
MUTABLES = ('store/', 'acceso-temporal/', 'pisee/state/', 'pisee/config.json', 'registro/', 'clamav/')
# Material preservado que solo cambia con `cambio-autorizado abrir|cerrar` (lista cerrada; BF1 de SIGER 0.9.2).
AUTORIZABLES = ('keys/acceso-temporal-password.hash', 'secrets/acceso-temporal-password', 'config/application.properties')
# Validación (variables > properties): recepción, PISEE y retiradas cerradas. La integración NO se cierra por
# propiedad: con PULL persistido abierto (operation_control.pull_enabled=1) la aplicación no arrancaría
# («Controles persistidos incompatibles…») y los controles CAS del origen no se tocan. En su lugar
# FORMULARIO_VALIDACION_CERRADA activa ValidacionCerradaFilter (503 en /integracion/** y /operacion/**, con o sin
# credencial) y el proxy de validación bloquea las mismas rutas (Caddyfile.validacion).
CERRADO = {
    'PUBLICO_RECEPCION_HABILITADA': 'false', 'FORMULARIO_RECEPCION_HABILITADA': 'false',
    'PUBLICO_NNA_HABILITADO': 'false', 'PISEE_SRCEI_ENABLED': 'false',
    'CICLOVIDA_ONLINEHABILITADO': 'false', 'CICLOVIDA_ELIMINACION_HABILITADA': 'false',
    'FORMULARIO_MINIMIZACIONBORRADORES_HABILITADA': 'false', 'FORMULARIO_VALIDACION_CERRADA': 'true',
}
# Rutas que la validación debe rechazar en el proxy y en la aplicación (reclamar, ACK, fallos, custodia, CAS).
RUTAS_CERRADAS_VALIDACION = [
    ('POST', '/integracion/v3/formulario-completo/entregas/reclamar'), ('POST', '/integracion/v3/entregas/reclamar'),
    ('POST', '/integracion/v2/entregas/00000000-0000-0000-0000-000000000001/confirmacion'),
    ('GET', '/integracion/v1/comunicaciones/pendientes'), ('GET', '/INTEGRACION/v3/custodia/candidatos'),
    ('PUT', '/operacion/v1/control')]
CABECERA_VALIDACION = 'x-formulario-validacion'  # la emite ValidacionCerradaFilter (aplicación)
ANCLA_CADDY = '        respond @private "Servicio no disponible" 503\n'
BLOQUE_CADDY_VALIDACION = (
    '        # Validación cerrada (formulario.py): integración y operación inaccesibles, con o sin credencial válida.\n'
    '        @validacion path /integracion /integracion/* /operacion /operacion/*\n'
    '        respond @validacion "Validación cerrada" 503\n')
SOLO_LAB = 'SOLO LAB: destino de montaje de stubs que no se migra (nunca en producción)'
# Tablas cuyo contenido no puede perderse al volver al origen: ciudadanía, custodia, integración y control.
TABLAS_HUELLA = ['citizen_journey', 'citizen_person', 'citizen_identity_history', 'citizen_attachment',
                 'citizen_submission', 'public_delivery', 'media_upload', 'media_chunk', 'media_access',
                 'custody_guarantee', 'custody_lifecycle', 'storage_retirement', 'external_operation',
                 'operation_control', 'control_audit']
SERVICIOS = ['mysql', 'antivirus', 'inspector', 'pisee', 'app', 'proxy']
DATOS_CIUDADANOS = ['citizen_submission', 'public_delivery', 'citizen_journey']


class Rechazo(Exception):
    """Operación rechazada sin cambios adicionales; el mensaje nunca contiene secretos."""


class ServiciosNoSanos(Rechazo):
    """El respaldo quedó escrito y verificado, pero los servicios no quedaron sanos al reanudarlos."""
    def __init__(self, mensaje, resumen):
        super().__init__(mensaje)
        self.resumen = resumen


# ----------------------------------------------------------------------------- utilidades
def run(args, *, input=None, check=True, stdout=subprocess.PIPE, stdin=None):
    result = subprocess.run(args, input=input, stdin=stdin, stdout=stdout, stderr=subprocess.PIPE)
    if check and result.returncode:
        detail = result.stderr.decode(errors='replace').strip().splitlines()[-1:] if result.stderr else []
        raise Rechazo(f'{Path(args[0]).name} {" ".join(args[1:3])} falló: {" ".join(detail)[:300]}')
    return result.stdout.decode(errors='replace') if isinstance(result.stdout, bytes) else ''


def sha256(path):
    with Path(path).open('rb') as f:
        return hashlib.file_digest(f, 'sha256').hexdigest()


def privado(path, nuevo=False):
    p = Path(path).absolute()
    if any(q.is_symlink() or (q / '.git').exists() for q in [p, *p.parents]):
        raise Rechazo(f'{p}: ruta privada fuera de Git y sin enlaces requerida')
    if nuevo and p.exists():
        raise Rechazo(f'{p}: debe ser un destino NUEVO')
    return p


def clave(path):
    p = privado(path)
    if not p.is_file() or p.stat().st_mode & 0o077 or p.stat().st_size < 32:
        raise Rechazo('Clave de respaldo externa 0600/0400 de al menos 32 bytes requerida')
    return p


def requiere_root():
    if os.geteuid() != 0:
        raise Rechazo('Ejecutar como root: preserva propietarios 0/999/1000 y lee material 0400')


def leer_env(path):
    values = {}
    for line in Path(path).read_text().splitlines():
        if '=' in line and not line.lstrip().startswith('#'):
            k, v = line.split('=', 1)
            values[k.strip()] = v.strip()
    return values


def escribir(path, data, mode=0o600, uid=None):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name('.' + path.name + '.tmp')
    tmp.write_bytes(data if isinstance(data, bytes) else data.encode())
    tmp.chmod(mode)
    if uid is not None and os.geteuid() == 0:
        os.chown(tmp, uid, uid)
    os.replace(tmp, path)


def docker_inspect(ids):
    return json.loads(run(['docker', 'inspect', *ids])) if ids else []


def contenedores(proyecto, activos=False):
    args = ['docker', 'ps', '-q', '--filter', 'label=com.docker.compose.project=' + proyecto]
    if not activos:
        args.insert(2, '-a')
    return docker_inspect(run(args).split())


def servicio(c):
    return c['Config']['Labels'].get('com.docker.compose.service')


def esperar_salud(ids, timeout=420):
    fin = time.monotonic() + timeout
    pendientes = set(ids)
    while pendientes and time.monotonic() < fin:
        for c in docker_inspect(list(pendientes)):
            state = c['State']
            salud = (state.get('Health') or {}).get('Status')
            if state['Running'] and salud in (None, 'healthy'):
                pendientes.discard(c['Id'])
            elif not state['Running'] or salud == 'unhealthy':
                raise Rechazo(f'{servicio(c)} no quedó saludable')
        if pendientes:
            time.sleep(3)
    if pendientes:
        raise Rechazo('Tiempo de espera de salud agotado')


# ----------------------------------------------------------------------------- identidad de imágenes
# El ID local depende del almacén: con el snapshotter de containerd es el digest del manifiesto; con overlay2, el de
# la configuración. Por eso se registra también el digest de configuración (leído del manifest.json del tar
# exportado) y una imagen se acepta si coincide cualquiera de los dos.
def imagen_local(ref):
    """ID local de una imagen, o None si no está en el almacén."""
    r = subprocess.run(['docker', 'image', 'inspect', '--format', '{{.Id}}', ref],
                       stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
    return (r.stdout.decode().strip() or None) if r.returncode == 0 else None


def config_de_tar(flujo):
    """Digest de configuración (sha256:…) del manifest.json de un `docker save` (tar o tar.gz, en streaming)."""
    try:
        with tarfile.open(fileobj=flujo, mode='r|*') as tar:
            for m in tar:
                if m.name.lstrip('./') == 'manifest.json' and m.isfile():
                    datos = json.loads(tar.extractfile(m).read())
                    if not isinstance(datos, list) or len(datos) != 1 or not isinstance(datos[0].get('Config'), str):
                        raise Rechazo('manifest.json de la imagen exportada con una forma no esperada')
                    nombre = PurePosixPath(datos[0]['Config']).name.removesuffix('.json')
                    if not re.fullmatch(r'[0-9a-f]{64}', nombre):
                        raise Rechazo('manifest.json de la imagen exportada sin digest de configuración')
                    return 'sha256:' + nombre
    except (tarfile.TarError, OSError, EOFError, json.JSONDecodeError, AttributeError) as error:
        raise Rechazo(f'Imagen exportada ilegible: {type(error).__name__}') from error
    raise Rechazo('La imagen exportada no contiene manifest.json')


def config_de_archivo(path):
    with Path(path).open('rb') as f:
        return config_de_tar(f)


def config_de_imagen(ref):
    proc = subprocess.Popen(['docker', 'save', ref], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
    try:
        return config_de_tar(proc.stdout)
    finally:
        proc.stdout.close()
        if proc.poll() is None:
            proc.kill()
        proc.wait()


def coincide_imagen(ref, esperado):
    """La imagen `ref` cargada es la registrada si su ID local o su digest de configuración coinciden."""
    local = imagen_local(ref)
    if not local:
        return False
    if local in (esperado.get('id'), esperado.get('config')):
        return True
    return bool(esperado.get('config')) and config_de_imagen(ref) == esperado['config']


def exportar_imagen(ref, salida):
    """`docker save` comprimido a un archivo NUEVO 0600, con su .sha256; devuelve SHA-256 y digest de configuración."""
    salida = privado(salida, nuevo=True)
    try:
        with salida.open('xb') as raw, gzip.GzipFile(fileobj=raw, mode='wb', compresslevel=6, mtime=0) as out:
            salida.chmod(0o600)
            proc = subprocess.Popen(['docker', 'save', ref], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
            shutil.copyfileobj(proc.stdout, out, 1 << 20)
            if proc.wait():
                raise Rechazo(f'docker save de {ref} falló')
        config = config_de_archivo(salida)
    except BaseException:
        salida.unlink(missing_ok=True)
        raise
    huella = sha256(salida)
    escribir(salida.with_name(salida.name + '.sha256'), huella + '\n', 0o600)
    return {'sha256': huella, 'config': config}


def cargar_imagen(archivo, huella):
    """Carga una exportación solo si su SHA-256 coincide con el registrado y con su archivo .sha256."""
    archivo = Path(archivo)
    lateral = archivo.with_name(archivo.name + '.sha256')
    if not archivo.is_file() or not lateral.is_file() or lateral.read_text().strip() != huella or sha256(archivo) != huella:
        raise Rechazo(f'Exportación {archivo.name} ausente o con SHA-256 distinto del registrado')
    with gzip.open(archivo, 'rb') as datos:
        proc = subprocess.Popen(['docker', 'load', '--quiet'], stdin=subprocess.PIPE, stdout=subprocess.DEVNULL,
                                stderr=subprocess.DEVNULL)
        try:
            shutil.copyfileobj(datos, proc.stdin, 1 << 20)
        finally:
            proc.stdin.close()
        if proc.wait():
            raise Rechazo(f'docker load de {archivo.name} falló')


# ----------------------------------------------------------------------------- inventario anterior
def clasificar(svc, destino):
    if (svc, destino) in MONTAJES:
        return MONTAJES[(svc, destino)]
    # Archivo montado DENTRO de un directorio clasificado (p. ej. overlay de CA): ruta anidada.
    candidatos = [(d, r) for (s, d), r in MONTAJES.items() if s == svc and destino.startswith(d.rstrip('/') + '/')
                  and r not in ('release', 'efimero', 'base')]
    if candidatos:
        d, r = max(candidatos, key=lambda x: len(x[0]))
        return r + destino[len(d):]
    return None


def inventario_legado(raiz, ignorar=()):
    raiz = privado(raiz)
    meta = json.loads((raiz / 'installation.json').read_text())
    proyecto = meta['project']
    env = leer_env(raiz / 'compose.env')
    servicios = {}
    for c in contenedores(proyecto):
        servicios[servicio(c)] = c
    for requerido in ['mysql', 'app', 'proxy']:
        if requerido not in servicios:
            raise Rechazo(f'Instalación anterior sin contenedor {requerido}')
    entradas, montajes, bloqueos = [], [], []
    for nuevo, anterior in BASE_LEGADO:
        if (raiz / anterior).exists():
            entradas.append((nuevo, raiz / anterior, 'base'))
    for svc, c in sorted(servicios.items()):
        for m in c.get('Mounts', []):
            destino, tipo = m['Destination'], m['Type']
            clase = 'ignorado-lab' if destino in ignorar else clasificar(svc, destino)
            montajes.append({'servicio': svc, 'destino': destino, 'tipo': tipo, 'clase': clase})
            if tipo == 'volume':
                if (svc, destino) != ('mysql', '/var/lib/mysql'):
                    bloqueos.append(f'Volumen no clasificado {svc}:{destino}')
                continue
            if clase is None:
                bloqueos.append(f'Montaje no clasificado {svc}:{destino}')
            elif clase not in ('release', 'efimero', 'base', 'ignorado-lab'):
                entradas.append((clase, Path(m['Source']), f'{svc}:{destino}'))
    no_migrado = sorted(p.name for p in raiz.iterdir()
                        if not any(p.name == a.split('/')[0] for _, a in BASE_LEGADO))
    return {'raiz': raiz, 'proyecto': proyecto, 'env': env, 'meta': meta, 'servicios': servicios,
            'entradas': entradas, 'montajes': montajes, 'bloqueos': bloqueos, 'noMigrado': no_migrado,
            'imagenes': {svc: c['Image'] for svc, c in servicios.items()}}


def expandir(entradas):
    """rel -> origen (archivos) y rel -> origen (directorios); una entrada de directorio posterior
    REEMPLAZA lo recogido bajo su prefijo: resultado = vista efectiva de los contenedores."""
    archivos, directorios = {}, {}
    for rel, origen, _ in entradas:
        origen = Path(origen)
        if origen.is_symlink():
            raise Rechazo(f'Enlace simbólico en material preservado: {rel}')
        if origen.is_dir():
            prefijo = rel.rstrip('/') + '/'
            for k in [k for k in archivos if k.startswith(prefijo)]:
                del archivos[k]
            directorios[rel] = origen
            for hijo in sorted(origen.rglob('*')):
                destino = rel + '/' + str(hijo.relative_to(origen))
                if hijo.is_symlink():
                    raise Rechazo(f'Enlace simbólico en material preservado: {destino}')
                modo = hijo.lstat().st_mode
                if stat.S_ISSOCK(modo) or stat.S_ISFIFO(modo):
                    continue  # IPC efímero: se recrea al arrancar
                if hijo.is_dir():
                    directorios[destino] = hijo
                elif hijo.is_file():
                    archivos[destino] = hijo
        elif origen.is_file():
            archivos[rel] = origen
    for rel in list(archivos):
        partes = PurePosixPath(rel).parents
        for padre in partes:
            if str(padre) != '.' and str(padre) not in directorios:
                directorios[str(padre)] = None
    return archivos, directorios


def tamano(archivos):
    return sum(Path(p).stat().st_size for p in archivos.values())


def base_datos(mysql_id):
    def sql(q):
        return run(['docker', 'exec', mysql_id, 'mysql', '--defaults-extra-file=/run/secrets/root.cnf', '--batch',
                    '--skip-column-names', 'formulario_publico', '-e', q]).strip()
    tablas = sql("SELECT table_name FROM information_schema.tables WHERE table_schema='formulario_publico' "
                 "AND table_type='BASE TABLE' ORDER BY table_name").split()
    conteos = {t: int(sql(f'SELECT COUNT(*) FROM `{t}`')) for t in tablas}
    version = sql('SELECT version FROM flyway_schema_history WHERE success=1 ORDER BY installed_rank DESC LIMIT 1')
    bytes_db = int(sql("SELECT COALESCE(SUM(data_length+index_length),0) FROM information_schema.tables "
                       "WHERE table_schema='formulario_publico'") or 0)
    aceptar, pull = (sql('SELECT accept_new, pull_enabled FROM operation_control WHERE id=1').split() + ['', ''])[:2]
    return {'conteos': conteos, 'flyway': version, 'bytes': bytes_db, 'huellas': huellas(sql),
            'controles': {'aceptarNuevos': aceptar == '1', 'recuperar': pull == '1'}}


def propiedad(texto, clave, defecto):
    """Valor booleano de una clave de application.properties (sin leer ni devolver otros valores)."""
    for linea in texto.splitlines():
        if linea.strip().startswith(clave) and '=' in linea and linea.split('=', 1)[0].strip() == clave:
            return linea.split('=', 1)[1].strip().lower() == 'true'
    return defecto


def arranque_validacion(properties, controles):
    """Regla de arranque de JdbcRecepcionConfiguration.controles bajo el entorno CERRADO: la validación debe
    poder arrancar con los controles CAS del origen tal como están (sin cambiarlos)."""
    texto = Path(properties).read_text() if properties else ''
    entorno = {k.lower().replace('_', '.'): v == 'true' for k, v in CERRADO.items()}
    integracion = entorno.get('publico.integracion.habilitada', propiedad(texto, 'publico.integracion.habilitada', True))
    custodia = propiedad(texto, 'publico.recepcion.custodia-durable-autorizada', False)
    informe = {'integracion': integracion, 'custodiaDurable': custodia, **controles}
    if controles['aceptarNuevos'] and not integracion and not custodia or controles['recuperar'] and not integracion:
        return informe, ['La validación no arrancaría con los controles CAS persistidos (aceptarNuevos/recuperar) '
                         'y la integración cerrada']
    return informe, []


def huellas(sql):
    """CHECKSUM TABLE de MySQL: cambia con inserciones, borrados Y modificaciones de filas existentes."""
    salida = sql('CHECKSUM TABLE ' + ', '.join(f'`{t}`' for t in TABLAS_HUELLA))
    resultado = {}
    for linea in salida.splitlines():
        partes = linea.split('\t')
        if len(partes) == 2:
            resultado[partes[0].split('.', 1)[-1]] = partes[1]
    if set(resultado) != set(TABLAS_HUELLA):
        raise Rechazo('No se pudo calcular la huella de todas las tablas protegidas')
    return resultado


def handshake_tls(cert, key, ca, hostname):
    """Handshake TLS completo en memoria (sin red): servidor con cert+key, cliente que verifica cadena,
    vigencia y nombre contra `ca`, con las reglas de curl/OpenSSL (cadena parcial sí, X509_STRICT no).
    Lanza ssl.SSLError (p. ej. SSLCertVerificationError) o ValueError si no se completa."""
    servidor = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    servidor.load_cert_chain(str(cert), str(key), password=lambda: b'')  # nunca solicita contraseña
    cliente = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)  # CERT_REQUIRED y check_hostname
    cliente.verify_flags = (cliente.verify_flags | ssl.VERIFY_X509_PARTIAL_CHAIN) & ~ssl.VERIFY_X509_STRICT
    cliente.load_verify_locations(cafile=str(ca))
    c_in, c_out, s_in, s_out = (ssl.MemoryBIO() for _ in range(4))
    lados = {'cliente': cliente.wrap_bio(c_in, c_out, server_hostname=hostname),
             'servidor': servidor.wrap_bio(s_in, s_out, server_side=True)}
    listos = set()
    for _ in range(16):
        for nombre, extremo in lados.items():
            if nombre not in listos:
                try:
                    extremo.do_handshake()
                    listos.add(nombre)
                except ssl.SSLWantReadError:
                    pass
        s_in.write(c_out.read())
        c_in.write(s_out.read())
        if len(listos) == 2:
            return
    raise ValueError('handshake TLS incompleto')


def tls_proxy(archivos, hostname):
    """Reproduce, sobre la vista efectiva que se migra, el healthcheck del proxy de infra/formulario/compose.yml:
    la CA elegida según PROXY_CA_SALUD debe verificar pki/proxy/server.crt para FORM_HOSTNAME. Bloquea si no."""
    cert, key = archivos.get('pki/proxy/server.crt'), archivos.get('pki/proxy/server.key')
    ca = next((n for n in PROXY_CA_SALUD if 'pki/proxy/' + n in archivos), None)
    informe = {'caSalud': ca and 'pki/proxy/' + ca, 'hostname': hostname, 'verificado': False}
    if not cert or not key:
        return informe, ['Proxy sin pki/proxy/server.crt o pki/proxy/server.key']
    if not ca:
        return informe, ['Proxy sin CA para su healthcheck (' + ' ni '.join('pki/proxy/' + n for n in PROXY_CA_SALUD) + ')']
    if not hostname:
        return informe, ['FORM_HOSTNAME ausente: no se puede verificar el certificado del proxy']
    try:
        handshake_tls(cert, key, archivos['pki/proxy/' + ca], hostname)
    except (ssl.SSLError, OSError, ValueError) as error:
        motivo = getattr(error, 'verify_message', None) or getattr(error, 'reason', None) or type(error).__name__
        return informe, [f'pki/proxy/{ca} no verifica pki/proxy/server.crt para {hostname} ({motivo}): '
                         'el healthcheck del proxy de la instalación nueva fallaría']
    informe.update(verificado=True, caSha256=sha256(archivos['pki/proxy/' + ca]))
    return informe, []


def plan(a):
    inv = inventario_legado(a.legado, a.ignorar_montaje)
    archivos, _ = expandir(inv['entradas'])
    db = base_datos(inv['servicios']['mysql']['Id'])
    datos = tamano(archivos)
    # Disco del servidor: árbol nuevo + volumen MySQL (~3x datos) + imagen nueva + respaldo local si aplica.
    requerido = datos + 3 * db['bytes'] + int(0.8 * GIB) + (datos + db['bytes'] if a.respaldo_local else 0) + 2 * GIB
    libre = shutil.disk_usage(Path(a.destino).absolute().parent if a.destino else inv['raiz']).free
    limite = int(a.limite_gib * GIB)
    bloqueos = list(inv['bloqueos'])
    if requerido > min(libre, limite):
        bloqueos.append('Espacio insuficiente dentro del límite configurado')
    # Antes de interrumpir nada (transicion ejecuta plan primero): el proxy nuevo debe poder quedar sano.
    proxy_tls, bloqueos_tls = tls_proxy(archivos, inv['env'].get('FORM_HOSTNAME'))
    bloqueos += bloqueos_tls
    # Ídem para la aplicación: la validación cerrada debe arrancar con los controles CAS del origen.
    validacion, bloqueos_validacion = arranque_validacion(archivos.get('config/application.properties'), db['controles'])
    bloqueos += bloqueos_validacion
    identidad = inv['raiz'] / 'pisee/runtime/certsX509-institucional/public.pem'
    return {'proyectoAnterior': inv['proyecto'], 'montajes': inv['montajes'], 'bloqueos': bloqueos,
            'noMigradoPermaneceEnOrigen': inv['noMigrado'], 'archivosPreservados': len(archivos),
            'bytesPreservados': datos, 'baseDatos': db, 'bytesRequeridos': requerido, 'bytesLibres': libre,
            'limiteBytes': limite, 'imagenes': inv['imagenes'], 'proxyTls': proxy_tls, 'arranqueValidacion': validacion,
            'piseeIdentidad': sha256(identidad) if identidad.is_file() else None}


# ----------------------------------------------------------------------------- formato de respaldo
class Lector:
    def __init__(self, f):
        self.f, self.h = f, hashlib.sha256()

    def read(self, n=-1):
        data = self.f.read(n)
        self.h.update(data)
        return data


def gpg(home, passfile, *args):
    return ['gpg', '--no-options', '--homedir', str(home), '--batch', '--yes', '--pinentry-mode', 'loopback',
            '--passphrase-file', str(passfile), *args]


def escribir_respaldo(salida, passfile, archivos, directorios, extra, meta):
    """TAR -> gzip -> GPG AES256 directo a `salida`; nada en claro salvo `extra` (volcado SQL 0600)."""
    salida = privado(salida, nuevo=True)
    with tempfile.TemporaryDirectory(prefix='.formulario-gpg-', dir=salida.parent) as home:
        os.chmod(home, 0o700)
        proc = subprocess.Popen(gpg(home, passfile, '--symmetric', '--cipher-algo', 'AES256', '--compress-algo', 'none',
                                    '--output', str(salida)), stdin=subprocess.PIPE, stderr=subprocess.DEVNULL)
        manifiesto = {'schema': ESQUEMA, **meta, 'archivos': {}, 'directorios': {}}
        try:
            with gzip.GzipFile(fileobj=proc.stdin, mode='wb', compresslevel=6, mtime=0) as gz, \
                    tarfile.open(fileobj=gz, mode='w|', format=tarfile.PAX_FORMAT) as tar:
                for rel in sorted(directorios):
                    origen = directorios[rel]
                    st = origen.stat() if origen else None
                    info = tarfile.TarInfo('payload/' + rel)
                    info.type, info.mode = tarfile.DIRTYPE, stat.S_IMODE(st.st_mode) if st else 0o700
                    info.uid = info.gid = 0
                    manifiesto['directorios'][rel] = {'mode': info.mode, 'uid': st.st_uid if st else 0,
                                                      'gid': st.st_gid if st else 0}
                    tar.addfile(info)
                for rel, origen in sorted({**archivos, **extra}.items()):
                    st = Path(origen).stat()
                    info = tarfile.TarInfo(('payload/' + rel) if rel in archivos else rel)
                    info.size, info.mode, info.uid, info.gid, info.mtime = st.st_size, 0o600, 0, 0, int(st.st_mtime)
                    with Path(origen).open('rb') as f:
                        lector = Lector(f)
                        tar.addfile(info, lector)
                        if f.read(1):
                            raise Rechazo(f'{rel} cambió durante el respaldo; detener escritores')
                    manifiesto['archivos'][rel] = {'sha256': lector.h.hexdigest(), 'size': st.st_size,
                                                   'mode': stat.S_IMODE(st.st_mode), 'uid': st.st_uid, 'gid': st.st_gid}
                data = json.dumps(manifiesto, sort_keys=True, indent=1).encode()
                info = tarfile.TarInfo('manifest.json')
                info.size, info.mode = len(data), 0o600
                tar.addfile(info, io.BytesIO(data))
            proc.stdin.close()
            if proc.wait():
                raise Rechazo('Cifrado GPG rechazado')
        except BaseException:
            if proc.poll() is None:
                proc.kill()
            if salida.exists():
                salida.unlink()
            raise
    salida.chmod(0o600)
    escribir(salida.with_name(salida.name + '.sha256'), sha256(salida) + '\n', 0o600)
    return manifiesto


def leer_respaldo(archivo, passfile, destino=None):
    """Descifra hasta EOF, comprueba SHA externo, integridad GPG y cada archivo contra el manifiesto.
    Con `destino`, extrae (0600/0700) sin seguir rutas fuera de él."""
    archivo = privado(archivo)
    lateral = archivo.with_name(archivo.name + '.sha256')
    if not lateral.is_file() or lateral.read_text().strip() != sha256(archivo):
        raise Rechazo('SHA-256 del respaldo no coincide con su archivo .sha256')
    with tempfile.TemporaryDirectory(prefix='.formulario-gpg-', dir=(destino or archivo).parent) as home:
        os.chmod(home, 0o700)
        proc = subprocess.Popen(gpg(home, passfile, '--decrypt', str(archivo)), stdout=subprocess.PIPE,
                                stderr=subprocess.DEVNULL)
        vistos, directorios, manifiesto = {}, set(), None
        try:
            with tarfile.open(fileobj=proc.stdout, mode='r|gz') as tar:
                for m in tar:
                    nombre = PurePosixPath(m.name)
                    if nombre.is_absolute() or '..' in nombre.parts or not (m.isfile() or m.isdir()):
                        raise Rechazo('Miembro de respaldo no permitido')
                    if m.name == 'manifest.json':
                        manifiesto = json.loads(tar.extractfile(m).read())
                        continue
                    rel = str(PurePosixPath(*nombre.parts[1:])) if nombre.parts[0] == 'payload' else m.name
                    if m.isdir():
                        directorios.add(rel)
                        if destino:
                            (destino / 'payload' / rel).mkdir(mode=0o700, parents=True, exist_ok=True)
                        continue
                    origen = tar.extractfile(m)
                    h = hashlib.sha256()
                    salida = None
                    if destino:
                        ruta = destino / (('payload/' + rel) if nombre.parts[0] == 'payload' else rel)
                        ruta.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
                        salida = os.fdopen(os.open(ruta, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), 'wb')
                    try:
                        while bloque := origen.read(1 << 20):
                            h.update(bloque)
                            if salida:
                                salida.write(bloque)
                    finally:
                        if salida:
                            salida.close()
                    vistos[rel] = h.hexdigest()
            proc.stdout.close()
            if proc.wait():
                raise Rechazo('Descifrado o integridad GPG fallidos')
        except (tarfile.TarError, OSError, EOFError, json.JSONDecodeError) as error:
            raise Rechazo(f'Respaldo ilegible: {type(error).__name__}') from error
        finally:
            if proc.poll() is None:
                proc.kill()
    if not manifiesto or manifiesto.get('schema') != ESQUEMA:
        raise Rechazo('Manifiesto ausente o de otro formato')
    esperados = {k: v['sha256'] for k, v in manifiesto['archivos'].items()}
    if vistos != esperados or directorios != set(manifiesto['directorios']):
        raise Rechazo('Contenido del respaldo no coincide con su manifiesto')
    return manifiesto


# ----------------------------------------------------------------------------- respaldo
def volcar(mysql_id, carpeta):
    destino = Path(carpeta) / 'database.sql'
    with destino.open('xb') as f:
        os.chmod(destino, 0o600)
        run(['docker', 'exec', mysql_id, 'mysqldump', '--defaults-extra-file=/run/secrets/root.cnf',
             '--single-transaction', '--quick', '--hex-blob', '--routines', '--triggers', '--events',
             '--no-tablespaces', '--set-gtid-purged=OFF', '--default-character-set=utf8mb4', 'formulario_publico'],
            stdout=f)
    return destino


def detener(ids):
    if ids:
        run(['docker', 'stop', '--time', '40', *ids])


def respaldar_legado(legado, salida, passfile, mantenimiento, reanudar=True, ignorar=()):
    inv = inventario_legado(legado, ignorar)
    if inv['bloqueos']:
        raise Rechazo('Inventario con bloqueos: ' + '; '.join(inv['bloqueos']))
    activos = [inv['servicios'][s]['Id'] for s in ESCRITORES if s in inv['servicios']
               and inv['servicios'][s]['State']['Running']]
    if activos and not mantenimiento:
        raise Rechazo('Respaldo consistente requiere --mantenimiento (detiene proxy, app y PISEE)')
    mysql = inv['servicios']['mysql']['Id']
    salida = privado(salida, nuevo=True)
    detenidos = []
    try:
        detener(activos)
        detenidos = activos
        archivos, directorios = expandir(inv['entradas'])  # releer tras detener escritores
        with tempfile.TemporaryDirectory(prefix='.formulario-sql-', dir=salida.parent) as carpeta:
            os.chmod(carpeta, 0o700)
            dump = volcar(mysql, carpeta)
            db = base_datos(mysql)
            pem = archivos.get(PISEE_PEM)
            meta = {'origen': 'legado', 'proyectoOrigen': inv['proyecto'], 'creado': ahora(),
                    'hostname': inv['env'].get('FORM_HOSTNAME'), 'puerto': inv['env'].get('FORM_HTTPS_PORT'),
                    'saludPath': inv['env'].get('FORM_HEALTH_PATH', '/acceso-temporal/salud'), 'imagenes': inv['imagenes'], 'baseDatos': db, 'montajes': inv['montajes'],
                    'piseeIdentidad': sha256(pem) if pem else None}
            manifiesto = escribir_respaldo(salida, passfile, archivos, directorios, {'database.sql': dump}, meta)
    finally:
        if reanudar and detenidos:
            arrancar_ids(list(reversed(detenidos)))
    leer_respaldo(salida, passfile)  # verificación completa antes de declarar éxito
    return resumen_respaldo(salida, manifiesto)


def resumen_respaldo(salida, manifiesto):
    return {'archivo': str(salida), 'sha256': sha256(salida), 'archivos': len(manifiesto['archivos']),
            'baseDatos': {'flyway': manifiesto['baseDatos']['flyway'],
                          'conteos': {t: manifiesto['baseDatos']['conteos'].get(t) for t in DATOS_CIUDADANOS}},
            'piseeIdentidad': manifiesto.get('piseeIdentidad'), 'verificado': True}


def ahora():
    return datetime.datetime.now(datetime.timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')


def sello_utc():
    return datetime.datetime.now(datetime.timezone.utc).strftime('%Y%m%dT%H%M%SZ')


def arrancar_ids(ids):
    if ids:
        run(['docker', 'start', *ids])
        esperar_salud(ids)


# ----------------------------------------------------------------------------- instalación nueva
class Instalacion:
    def __init__(self, raiz):
        self.raiz = privado(raiz)
        self.datos = json.loads((self.raiz / 'instalacion.json').read_text())
        self.env = leer_env(self.raiz / 'formulario.env')
        self.proyecto = self.env['COMPOSE_PROJECT_NAME']

    def compose(self, *args, validacion=False, check=True):
        archivos = [self.raiz / 'infra/compose.yml', *[Path(p) for p in self.datos.get('overlays', [])]]
        if validacion:
            archivos.append(self.raiz / 'infra/validacion.yml')
        cmd = ['docker', 'compose', '--project-name', self.proyecto, '--env-file', str(self.raiz / 'formulario.env')]
        for f in archivos:
            cmd += ['-f', str(f)]
        return run([*cmd, *args], check=check)

    def contenedor(self, svc):
        for c in contenedores(self.proyecto):
            if servicio(c) == svc:
                return c
        return None

    def sql(self, q):
        c = self.contenedor('mysql')
        return run(['docker', 'exec', c['Id'], 'mysql', '--defaults-extra-file=/run/secrets/root.cnf', '--batch',
                    '--skip-column-names', 'formulario_publico', '-e', q]).strip()

    def guardar(self):
        escribir(self.raiz / 'instalacion.json', json.dumps(self.datos, indent=2, sort_keys=True) + '\n', 0o600)


def red_libre(subred, propias=()):
    red = ipaddress.ip_network(subred)
    if not red.is_private:
        raise Rechazo(f'{subred}: subred privada requerida')
    for nid in run(['docker', 'network', 'ls', '-q']).split():
        info = docker_inspect([nid])[0] if nid else {}
        if info.get('Name') in propias:
            continue
        for cfg in (info.get('IPAM') or {}).get('Config') or []:
            if cfg.get('Subnet') and red.overlaps(ipaddress.ip_network(cfg['Subnet'], strict=False)):
                raise Rechazo(f'{subred} se superpone con la red Docker {info.get("Name")}')
    return red


def generar_env(raiz, manifiesto, a):
    salida = ipaddress.ip_network(a.subred_salida)
    pisee = ipaddress.ip_network(a.subred_pisee)
    hosts_pisee = list(pisee.hosts())
    imagenes = dict(manifiesto.get('imagenes', {}))
    for svc, valor in [('app', a.imagen_app), ('proxy', a.imagen_proxy), ('pisee', a.imagen_pisee),
                       ('mysql', a.imagen_mysql), ('antivirus', a.imagen_antivirus), ('inspector', a.imagen_inspector)]:
        if valor:
            imagenes[svc] = valor
    faltan = [s for s in ['app', 'proxy', 'pisee', 'mysql', 'antivirus', 'inspector'] if not imagenes.get(s)]
    if faltan:
        raise Rechazo('Imágenes sin definir: ' + ', '.join(faltan))
    valores = {
        'COMPOSE_PROJECT_NAME': a.proyecto, 'FORMULARIO_RAIZ': str(raiz),
        'FORM_HOSTNAME': a.hostname or manifiesto.get('hostname'), 'FORM_HTTPS_PORT': str(a.puerto or manifiesto.get('puerto')),
        'FORM_VALIDACION_PORT': str(a.puerto_validacion), 'FORM_IMAGE': imagenes['app'],
        # Con contraseña temporal activa, /api/session no responde 200 sin acceso: salud mínima propia.
        'FORM_HEALTH_PATH': manifiesto.get('saludPath') or '/acceso-temporal/salud',
        'PROXY_IMAGE': imagenes['proxy'], 'PISEE_IMAGE': imagenes['pisee'], 'MYSQL_IMAGE': imagenes['mysql'],
        'ANTIVIRUS_IMAGE': imagenes['antivirus'], 'INSPECTOR_IMAGE': imagenes['inspector'],
        'SALIDA_SUBNET': str(salida), 'FORM_TRUSTED_PROXIES': f'{next(salida.hosts())}/32',
        'PISEE_SUBNET': str(pisee), 'PISEE_NODE_IPV4': str(hosts_pisee[1]), 'PISEE_BACKEND_IPV4': str(hosts_pisee[2]),
        'PISEE_IDENTIDAD': manifiesto.get('piseeIdentidad') or 'sin-identidad',
    }
    if not valores['FORM_HOSTNAME'] or valores['FORM_HTTPS_PORT'] in ('None', ''):
        raise Rechazo('Hostname y puerto público requeridos')
    escribir(raiz / 'formulario.env', ''.join(f'{k}={v}\n' for k, v in valores.items()), 0o600)
    return valores


def caddyfile_validacion(texto):
    """Caddyfile productivo + bloqueo de /integracion y /operacion justo tras el bloqueo @private (antes de todo
    `handle`, por lo que ninguna solicitud de esas rutas llega a la aplicación). Ancla ausente o repetida: rechazo."""
    if texto.count(ANCLA_CADDY) != 1:
        raise Rechazo('Caddyfile sin el bloqueo @private esperado: no se puede derivar el proxy de validación')
    return texto.replace(ANCLA_CADDY, ANCLA_CADDY + BLOQUE_CADDY_VALIDACION)


def generar_validacion(raiz):
    escribir(raiz / 'infra/Caddyfile.validacion', caddyfile_validacion((raiz / 'infra/Caddyfile').read_text()), 0o644)
    entorno = ''.join(f'      {k}: "{v}"\n' for k, v in CERRADO.items())
    escribir(raiz / 'infra/validacion.yml',
             '# Validación: puerto alternativo, sin nodo PISEE, recepción/retiradas cerradas, integración y operación\n'
             '# inaccesibles (proxy y aplicación); controles CAS del origen sin cambios.\n'
             'services:\n'
             '  app:\n'
             # !override REEMPLAZA las dependencias (sin pisee); !reset las vaciaba e ignoraba esta lista, y la app
             # arrancaba antes que ClamAV (CargasMultimedia: SocketException; ensayo 2 en DDN-UBUNTU).
             '    depends_on: !override\n'
             '      mysql: {condition: service_healthy}\n'
             '      antivirus: {condition: service_healthy}\n'
             '      inspector: {condition: service_healthy}\n'
             '    environment:\n' + entorno +
             '  proxy:\n'
             '    ports: !override ["127.0.0.1:${FORM_VALIDACION_PORT}:8443"]\n'
             '    volumes: !override\n'
             '      - ${FORMULARIO_RAIZ}/infra/Caddyfile.validacion:/etc/caddy/Caddyfile:ro\n'
             '      - ${FORMULARIO_RAIZ}/pki/proxy:/run/pki:ro\n', 0o644)


def sondear_proxy_validacion(raiz, hostname, puerto, rutas=RUTAS_CERRADAS_VALIDACION, salud='/acceso-temporal/salud',
                             direccion='127.0.0.1'):
    """Por el puerto de validación publicado: la salud responde 200 y cada ruta cerrada 503 SIN la cabecera de la
    aplicación (lo respondió el proxy: la solicitud no llegó a la app). TLS estricto con la CA del healthcheck."""
    ca = next((raiz / 'pki/proxy' / n for n in PROXY_CA_SALUD if (raiz / 'pki/proxy' / n).is_file()), None)
    if not ca:
        return {}, ['Sin CA del proxy para sondear la validación']
    contexto = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
    contexto.verify_flags = (contexto.verify_flags | ssl.VERIFY_X509_PARTIAL_CHAIN) & ~ssl.VERIFY_X509_STRICT
    contexto.load_verify_locations(cafile=str(ca))
    resultados, problemas = {}, []

    def pedir(metodo, ruta):
        conn = http.client.HTTPSConnection(hostname, int(puerto), context=contexto, timeout=20)
        conn.sock = contexto.wrap_socket(socket.create_connection((direccion, int(puerto)), timeout=20), server_hostname=hostname)
        try:
            conn.request(metodo, ruta, body=b'{}' if metodo != 'GET' else None,
                         headers={'Host': hostname, 'Content-Type': 'application/json'})
            r = conn.getresponse()
            r.read(4096)
            return r.status, (r.getheader(CABECERA_VALIDACION) or '')
        finally:
            conn.close()
    try:
        estado, _ = pedir('GET', salud)
        resultados['GET ' + salud] = estado
        if estado != 200:
            problemas.append(f'Proxy de validación sin salud ({estado})')
        for metodo, ruta in rutas:
            estado, cabecera = pedir(metodo, ruta)
            resultados[f'{metodo} {ruta}'] = estado
            if estado != 503 or cabecera:
                problemas.append(f'Proxy de validación no bloquea {metodo} {ruta} ({estado}{", llegó a la app" if cabecera else ""})')
    except (OSError, ssl.SSLError) as error:
        problemas.append(f'Proxy de validación inaccesible: {type(error).__name__}')
    return resultados, problemas


def app_en_validacion(contenedor):
    """La validación cerrada nunca debe quedar en producción: SIGER no podría reclamar ni confirmar."""
    return bool(contenedor) and 'FORMULARIO_VALIDACION_CERRADA=true' in (contenedor.get('Config', {}).get('Env') or [])


def sondear_app_validacion(proxy_id, rutas=RUTAS_CERRADAS_VALIDACION):
    """Directo a la aplicación (desde el contenedor proxy, sin pasar por Caddy): cada ruta cerrada debe responder
    503 con la cabecera de ValidacionCerradaFilter. Nunca envía credenciales."""
    resultados, problemas = {}, []
    for metodo, ruta in rutas:
        salida = run(['docker', 'exec', proxy_id, 'curl', '--silent', '--show-error', '--max-time', '15', '--output', '/dev/null',
                      '--dump-header', '-', '--cacert', '/run/pki/ca.crt', '--request', metodo, '--header',
                      'Content-Type: application/json', *(['--data', '{}'] if metodo != 'GET' else []),
                      'https://app:8443' + ruta], check=False)
        lineas = [l.strip() for l in salida.splitlines() if l.strip()]
        estado = next((int(l.split()[1]) for l in lineas if l.upper().startswith('HTTP/') and len(l.split()) > 1), None)
        cerrada = any(l.lower().startswith(CABECERA_VALIDACION + ':') and l.split(':', 1)[1].strip() == 'cerrada' for l in lineas)
        resultados[f'{metodo} {ruta}'] = estado
        if estado != 503 or not cerrada:
            problemas.append(f'La aplicación de validación no cierra {metodo} {ruta} ({estado})')
    return resultados, problemas


def instalar_infra(raiz):
    if not (PAQUETE / INFRA['compose.yml']).is_file():
        raise Rechazo('Ejecutar desde el paquete o repositorio (falta infra/formulario/compose.yml)')
    for nombre, origen in INFRA.items():
        escribir(raiz / 'infra' / nombre, (PAQUETE / origen).read_bytes(), 0o644)
    escribir(raiz / 'bin/formulario.py', Path(__file__).read_bytes(), 0o700)
    generar_validacion(raiz)


def ajustar_pisee(raiz, backend_ip):
    """Solo la IP permitida del backend cambia (red nueva); credenciales e identidad intactas."""
    config = raiz / 'pisee/config.json'
    if not config.is_file():
        return False
    data = json.loads(config.read_text())
    seguridad = data.get('servidores', {}).get('interno', {}).get('seguridad')
    if not isinstance(seguridad, dict) or 'ipPermitidas' not in seguridad:
        raise Rechazo('Config PISEE sin servidores.interno.seguridad.ipPermitidas')
    seguridad['ipPermitidas'] = ['127.0.0.1', backend_ip]
    st = config.stat()
    escribir(config, json.dumps(data, indent=2), stat.S_IMODE(st.st_mode))
    if os.geteuid() == 0:
        os.chown(config, st.st_uid, st.st_gid)
    return True


def restaurar(a):
    requiere_root()
    archivo, passfile = privado(a.archivo), clave(a.clave)
    raiz = privado(a.raiz, nuevo=True)
    red_libre(a.subred_salida)
    red_libre(a.subred_pisee)
    tmp = raiz.with_name('.' + raiz.name + '.restaurando')
    if tmp.exists():
        raise Rechazo(f'{tmp} existe: restauración previa interrumpida, revisar a mano')
    tmp.mkdir(mode=0o700)
    manifiesto = leer_respaldo(archivo, passfile, tmp)
    if manifiesto.get('cambioAutorizadoAbierto'):
        shutil.rmtree(tmp)
        raise Rechazo('El respaldo se tomó con un cambio autorizado abierto: restauración cancelada sin cambios '
                      '(usar un respaldo tomado con el cambio cerrado)')
    payload = tmp / 'payload'
    for rel, m in sorted(manifiesto['directorios'].items(), key=lambda x: -len(x[0])):
        p = payload / rel
        p.mkdir(parents=True, exist_ok=True)
        os.chown(p, m['uid'], m['gid'])
        p.chmod(m['mode'])
    for rel, m in manifiesto['archivos'].items():
        if rel == 'database.sql':
            continue
        p = payload / rel
        os.chown(p, m['uid'], m['gid'])
        p.chmod(m['mode'])
    sql = tmp / 'database.sql'
    os.replace(payload, raiz)
    raiz.chmod(0o700)
    for ipc in ['ipc/inspector', 'ipc/antivirus']:
        (raiz / ipc).mkdir(parents=True, exist_ok=True)
        os.chown(raiz / ipc, 1000, 1000)
        (raiz / ipc).chmod(0o700)
    os.chown(raiz / 'ipc', 1000, 1000)
    instalar_infra(raiz)
    valores = generar_env(raiz, manifiesto, a)
    ajustar_pisee(raiz, valores['PISEE_BACKEND_IPV4'])
    escribir(raiz / 'registro/origen-manifiesto.json', json.dumps(manifiesto, sort_keys=True), 0o600)
    inst = {'version': 1, 'creada': ahora(), 'desde': {'archivo': str(archivo), 'sha256': sha256(archivo),
            'origen': manifiesto.get('origen'), 'proyectoOrigen': manifiesto.get('proyectoOrigen')},
            'overlays': [str(Path(o).absolute()) for o in a.overlay], 'piseeIdentidad': manifiesto.get('piseeIdentidad'),
            'paqueteCommit': commit_paquete()}
    if manifiesto.get('cambiosAutorizados'):
        inst['cambiosAutorizados'] = manifiesto['cambiosAutorizados']
    escribir(raiz / 'instalacion.json', json.dumps(inst, indent=2, sort_keys=True) + '\n', 0o600)
    n = Instalacion(raiz)
    n.compose('up', '-d', '--wait', '--wait-timeout', '300', 'mysql')
    with sql.open('rb') as f:
        run(['docker', 'exec', '-i', n.contenedor('mysql')['Id'], 'mysql', '--defaults-extra-file=/run/secrets/root.cnf',
             'formulario_publico'], stdin=f)
    importado = {t: int(n.sql(f'SELECT COUNT(*) FROM `{t}`')) for t in manifiesto['baseDatos']['conteos']}
    if importado != manifiesto['baseDatos']['conteos']:
        raise Rechazo('Conteos importados distintos del respaldo')
    n.compose('--profile', 'migracion', 'run', '--rm', 'migrar')
    # Línea base para demostrar después que no hay datos nuevos (la app aún no se ha iniciado).
    escribir(raiz / 'registro/linea-base.json', json.dumps({'creada': ahora(), 'huellas': huellas(n.sql)}, sort_keys=True), 0o600)
    shutil.rmtree(tmp)
    return {'raiz': str(raiz), 'proyecto': n.proyecto, 'flywayAntes': manifiesto['baseDatos']['flyway'],
            'flywayDespues': n.sql('SELECT version FROM flyway_schema_history WHERE success=1 '
                                   'ORDER BY installed_rank DESC LIMIT 1'),
            'conteosIguales': True, 'archivosRestaurados': len(manifiesto['archivos']) - 1}


def manifiesto_paquete():
    """manifiesto.json del paquete de release desde el que se ejecuta la herramienta, o None (repositorio)."""
    manifest = PAQUETE.parent / 'manifiesto.json'
    return json.loads(manifest.read_text()) if manifest.is_file() else None


def commit_paquete():
    manifest = manifiesto_paquete()
    if manifest is not None:
        return manifest.get('commit')
    r =subprocess.run(['git', '-C', str(PAQUETE), 'rev-parse', 'HEAD'], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
    return r.stdout.decode().strip() or None


def nodos_pisee_en_conflicto(identidad, proyecto):
    """Contenedores ACTIVOS de otros proyectos con la misma identidad PISEE (etiqueta o certificado)."""
    conflictos = []
    for c in docker_inspect(run(['docker', 'ps', '-q']).split()):
        if c['Config']['Labels'].get('com.docker.compose.project') == proyecto:
            continue
        if c['Config']['Labels'].get('cl.ddn.formulario.pisee-identidad') == identidad:
            conflictos.append(c['Name'])
            continue
        for m in c.get('Mounts', []):
            if m.get('Destination') == '/opt/pisee':
                pem = Path(m['Source']) / 'certsX509-institucional/public.pem'
                if pem.is_file() and sha256(pem) == identidad:
                    conflictos.append(c['Name'])
    return conflictos


def arrancar(a):
    n = Instalacion(a.raiz)
    if a.validacion:
        n.compose('up', '-d', '--wait', '--wait-timeout', '300', 'mysql', 'antivirus', 'inspector', 'app', 'proxy',
                  validacion=True)
        return {'modo': 'validacion', 'puerto': n.env['FORM_VALIDACION_PORT'], 'pisee': 'no iniciado'}
    conflictos = nodos_pisee_en_conflicto(n.env['PISEE_IDENTIDAD'], n.proyecto)
    if conflictos:
        raise Rechazo('Otro nodo PISEE activo con la misma identidad: ' + ', '.join(conflictos))
    n.compose('up', '-d', '--wait', '--wait-timeout', '300')
    return {'modo': 'produccion', 'puerto': n.env['FORM_HTTPS_PORT'], 'pisee': 'iniciado'}


def detener_instalacion(a):
    n = Instalacion(a.raiz)
    n.compose('stop', '--timeout', '40')
    return {'detenida': n.proyecto}


def problemas_servicios(salud, validacion):
    """Validación: todo salvo PISEE, que NO debe estar activo. Producción: los seis servicios sanos."""
    requeridos = [s for s in SERVICIOS if not (validacion and s == 'pisee')]
    problemas = []
    faltan = [s for s in requeridos if s not in salud]
    if faltan:
        problemas.append('Servicios ausentes: ' + ', '.join(faltan))
    enfermos = [s for s in requeridos if s in salud and salud[s] != 'healthy']
    if enfermos:
        problemas.append('Servicios no saludables: ' + ', '.join(enfermos))
    if validacion and 'pisee' in salud:
        problemas.append('Nodo PISEE activo durante la validación')
    return problemas


def verificar(a):
    validacion = bool(getattr(a, 'validacion', False))
    n = Instalacion(a.raiz)
    manifiesto = json.loads((n.raiz / 'registro/origen-manifiesto.json').read_text())
    problemas = []
    abierto = cambio_abierto(n.datos)
    if abierto:
        problemas.append(f'Cambio autorizado {abierto["id"]} abierto (cerrarlo con cambio-autorizado cerrar)')
    for rel, m in manifiesto['archivos'].items():
        if rel == 'database.sql' or rel.startswith(MUTABLES):
            continue
        p = n.raiz / rel
        # Las rutas autorizables valen con la huella de su último cambio cerrado; propietario y modo, los del manifiesto.
        esperada = huella_autorizada(n.datos, rel, m) if rel in AUTORIZABLES else m['sha256']
        if not p.is_file():
            problemas.append('Falta ' + rel)
        elif sha256(p) != esperada or p.stat().st_uid != m['uid'] or stat.S_IMODE(p.stat().st_mode) != m['mode']:
            problemas.append('Distinto ' + rel)
    for rel, m in manifiesto['archivos'].items():
        if rel.startswith('store/') and not (n.raiz / rel).is_file():
            problemas.append('Custodia incompleta')
            break
    conteos = {t: int(n.sql(f'SELECT COUNT(*) FROM `{t}`')) for t in DATOS_CIUDADANOS}
    for t, v in conteos.items():
        if v < manifiesto['baseDatos']['conteos'].get(t, 0):
            problemas.append(f'Menos filas en {t} que en el origen')
    fallidas = int(n.sql('SELECT COUNT(*) FROM flyway_schema_history WHERE success=0'))
    if fallidas:
        problemas.append('Migraciones fallidas')
    salud = {}
    for c in contenedores(n.proyecto, activos=True):
        salud[servicio(c)] = (c['State'].get('Health') or {}).get('Status', 'running')
    salud.pop('migrar', None)
    problemas += problemas_servicios(salud, validacion)
    puerta = None
    if n.proyecto + '_salida' in run(['docker', 'network', 'ls', '--format', '{{.Name}}']).split():
        red = docker_inspect([n.proyecto + '_salida'])
        puerta = (red[0]['IPAM']['Config'] or [{}])[0].get('Gateway')
    if not puerta:
        problemas.append('Red salida ausente o sin puerta de enlace')
    elif n.env['FORM_TRUSTED_PROXIES'] != f'{puerta}/32':
        problemas.append('FORM_TRUSTED_PROXIES no coincide con la puerta de enlace de salida')
    if 'pisee' in salud:
        if nodos_pisee_en_conflicto(n.env['PISEE_IDENTIDAD'], n.proyecto):
            problemas.append('Dos nodos PISEE activos con la misma identidad')
    if not validacion and app_en_validacion(n.contenedor('app')):
        problemas.append('La aplicación productiva conserva FORMULARIO_VALIDACION_CERRADA (integración cerrada)')
    cierre = None
    if validacion and not problemas_servicios(salud, validacion):
        # Integración y operación inaccesibles en las dos capas (proxy y aplicación); controles CAS intactos.
        proxy_r, proxy_p = sondear_proxy_validacion(n.raiz, n.env['FORM_HOSTNAME'], n.env['FORM_VALIDACION_PORT'],
                                                    salud=n.env.get('FORM_HEALTH_PATH', '/acceso-temporal/salud'))
        app_r, app_p = sondear_app_validacion(n.contenedor('proxy')['Id'])
        cierre = {'proxy': proxy_r, 'app': app_r}
        problemas += proxy_p + app_p
    return {'proyecto': n.proyecto, 'modo': 'validacion' if validacion else 'produccion', 'problemas': problemas,
            'conteos': conteos, 'salud': salud, 'puertaSalida': puerta, 'cierreValidacion': cierre,
            # Dato informativo: su ausencia no es un problema de la instalación.
            'respaldoAutomatico': ultimo_automatico(n.raiz), 'ok': not problemas}


# ----------------------------------------------------------------------------- transición y reversión
def systemctl(*args):
    if os.geteuid() != 0 or not shutil.which('systemctl'):
        return 'omitido'
    return 'ok' if subprocess.run(['systemctl', *args], stdout=subprocess.DEVNULL,
                                  stderr=subprocess.DEVNULL).returncode == 0 else 'fallo'


def estado_unidad(nombre):
    if os.geteuid() != 0 or not shutil.which('systemctl'):
        return 'omitido'
    r = subprocess.run(['systemctl', 'is-enabled', nombre], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
    return r.stdout.decode().strip() or 'desconocido'


def exigir_unidad(accion, nombre, sin_systemd):
    """enable/disable comprobado: el estado final debe ser enabled/disabled. Un fallo siempre bloquea;
    'omitido' (sin systemctl o sin root) solo se acepta con --sin-systemd (laboratorio)."""
    resultado = systemctl(accion, nombre)
    if resultado == 'omitido':
        if sin_systemd:
            return 'omitido'
        raise Rechazo(f'systemd no disponible para {accion} {nombre}')
    esperado = 'enabled' if accion == 'enable' else 'disabled'
    estado = estado_unidad(nombre)
    if resultado != 'ok' or estado != esperado:
        raise Rechazo(f'systemctl {accion} {nombre} no dejó la unidad {esperado} (estado: {estado})')
    return 'ok'


UNIDAD_NUEVA = Path('/etc/systemd/system/formulario.service')


def unidad_nueva(n, accion, sin_systemd=False):
    if accion == 'instalar':
        if os.geteuid() != 0 or not shutil.which('systemctl'):
            if sin_systemd:
                return 'omitido'
            raise Rechazo('systemd no disponible para instalar formulario.service')
        texto = (n.raiz / 'infra/formulario.service').read_text().replace('/srv/formulario', str(n.raiz))
        escribir(UNIDAD_NUEVA, texto, 0o644)
        if systemctl('daemon-reload') != 'ok':
            raise Rechazo('systemctl daemon-reload falló')
        return exigir_unidad('enable', 'formulario.service', sin_systemd)
    if not UNIDAD_NUEVA.exists():
        return 'no-instalada'
    return exigir_unidad('disable', 'formulario.service', sin_systemd)


def preflight_systemd(a):
    """Antes de interrumpir nada: unidad anterior habilitada y formulario.service inexistente."""
    if os.geteuid() != 0 or not shutil.which('systemctl'):
        if a.sin_systemd:
            return
        raise Rechazo('systemd no disponible: la transición productiva lo requiere')
    if estado_unidad(a.unidad_legado) != 'enabled':
        raise Rechazo(f'{a.unidad_legado} no está habilitada (estado: {estado_unidad(a.unidad_legado)})')
    if UNIDAD_NUEVA.exists():
        raise Rechazo(f'{UNIDAD_NUEVA} ya existe: revisar antes de transicionar')


def detener_nueva(n):
    """Detiene la instalación nueva y COMPRUEBA que ningún contenedor suyo sigue activo. Nunca borra nada."""
    try:
        n.compose('stop', '--timeout', '40')
    except Rechazo:
        pass  # se decide por el estado observado, no por el código de salida
    activos = [servicio(c) or c.get('Name') for c in contenedores(n.proyecto, activos=True)]
    if activos:
        raise Rechazo('No se pudo detener la instalación nueva (activos: ' + ', '.join(map(str, activos))
                      + '); origen sin reanudar')
    return 'detenida'


def legado_arriba(legado, unidad, sin_systemd=False, identidad=None):
    inv = inventario_legado(legado)
    if identidad:
        conflictos = nodos_pisee_en_conflicto(identidad, inv['proyecto'])
        if conflictos:
            raise Rechazo('Nodo PISEE con la misma identidad aún activo (' + ', '.join(conflictos)
                          + '); origen sin reanudar')
    ids = [inv['servicios'][s]['Id'] for s in ORDEN_ARRANQUE if s in inv['servicios']]
    arrancar_ids(ids)
    return exigir_unidad('enable', unidad, sin_systemd)


def escritores(n):
    return [c['Id'] for s in ESCRITORES if (c := n.contenedor(s)) and c['State']['Running']]


def cambios_desde_linea_base(n):
    """Tablas protegidas cuyo contenido difiere de la línea base. Falla (Rechazo) si no puede demostrarlo."""
    base = n.raiz / 'registro/linea-base.json'
    if not base.is_file():
        raise Rechazo('Sin línea base: no se puede demostrar que no hay datos nuevos')
    c = n.contenedor('mysql')
    if not c or not c['State']['Running']:
        raise Rechazo('MySQL de la instalación nueva no está activo: no se puede demostrar que no hay datos nuevos')
    referencia = json.loads(base.read_text())['huellas']
    actuales = huellas(n.sql)
    return [t for t in TABLAS_HUELLA if actuales.get(t) != referencia.get(t)], actuales


def transicion(a):
    requiere_root()
    passfile = clave(a.clave)
    destino = Path(a.respaldos).absolute()
    archivo = destino / ('formulario-transicion-' + datetime.datetime.now(datetime.timezone.utc).strftime('%Y%m%dT%H%M%SZ') + '.gpg')
    informe = {'pasos': []}
    pre = plan(argparse.Namespace(legado=a.legado, destino=a.raiz, limite_gib=a.limite_gib,
                                  respaldo_local=a.respaldo_local, ignorar_montaje=a.ignorar_montaje))
    if pre['bloqueos']:
        raise Rechazo('Plan con bloqueos: ' + '; '.join(pre['bloqueos']))
    inv = inventario_legado(a.legado, a.ignorar_montaje)
    restantes = [inv['servicios'][s]['Id'] for s in ['mysql', 'antivirus', 'inspector'] if s in inv['servicios']]
    preflight_systemd(a)
    produccion_iniciada = False
    try:
        # 1. Escritores del origen detenidos; respaldo final consistente y verificado (MySQL sigue activo).
        informe['respaldo'] = respaldar_legado(a.legado, archivo, passfile, mantenimiento=True, reanudar=False,
                                               ignorar=a.ignorar_montaje)
        informe['pasos'].append('respaldo-final-verificado')
        # 2. Origen completamente detenido (nunca borrado) y su unidad deshabilitada: un solo nodo PISEE.
        detener(restantes)
        informe['unidadAnterior'] = exigir_unidad('disable', a.unidad_legado, a.sin_systemd)
        informe['pasos'].append('origen-detenido')
        # 3. Restauración en la raíz nueva + validación cerrada en puerto alternativo.
        r = argparse.Namespace(**{**vars(a), 'archivo': str(archivo)})
        informe['restauracion'] = restaurar(r)
        arrancar(argparse.Namespace(raiz=a.raiz, validacion=True))
        v = verificar(argparse.Namespace(raiz=a.raiz, validacion=True))
        if not v['ok']:
            raise Rechazo('Validación cerrada fallida: ' + '; '.join(v['problemas']))
        informe['pasos'].append('validacion-cerrada')
        # 4. Producción: puerto público, nodo PISEE único y controles CAS heredados del origen.
        n = Instalacion(a.raiz)
        n.compose('stop', 'proxy', 'app', validacion=True)
        produccion_iniciada = True  # desde aquí puede haber tráfico público: la reversión exige demostración
        arrancar(argparse.Namespace(raiz=a.raiz, validacion=False))
        v = verificar(argparse.Namespace(raiz=a.raiz, validacion=False))
        if not v['ok']:
            raise Rechazo('Verificación productiva fallida: ' + '; '.join(v['problemas']))
        informe['unidadNueva'] = unidad_nueva(n, 'instalar', a.sin_systemd)
        informe['pasos'].append('produccion')
        informe['verificacion'] = v
        return informe
    except Exception as error:  # cualquier fallo (OSError, KeyError, ValueError…) pasa por la recuperación controlada
        informe['error'] = str(error) if isinstance(error, Rechazo) else f'{type(error).__name__}: {str(error)[:300]}'
        try:
            informe['reversion'] = revertir_automatico(a, produccion_iniciada)
        except Exception as fallo:
            informe['reversion'] = {'error': str(fallo) if isinstance(fallo, Rechazo) else f'{type(fallo).__name__}: {str(fallo)[:300]}'}
        raise Rechazo(json.dumps(informe, default=str, ensure_ascii=False)) from error


def revertir_automatico(a, produccion_iniciada):
    """Antes de producción no hubo tráfico público: se detiene lo nuevo y se reanuda el origen.
    Después, solo si se DEMUESTRA (escritores detenidos) que no hay cambios; si no, se bloquea y lo nuevo
    vuelve a su estado previo: nunca se intenta recuperar el origen a ciegas."""
    resultado = {}
    hay_nueva = (Path(a.raiz) / 'instalacion.json').is_file()
    n = Instalacion(a.raiz) if hay_nueva else None
    if produccion_iniciada:
        detenidos = escritores(n)
        detener(detenidos)
        try:
            cambiadas, _ = cambios_desde_linea_base(n)
            if cambiadas:
                raise Rechazo('la instalación nueva tiene cambios en: ' + ', '.join(cambiadas))
        except Rechazo as error:
            arrancar_ids(list(reversed(detenidos)))
            raise Rechazo(f'Reversión automática bloqueada ({error}); origen sin reanudar, intervención manual') from error
    if n:
        resultado['unidadNueva'] = unidad_nueva(n, 'deshabilitar', a.sin_systemd)
        resultado['nueva'] = detener_nueva(n)
    resultado['unidadAnterior'] = legado_arriba(a.legado, a.unidad_legado, a.sin_systemd,
                                                n.env.get('PISEE_IDENTIDAD') if n else None)
    resultado['origen'] = 'reanudado'
    return resultado


def revertir(a):
    """Vuelve al origen solo si se demuestra que no hay datos nuevos, o que un respaldo verificado de la
    instalación nueva contiene exactamente su estado actual (comprobado con escritores detenidos)."""
    requiere_root()
    n = Instalacion(a.raiz)
    detenidos = escritores(n)
    detener(detenidos)
    try:
        cambiadas, actuales = cambios_desde_linea_base(n)
        if cambiadas:
            if not a.respaldo_nuevo:
                raise Rechazo('La instalación nueva tiene cambios desde la transición en: ' + ', '.join(cambiadas)
                              + '. Respaldarla (respaldar --raiz --mantenimiento), pasar --clave y --respaldo-nuevo, '
                              'y conciliar antes de reanudar el origen')
            if not a.clave:
                raise Rechazo('--clave requerida para verificar --respaldo-nuevo')
            m = leer_respaldo(a.respaldo_nuevo, clave(a.clave))
            if m.get('proyectoOrigen') != n.proyecto:
                raise Rechazo('--respaldo-nuevo no corresponde a esta instalación')
            if m['baseDatos'].get('huellas') != actuales:
                raise Rechazo('--respaldo-nuevo no contiene el estado actual de la instalación nueva')
        resultado = {'cambiosRespaldados': cambiadas, 'unidadNueva': unidad_nueva(n, 'deshabilitar', a.sin_systemd)}
    except Rechazo:
        arrancar_ids(list(reversed(detenidos)))
        raise
    resultado['nueva'] = detener_nueva(n)
    resultado['unidadAnterior'] = legado_arriba(a.legado, a.unidad_legado, a.sin_systemd, n.env.get('PISEE_IDENTIDAD'))
    resultado['origen'] = 'reanudado'
    return resultado


# ----------------------------------------------------------------------------- respaldo / actualización nueva
def respaldar_nueva(raiz, salida, passfile, mantenimiento=True):
    n = Instalacion(raiz)
    activos = [c['Id'] for s in ESCRITORES if (c := n.contenedor(s)) and c['State']['Running']]
    if activos and not mantenimiento:
        raise Rechazo('Respaldo consistente requiere --mantenimiento')
    entradas = [(p.name, p, 'instalacion') for p in sorted(n.raiz.iterdir())
                if p.name not in ('bin', 'infra', 'ipc', 'formulario.env', 'instalacion.json')]
    salida = privado(salida, nuevo=True)
    try:
        detener(activos)
        archivos, directorios = expandir(entradas)
        with tempfile.TemporaryDirectory(prefix='.formulario-sql-', dir=salida.parent) as carpeta:
            os.chmod(carpeta, 0o700)
            mysql = n.contenedor('mysql')['Id']
            dump = volcar(mysql, carpeta)
            meta = {'origen': 'formulario', 'proyectoOrigen': n.proyecto, 'creado': ahora(),
                    'hostname': n.env['FORM_HOSTNAME'], 'puerto': n.env['FORM_HTTPS_PORT'],
                    'saludPath': n.env.get('FORM_HEALTH_PATH', '/acceso-temporal/salud'), 'imagenes': {s: n.env[k] for s, k in [('app', 'FORM_IMAGE'), ('proxy', 'PROXY_IMAGE'),
                                 ('pisee', 'PISEE_IMAGE'), ('mysql', 'MYSQL_IMAGE'), ('antivirus', 'ANTIVIRUS_IMAGE'),
                                 ('inspector', 'INSPECTOR_IMAGE')]},
                    'baseDatos': base_datos(mysql), 'piseeIdentidad': n.env['PISEE_IDENTIDAD'],
                    # Traza de cambios autorizados (sin contenido): restaurar la conserva y rechaza un cambio abierto.
                    'cambiosAutorizados': n.datos.get('cambiosAutorizados', []),
                    'cambioAutorizadoAbierto': cambio_abierto(n.datos) is not None}
            manifiesto = escribir_respaldo(salida, passfile, archivos, directorios, {'database.sql': dump}, meta)
    except BaseException as error:
        try:
            arrancar_ids(list(reversed(activos)))
        except Rechazo as reanudar:
            raise Rechazo(f'{error}; además, servicios no sanos al reanudar: {reanudar}') from error
        raise
    reanudar = None
    try:
        arrancar_ids(list(reversed(activos)))
    except Rechazo as error:
        reanudar = error
    leer_respaldo(salida, passfile)
    resumen = resumen_respaldo(salida, manifiesto)
    if reanudar:
        # Respaldo escrito y verificado, pero el servicio quedó interrumpido: código de salida distinto de 0.
        raise ServiciosNoSanos(f'Respaldo verificado ({salida.name}), pero los servicios no quedaron sanos al '
                               f'reanudar: {reanudar}', resumen)
    return resumen


# ----------------------------------------------------------------------------- respaldo automático
def directorio_automatico(raiz):
    """Directorio hermano de la raíz (/srv/formulario -> /srv/formulario-respaldos-automaticos), fuera de los
    respaldos y separado de los respaldos manuales e históricos."""
    raiz = Path(raiz).absolute()
    return raiz.parent / (raiz.name + '-respaldos-automaticos')


def automaticos(directorio):
    """Respaldos automáticos completos (archivo con el patrón propio y su .sha256), del más antiguo al más reciente.
    Solo existen con ese nombre si se verificaron: se escriben con un nombre temporal y se renombran después."""
    directorio = Path(directorio)
    if not directorio.is_dir():
        return []
    return sorted(p for p in directorio.iterdir()
                  if PATRON_AUTOMATICO.fullmatch(p.name) and p.is_file() and not p.is_symlink()
                  and p.with_name(p.name + '.sha256').is_file())


def ultimo_automatico(raiz):
    previos = automaticos(directorio_automatico(raiz))
    if not previos:
        return None
    p = previos[-1]
    fecha = datetime.datetime.strptime(PATRON_AUTOMATICO.fullmatch(p.name).group(1), '%Y%m%dT%H%M%SZ')
    return {'archivo': str(p), 'fecha': fecha.strftime('%Y-%m-%dT%H:%M:%SZ'), 'bytes': p.stat().st_size,
            'sha256': p.with_name(p.name + '.sha256').read_text().strip()}


def bytes_arbol(path):
    total = 0
    for base, _, nombres in os.walk(path):
        for nombre in nombres:
            p = Path(base) / nombre
            if p.is_file() and not p.is_symlink():
                total += p.stat().st_size
    return total


def estimar_respaldo(n):
    base = int(n.sql("SELECT COALESCE(SUM(data_length+index_length),0) FROM information_schema.tables "
                     "WHERE table_schema='formulario_publico'") or 0)
    return base + bytes_arbol(n.raiz / 'store') + bytes_arbol(n.raiz / 'config')


def espacio_automatico(n, directorio):
    """Antes de interrumpir el servicio: libre >= 2 x (último automático verificado o estimación) + 2 GiB, y que
    después del respaldo queden al menos 10 GiB libres."""
    previos = automaticos(directorio)
    tamano_previsto = previos[-1].stat().st_size if previos else estimar_respaldo(n)
    libre = shutil.disk_usage(directorio).free
    requerido = 2 * tamano_previsto + 2 * GIB
    informe = {'libre': libre, 'requerido': requerido, 'previsto': tamano_previsto,
               'base': 'ultimo-automatico' if previos else 'estimacion'}
    if libre < requerido or libre - tamano_previsto < LIBRE_MINIMO_AUTOMATICO:
        raise Rechazo(f'Espacio insuficiente para el respaldo automático en {directorio}: libres {libre} bytes, '
                      f'requeridos {requerido} y al menos {LIBRE_MINIMO_AUTOMATICO} libres después; '
                      'cancelado sin detener servicios')
    return informe


def retener_automaticos(directorio):
    """Conserva los CONSERVAR_AUTOMATICOS más recientes; borra solo archivos con el patrón propio y su .sha256."""
    borrados = []
    for p in automaticos(directorio)[:-CONSERVAR_AUTOMATICOS]:
        p.unlink()
        p.with_name(p.name + '.sha256').unlink(missing_ok=True)
        borrados.append(p.name)
    return borrados


def respaldar_automatico(raiz, passfile, mantenimiento):
    n = Instalacion(raiz)
    directorio = privado(directorio_automatico(n.raiz))
    directorio.mkdir(mode=0o700, exist_ok=True)
    directorio.chmod(0o700)
    espacio = espacio_automatico(n, directorio)
    sello = sello_utc()
    final = directorio / f'formulario-auto-{sello}.gpg'
    temporal = directorio / f'.parcial-formulario-auto-{sello}.gpg'
    if final.exists():
        raise Rechazo(f'{final.name} ya existe')
    pendiente = None
    try:
        resumen = respaldar_nueva(n.raiz, temporal, passfile, mantenimiento)
    except ServiciosNoSanos as error:
        resumen, pendiente = error.resumen, error
    except BaseException:
        # Generación o verificación fallida: solo se elimina el temporal; los anteriores quedan intactos.
        for p in (temporal, temporal.with_name(temporal.name + '.sha256')):
            p.unlink(missing_ok=True)
        raise
    os.replace(temporal, final)
    os.replace(temporal.with_name(temporal.name + '.sha256'), final.with_name(final.name + '.sha256'))
    resumen = {**resumen, 'archivo': str(final), 'espacio': espacio, 'borrados': retener_automaticos(directorio),
               'conservados': [p.name for p in automaticos(directorio)]}
    if pendiente:
        raise ServiciosNoSanos(f'{pendiente} (respaldo conservado como {final.name})', resumen)
    return resumen


# ----------------------------------------------------------------------------- bloqueo por raíz
def bloquear(raiz, operacion):
    """Bloqueo exclusivo sobre R.parent/.<nombre>.bloqueo (hermano de la raíz: existe antes de `restaurar` y queda
    fuera de los respaldos). La segunda operación sobre la misma raíz se cancela con el motivo. El descriptor queda
    abierto hasta que termina el proceso."""
    raiz = Path(raiz).absolute()
    ruta = privado(raiz.parent / ('.' + raiz.name + '.bloqueo'))
    fd = os.open(ruta, os.O_RDWR | os.O_CREAT, 0o600)
    try:
        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        try:
            dueno = json.loads(os.pread(fd, 4096, 0) or b'{}')
        except ValueError:
            dueno = {}
        os.close(fd)
        raise Rechazo(f'Otra operación ({dueno.get("operacion", "desconocida")}, pid {dueno.get("pid", "?")}, desde '
                      f'{dueno.get("desde", "?")}) está en curso sobre {raiz}: {operacion} cancelada sin cambios')
    os.ftruncate(fd, 0)
    os.pwrite(fd, json.dumps({'operacion': operacion, 'pid': os.getpid(), 'desde': ahora()}).encode(), 0)
    return fd


# ----------------------------------------------------------------------------- actualización
def imagenes_actualizacion(a):
    """Imágenes nuevas de app e inspector: las del manifiesto del paquete (cargadas y con identidad comprobada) o,
    solo para forzar, --imagen-app/--imagen-inspector. Se resuelve antes de cambiar nada."""
    manifiesto = manifiesto_paquete()
    registradas = {}
    if manifiesto is not None:
        if manifiesto.get('schema') != MANIFIESTO_PAQUETE or not manifiesto.get('imagenInspectorId'):
            raise Rechazo('Paquete sin imagen del inspector (se requiere un manifiesto ' + MANIFIESTO_PAQUETE + ')')
        registradas = {'app': {'ref': manifiesto['imagen'], 'id': manifiesto['imagenId'], 'config': manifiesto.get('imagenConfig')},
                       'inspector': {'ref': manifiesto['imagenInspector'], 'id': manifiesto['imagenInspectorId'],
                                     'config': manifiesto.get('imagenInspectorConfig')}}
    nuevas = {}
    for svc, forzada in (('app', a.imagen_app), ('inspector', a.imagen_inspector)):
        if forzada:
            ref, esperado = forzada, None
        elif svc in registradas:
            ref, esperado = registradas[svc]['ref'], registradas[svc]
        else:
            raise Rechazo('Sin manifiesto de paquete: indicar --imagen-app e --imagen-inspector')
        local = imagen_local(ref)
        if not local:
            raise Rechazo(f'Imagen de {svc} no cargada ({ref}): cargar la imagen del paquete con docker load')
        if esperado and not coincide_imagen(ref, esperado):
            raise Rechazo(f'La imagen cargada de {svc} ({ref}) no es la del paquete (ni su ID ni su digest de configuración coinciden)')
        nuevas[svc] = {'id': local, 'ref': ref, 'forzada': bool(forzada)}
    return nuevas


def preservar_imagenes(n, sello, destino):
    """Etiqueta protectora, exportación comprimida con SHA-256 y registro en instalacion.json de las imágenes de app e
    inspector EN USO, antes de cambiar nada."""
    previas = {}
    for svc, variable in IMAGENES_ACTUALIZADAS.items():
        c = n.contenedor(svc)
        if not c or not c['State']['Running']:
            raise Rechazo(f'{svc} no está activo: no se puede identificar la imagen en uso')
        en_uso = c['Image']
        if imagen_local(n.env[variable]) != en_uso:
            raise Rechazo(f'La imagen en uso de {svc} no coincide con {variable} de formulario.env')
        etiqueta = f'formulario-previo/{svc}:{sello.lower()}'
        run(['docker', 'tag', en_uso, etiqueta])
        exportada = exportar_imagen(etiqueta, destino / f'formulario-preactualizacion-{sello}-{svc}.tar.gz')
        previas[svc] = {'id': en_uso, 'config': exportada['config'], 'etiqueta': etiqueta,
                        'exportacion': str(destino / f'formulario-preactualizacion-{sello}-{svc}.tar.gz'),
                        'sha256': exportada['sha256']}
    n.datos['imagenesPreservadas'] = {'fecha': ahora(), **previas}
    n.guardar()
    return previas


def recuperar_imagen(previa):
    """Imagen anterior disponible: en el almacén local o, si no, cargada desde su exportación y comprobada."""
    if imagen_local(previa['id']):
        return 'local'
    cargar_imagen(previa['exportacion'], previa['sha256'])
    if not coincide_imagen(previa['etiqueta'], previa):
        raise Rechazo(f'La imagen cargada desde {Path(previa["exportacion"]).name} no es la registrada')
    return 'exportacion'


def revertir_actualizacion(raiz, env, infra, binario, previas):
    """Restaura formulario.env, infra/ y bin/ y recrea inspector, app y proxy con las imágenes anteriores por ID."""
    raiz = Path(raiz)
    escribir(raiz / 'formulario.env', env, 0o600)
    for p in (raiz / 'infra').iterdir():
        if p.is_file() and p.name not in infra:
            p.unlink()
    for nombre, data in infra.items():
        escribir(raiz / 'infra' / nombre, data, 0o644)
    escribir(raiz / 'bin/formulario.py', binario, 0o700)
    resultado = {'imagenes': {}}
    valores = leer_env(raiz / 'formulario.env')
    for svc, variable in IMAGENES_ACTUALIZADAS.items():
        resultado['imagenes'][svc] = recuperar_imagen(previas[svc])
        if not imagen_local(valores[variable]):
            # formulario.env nombraba la imagen por una etiqueta que ya no existe (o el almacén le asignó otro ID local):
            # se fija el ID local de la imagen recuperada, por su etiqueta protectora.
            valores[variable] = imagen_local(previas[svc]['etiqueta'])
            escribir(raiz / 'formulario.env', ''.join(f'{k}={v}\n' for k, v in valores.items()), 0o600)
            resultado.setdefault('envAjustado', []).append(variable)
    # --force-recreate: los archivos montados (Caddyfile restaurado) se reemplazan con un inodo nuevo.
    Instalacion(raiz).compose('up', '-d', '--no-deps', '--force-recreate', '--wait', '--wait-timeout', '300',
                              'inspector', 'app', 'proxy')
    resultado['servicios'] = 'inspector, app y proxy anteriores sanos'
    return resultado


def actualizar(a):
    requiere_root()
    n = Instalacion(a.raiz)
    abierto = cambio_abierto(n.datos)
    if abierto:
        raise Rechazo(f'Cambio autorizado {abierto["id"]} abierto: actualizar cancelada sin cambios (cerrarlo antes)')
    passfile = clave(a.clave)
    nuevas = imagenes_actualizacion(a)  # antes de cambiar nada: paquete con inspector e imágenes cargadas
    destino = Path(a.respaldos).absolute()
    sello = sello_utc()
    informe = {'imagenesNuevas': nuevas,
               'respaldo': respaldar_nueva(a.raiz, destino / f'formulario-preactualizacion-{sello}.gpg', passfile)}
    previas = preservar_imagenes(n, sello, destino)
    informe['imagenesAnteriores'] = previas
    anterior_env = (n.raiz / 'formulario.env').read_bytes()
    anterior_infra = {p.name: p.read_bytes() for p in (n.raiz / 'infra').iterdir() if p.is_file()}
    anterior_bin = (n.raiz / 'bin/formulario.py').read_bytes()
    try:
        instalar_infra(n.raiz)
        valores = leer_env(n.raiz / 'formulario.env')
        for svc, variable in IMAGENES_ACTUALIZADAS.items():
            valores[variable] = nuevas[svc]['id']
        escribir(n.raiz / 'formulario.env', ''.join(f'{k}={v}\n' for k, v in valores.items()), 0o600)
        n = Instalacion(a.raiz)
        # Orden: inspector nuevo sano, migración, app y proxy (recreados: el Caddyfile pudo cambiar), verificación.
        n.compose('up', '-d', '--no-deps', '--wait', '--wait-timeout', '300', 'inspector')
        n.compose('--profile', 'migracion', 'run', '--rm', 'migrar')
        n.compose('up', '-d', '--no-deps', '--force-recreate', '--wait', '--wait-timeout', '300', 'app', 'proxy')
        v = verificar(argparse.Namespace(raiz=a.raiz))
        if not v['ok']:
            raise Rechazo('; '.join(v['problemas']))
        n.datos['actualizaciones'] = n.datos.get('actualizaciones', []) + [
            {'fecha': ahora(), 'imagen': nuevas['app']['id'], 'respaldo': informe['respaldo']['sha256'], 'commit': commit_paquete(),
             'imagenesAnteriores': {s: {k: p[k] for k in ('id', 'config', 'etiqueta', 'exportacion', 'sha256')} for s, p in previas.items()},
             'imagenesNuevas': {s: m['id'] for s, m in nuevas.items()}}]
        n.guardar()
        informe['verificacion'] = v
        return informe
    except Exception as error:  # cualquier fallo, no solo Rechazo, pasa por la reversión
        informe['error'] = str(error) if isinstance(error, Rechazo) else f'{type(error).__name__}: {str(error)[:300]}'
        try:
            informe['reversion'] = revertir_actualizacion(a.raiz, anterior_env, anterior_infra, anterior_bin, previas)
        except Exception as fallo:
            informe['reversion'] = {'error': str(fallo) if isinstance(fallo, Rechazo) else f'{type(fallo).__name__}: {str(fallo)[:300]}'}
            raise Rechazo('Actualización fallida y REVERSIÓN FALLIDA (intervención manual): '
                          + json.dumps(informe, default=str, ensure_ascii=False)) from error
        # Flyway solo avanza: las migraciones son aditivas y las imágenes anteriores siguen siendo compatibles.
        raise Rechazo('Actualización revertida a las imágenes anteriores: '
                      + json.dumps(informe, default=str, ensure_ascii=False)) from error


# ----------------------------------------------------------------------------- cambios autorizados
def cambio_abierto(datos):
    """Último `abrir` de la traza sin su `cerrar`, o None."""
    abiertos = {}
    for e in datos.get('cambiosAutorizados', []):
        if e.get('evento') == 'abrir':
            abiertos[e['id']] = e
        elif e.get('evento') == 'cerrar':
            abiertos.pop(e['id'], None)
    return next(reversed(abiertos.values()), None)


def huella_autorizada(datos, rel, m):
    """Huella vigente de una ruta autorizable: la nueva de su último cambio cerrado o, si no hay, la del manifiesto."""
    huella = m['sha256']
    for e in datos.get('cambiosAutorizados', []):
        if e.get('evento') == 'cerrar':
            for archivo in e['archivos']:
                if archivo['ruta'] == rel:
                    huella = archivo['nueva']
    return huella


def archivo_autorizable(n, rel, manifiesto):
    """Ruta de la lista cerrada, en el manifiesto de origen, archivo regular sin enlaces dentro de la raíz."""
    if rel not in AUTORIZABLES:
        raise Rechazo(f'{rel}: fuera de la lista cerrada de cambios autorizados ({", ".join(AUTORIZABLES)})')
    if rel not in manifiesto['archivos']:
        raise Rechazo(f'{rel}: no figura en el manifiesto de origen')
    p = privado(n.raiz / rel)
    if not p.is_file():
        raise Rechazo(f'{rel}: no es un archivo regular')
    return p, manifiesto['archivos'][rel]


def agregar_traza(n, evento):
    """Agrega un evento a `cambiosAutorizados` de instalacion.json (nunca modifica los anteriores) con escritura
    atómica que conserva el propietario y el modo del archivo."""
    ruta = n.raiz / 'instalacion.json'
    actual = json.loads(ruta.read_text())
    previos = actual.get('cambiosAutorizados', [])
    if previos != n.datos.get('cambiosAutorizados', []):
        raise Rechazo('instalacion.json cambió durante la operación: cancelada sin cambios')
    actual['cambiosAutorizados'] = previos + [evento]
    st = ruta.stat()
    fd, tmp = tempfile.mkstemp(prefix='.instalacion-', dir=n.raiz)
    try:
        with os.fdopen(fd, 'w') as out:
            out.write(json.dumps(actual, indent=2, sort_keys=True) + '\n')
            out.flush()
            os.fsync(out.fileno())
        os.chmod(tmp, stat.S_IMODE(st.st_mode))
        if os.geteuid() == 0:
            os.chown(tmp, st.st_uid, st.st_gid)
        os.replace(tmp, ruta)
    finally:
        if os.path.exists(tmp):
            os.unlink(tmp)
    n.datos = actual


def operador():
    return os.environ.get('SUDO_USER') or f'uid {os.getuid()}'


def cambio_autorizado(a):
    """abrir: cada archivo en su estado autorizado (huella del último cambio cerrado o del manifiesto, más el propietario
    y el modo del manifiesto); una deriva previa se rechaza y no se legitima. cerrar: mismo propietario y modo; registra la
    huella nueva (sin cambios = cancelado). Solo huellas, nunca contenido."""
    requiere_root()
    n = Instalacion(a.raiz)
    manifiesto = json.loads((n.raiz / 'registro/origen-manifiesto.json').read_text())
    abierto = cambio_abierto(n.datos)
    if a.paso == 'abrir':
        if abierto:
            raise Rechazo(f'Ya hay un cambio autorizado abierto ({abierto["id"]}): cerrarlo antes')
        motivo = a.motivo or ''
        if not 1 <= len(motivo) <= 200 or any(ord(c) < 32 or ord(c) == 127 for c in motivo):
            raise Rechazo('Motivo de 1 a 200 caracteres, en una línea y sin caracteres de control')
        if len(set(a.archivo)) != len(a.archivo):
            raise Rechazo('Archivo repetido')
        archivos = []
        for rel in a.archivo:
            p, m = archivo_autorizable(n, rel, manifiesto)
            st = p.stat()
            if sha256(p) != huella_autorizada(n.datos, rel, m) or st.st_uid != m['uid'] or stat.S_IMODE(st.st_mode) != m['mode']:
                raise Rechazo(f'{rel}: no está en su estado autorizado (deriva previa): no se abre ni se legitima')
            archivos.append({'ruta': rel, 'anterior': huella_autorizada(n.datos, rel, m), 'uid': m['uid'], 'modo': m['mode']})
        evento = {'evento': 'abrir', 'id': 1 + sum(1 for e in n.datos.get('cambiosAutorizados', []) if e.get('evento') == 'abrir'),
                  'fecha': ahora(), 'motivo': motivo, 'operador': operador(), 'archivos': archivos}
        agregar_traza(n, evento)
        return {'cambio': evento['id'], 'estado': 'ABIERTO', 'archivos': [x['ruta'] for x in archivos],
                'siguiente': 'editar los archivos y ejecutar cambio-autorizado cerrar'}
    if not abierto:
        raise Rechazo('No hay un cambio autorizado abierto')
    archivos = []
    for x in abierto['archivos']:
        p, m = archivo_autorizable(n, x['ruta'], manifiesto)
        st = p.stat()
        if st.st_uid != m['uid'] or stat.S_IMODE(st.st_mode) != m['mode']:
            raise Rechazo(f'{x["ruta"]}: propietario o modo distintos de los del manifiesto '
                          f'(uid {m["uid"]}, modo {m["mode"]:o}); el cambio sigue abierto')
        archivos.append({'ruta': x['ruta'], 'anterior': x['anterior'], 'nueva': sha256(p), 'uid': m['uid'], 'modo': m['mode']})
    resultado = 'CERRADO' if any(x['anterior'] != x['nueva'] for x in archivos) else 'CANCELADO'
    agregar_traza(n, {'evento': 'cerrar', 'id': abierto['id'], 'fecha': ahora(), 'abierto': abierto['fecha'],
                      'motivo': abierto['motivo'], 'operador': operador(), 'resultado': resultado, 'archivos': archivos})
    return {'cambio': abierto['id'], 'estado': resultado,
            'archivos': [{'ruta': x['ruta'], 'cambio': x['anterior'] != x['nueva']} for x in archivos]}


# ----------------------------------------------------------------------------- CLI
def main(argv=None):
    os.umask(0o077)
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = p.add_subparsers(dest='accion', required=True)

    def opciones_nueva(s):
        s.add_argument('--raiz', required=True)
        s.add_argument('--proyecto', default='formulario')
        s.add_argument('--hostname')
        s.add_argument('--puerto', type=int)
        s.add_argument('--puerto-validacion', type=int, default=30444)
        s.add_argument('--subred-salida', default='10.203.76.0/28')
        s.add_argument('--subred-pisee', default='10.203.75.0/29')
        for img in ['app', 'proxy', 'pisee', 'mysql', 'antivirus', 'inspector']:
            s.add_argument('--imagen-' + img, required=img == 'app')
        s.add_argument('--overlay', action='append', default=[], help='Solo LAB: Compose adicional (stubs)')

    s = sub.add_parser('plan', help='Inventario SOLO LECTURA de la instalación anterior y del espacio')
    s.add_argument('--legado', required=True)
    s.add_argument('--destino')
    s.add_argument('--limite-gib', type=float, default=40)
    s.add_argument('--respaldo-local', action='store_true', help='El respaldo queda en el mismo disco')
    s.add_argument('--ignorar-montaje', action='append', default=[], help=SOLO_LAB)
    s = sub.add_parser('respaldar', help='Respaldo cifrado y verificado (anterior o nueva)')
    g = s.add_mutually_exclusive_group(required=True)
    g.add_argument('--legado')
    g.add_argument('--raiz')
    destino = s.add_mutually_exclusive_group(required=True)
    destino.add_argument('--salida')
    destino.add_argument('--automatico', action='store_true',
                         help='Solo con --raiz: <raiz>-respaldos-automaticos/, control de espacio y retención de 3')
    s.add_argument('--clave', required=True)
    s.add_argument('--mantenimiento', action='store_true', help='Detiene brevemente proxy, app y PISEE')
    s.add_argument('--ignorar-montaje', action='append', default=[], help=SOLO_LAB)
    s = sub.add_parser('verificar-respaldo')
    s.add_argument('--archivo', required=True)
    s.add_argument('--clave', required=True)
    s = sub.add_parser('restaurar', help='Respaldo -> instalación NUEVA (MySQL importado y migrado; app sin iniciar)')
    s.add_argument('--archivo', required=True)
    s.add_argument('--clave', required=True)
    opciones_nueva(s)
    s = sub.add_parser('arrancar')
    s.add_argument('--raiz', required=True)
    s.add_argument('--validacion', action='store_true')
    s = sub.add_parser('detener')
    s.add_argument('--raiz', required=True)
    s = sub.add_parser('verificar')
    s.add_argument('--raiz', required=True)
    s.add_argument('--validacion', action='store_true', help='Modo validación: todo salvo PISEE, que no debe estar activo')
    s = sub.add_parser('transicion', help='Origen -> instalación nueva en el puerto público, con reversión automática')
    s.add_argument('--legado', required=True)
    s.add_argument('--clave', required=True)
    s.add_argument('--respaldos', required=True, help='Directorio de respaldos (preferible externo)')
    s.add_argument('--unidad-legado', default='ddn-formulario-produccion.service')
    s.add_argument('--limite-gib', type=float, default=40)
    s.add_argument('--respaldo-local', action='store_true')
    s.add_argument('--ignorar-montaje', action='append', default=[], help=SOLO_LAB)
    s.add_argument('--sin-systemd', action='store_true', help='SOLO LAB: tolerar la ausencia de systemctl')
    opciones_nueva(s)
    s = sub.add_parser('revertir', help='Instalación nueva -> origen intacto')
    s.add_argument('--legado', required=True)
    s.add_argument('--raiz', required=True)
    s.add_argument('--clave')
    s.add_argument('--respaldo-nuevo')
    s.add_argument('--unidad-legado', default='ddn-formulario-produccion.service')
    s.add_argument('--sin-systemd', action='store_true', help='SOLO LAB: tolerar la ausencia de systemctl')
    s = sub.add_parser('actualizar', help='Respaldo verificado + imágenes preservadas + inspector y app nuevos + migración + verificación')
    s.add_argument('--raiz', required=True)
    s.add_argument('--imagen-app', help='Solo para forzar: por defecto, la imagen del manifiesto del paquete')
    s.add_argument('--imagen-inspector', help='Solo para forzar: por defecto, la imagen del manifiesto del paquete')
    s.add_argument('--clave', required=True)
    s.add_argument('--respaldos', required=True)
    s = sub.add_parser('cambio-autorizado', help='Cambio trazado de la lista cerrada (contraseña temporal, configuración)')
    s.add_argument('paso', choices=['abrir', 'cerrar'])
    s.add_argument('--raiz', required=True)
    s.add_argument('--archivo', action='append', default=[], help='abrir: ' + ', '.join(AUTORIZABLES))
    s.add_argument('--motivo', help='abrir: 1 a 200 caracteres, una línea')
    a = p.parse_args(argv)
    if a.accion == 'cambio-autorizado' and a.paso == 'abrir' and (not a.archivo or not a.motivo):
        p.error('abrir requiere al menos un --archivo y --motivo')
    if a.accion == 'cambio-autorizado' and a.paso == 'cerrar' and (a.archivo or a.motivo):
        p.error('cerrar no admite --archivo ni --motivo')
    if a.accion == 'respaldar' and a.automatico and a.legado:
        p.error('--automatico solo se admite con --raiz')
    bloqueo = None
    try:
        if a.accion in ('restaurar', 'actualizar', 'cambio-autorizado') or (a.accion == 'respaldar' and a.raiz):
            # respaldar, actualizar, restaurar y cambio-autorizado nunca corren a la vez sobre la misma raíz.
            requiere_root()
            bloqueo = bloquear(a.raiz, a.accion + (' --automatico' if getattr(a, 'automatico', False) else ''))
        if a.accion == 'plan':
            r = plan(a)
        elif a.accion == 'respaldar':
            requiere_root()
            if a.legado:
                r = respaldar_legado(a.legado, a.salida, clave(a.clave), a.mantenimiento, ignorar=a.ignorar_montaje)
            elif a.automatico:
                r = respaldar_automatico(a.raiz, clave(a.clave), a.mantenimiento)
            else:
                r = respaldar_nueva(a.raiz, a.salida, clave(a.clave), a.mantenimiento)
        elif a.accion == 'verificar-respaldo':
            m = leer_respaldo(a.archivo, clave(a.clave))
            r = resumen_respaldo(Path(a.archivo).absolute(), m)
        elif a.accion == 'restaurar':
            r = restaurar(a)
        elif a.accion == 'arrancar':
            r = arrancar(a)
        elif a.accion == 'detener':
            r = detener_instalacion(a)
        elif a.accion == 'verificar':
            r = verificar(a)
        elif a.accion == 'transicion':
            r = transicion(a)
        elif a.accion == 'revertir':
            r = revertir(a)
        elif a.accion == 'cambio-autorizado':
            r = cambio_autorizado(a)
        else:
            r = actualizar(a)
    except (Rechazo, OSError, KeyError, ValueError) as error:
        print(json.dumps({'ok': False, 'error': str(error) if isinstance(error, Rechazo) else type(error).__name__ + ': ' + str(error)[:200]},
                         ensure_ascii=False), file=sys.stderr)
        return 1
    finally:
        if bloqueo is not None:
            os.close(bloqueo)
    print(json.dumps(r, indent=2, default=str))
    return 1 if isinstance(r, dict) and (r.get('bloqueos') or r.get('ok') is False) else 0


if __name__ == '__main__':
    raise SystemExit(main())
