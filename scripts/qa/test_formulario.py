#!/usr/bin/env python3
"""Herramienta única formulario.py sin Docker real: clasificación de montajes, vista efectiva,
formato de respaldo (GPG real), entorno generado, invariante de nodo PISEE único y CA del
healthcheck del proxy (PKI real con openssl, healthcheck real con sh + curl)."""
import argparse
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import shutil
import ssl
import subprocess
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location('formulario', ROOT / 'scripts/formulario/formulario.py')
f = importlib.util.module_from_spec(spec)
spec.loader.exec_module(f)


class ClasificacionTest(unittest.TestCase):
    def test_montajes_productivos_conocidos(self):
        self.assertEqual(f.clasificar('app', '/run/keys'), 'keys')
        self.assertEqual(f.clasificar('pisee', '/var/lib/pisee'), 'pisee/state')
        self.assertEqual(f.clasificar('pisee', '/var/lib/pisee/config.json'), 'pisee/config.json')
        self.assertEqual(f.clasificar('app', '/run/secrets/operacion.token'), 'secrets/operations-token')
        self.assertEqual(f.clasificar('proxy', '/etc/caddy/Caddyfile'), 'release')

    def test_archivo_anidado_de_overlay_se_conserva_y_lo_desconocido_bloquea(self):
        self.assertEqual(f.clasificar('proxy', '/run/pki/origin-ca.crt'), 'pki/proxy/origin-ca.crt')
        self.assertIsNone(f.clasificar('app', '/opt/otra-cosa'))
        self.assertIsNone(f.clasificar('desconocido', '/run/keys'))

    def test_compose_nuevo_monta_exactamente_los_destinos_clasificados(self):
        texto = (ROOT / 'infra/formulario/compose.yml').read_text()
        for (svc, destino), clase in f.MONTAJES.items():
            if clase in ('base',) or svc == 'mysql' and destino == '/var/lib/mysql':
                continue
            self.assertIn(':' + destino, texto, f'{svc}:{destino} sin montaje en el Compose nuevo')


class VistaEfectivaTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.base = Path(self.temp.name)

    def tearDown(self):
        self.temp.cleanup()

    def archivo(self, rel, data):
        p = self.base / rel
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(data)
        return p

    def test_directorio_montado_reemplaza_la_base_y_archivo_anidado_la_sobrescribe(self):
        self.archivo('legado/pki/proxy/server.crt', 'BASE')
        self.archivo('legado/pki/proxy/obsoleto.crt', 'OBSOLETO')
        self.archivo('legado/pki/origen/server.crt', 'EFECTIVO')
        self.archivo('legado/pki/origen/ca.crt', 'CA-ORIGEN')
        entradas = [('pki', self.base / 'legado/pki', 'base'),
                    ('pki/proxy', self.base / 'legado/pki/origen', 'proxy:/run/pki'),
                    ('pki/proxy/ca.crt', self.base / 'legado/pki/origen/ca.crt', 'proxy:/run/pki/ca.crt')]
        archivos, directorios = f.expandir(entradas)
        self.assertEqual(Path(archivos['pki/proxy/server.crt']).read_text(), 'EFECTIVO')
        self.assertNotIn('pki/proxy/obsoleto.crt', archivos)
        self.assertIn('pki/origen/server.crt', archivos)  # la base completa también se preserva
        self.assertIn('pki', directorios)

    def test_enlaces_bloquean_y_sockets_se_omiten(self):
        self.archivo('legado/keys/k', 'K')
        (self.base / 'legado/keys/enlace').symlink_to(self.base / 'legado/keys/k')
        with self.assertRaises(f.Rechazo):
            f.expandir([('keys', self.base / 'legado/keys', 'base')])


@unittest.skipUnless(shutil.which('gpg'), 'gpg requerido')
class FormatoRespaldoTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.base = Path(self.temp.name)
        self.clave = self.base / 'clave'
        self.clave.write_text('C' * 48)
        self.clave.chmod(0o600)
        datos = {'config/application.properties': 'a=1\n', 'secrets/operations-token': 'SINTETICO',
                 'store/objects/x': 'DOC' * 1000, 'pisee/runtime/certsX509-institucional/public.pem': 'PEM'}
        for rel, valor in datos.items():
            p = self.base / 'origen' / rel
            p.parent.mkdir(parents=True, exist_ok=True)
            p.write_text(valor)
            p.chmod(0o400)
        self.datos = datos
        self.archivos, self.directorios = f.expandir([(p.name, p, 'b') for p in sorted((self.base / 'origen').iterdir())])
        self.sql = self.base / 'database.sql'
        self.sql.write_text('-- SINTETICO\n')
        self.salida = self.base / 'respaldos/r.gpg'
        self.salida.parent.mkdir()

    def tearDown(self):
        self.temp.cleanup()

    def crear(self):
        return f.escribir_respaldo(self.salida, self.clave, self.archivos, self.directorios, {'database.sql': self.sql},
                                   {'origen': 'prueba', 'baseDatos': {'conteos': {}, 'flyway': '13'}})

    def test_ida_y_vuelta_conserva_contenido_modos_y_detecta_manipulacion(self):
        m = self.crear()
        self.assertEqual(oct(self.salida.stat().st_mode & 0o777), '0o600')
        self.assertNotIn(b'SINTETICO', self.salida.read_bytes())
        destino = self.base / 'extraido'
        destino.mkdir()
        leido = f.leer_respaldo(self.salida, self.clave, destino)
        self.assertEqual(leido['archivos'], m['archivos'])
        for rel, valor in self.datos.items():
            self.assertEqual((destino / 'payload' / rel).read_text(), valor)
            self.assertEqual(m['archivos'][rel]['mode'], 0o400)
        self.assertEqual((destino / 'database.sql').read_text(), '-- SINTETICO\n')
        data = bytearray(self.salida.read_bytes())
        data[len(data) // 2] ^= 0xFF
        self.salida.write_bytes(bytes(data))
        with self.assertRaises(f.Rechazo):
            f.leer_respaldo(self.salida, self.clave)
        f.escribir(self.salida.with_name('r.gpg.sha256'), f.sha256(self.salida) + '\n')
        with self.assertRaises(f.Rechazo):  # integridad GPG aun con SHA externo actualizado
            f.leer_respaldo(self.salida, self.clave)

    def test_destino_existente_y_clave_debil_se_rechazan(self):
        self.crear()
        with self.assertRaises(f.Rechazo):
            self.crear()
        debil = self.base / 'debil'
        debil.write_text('corta')
        debil.chmod(0o600)
        with self.assertRaises(f.Rechazo):
            f.clave(debil)
        debil.write_text('x' * 40)
        debil.chmod(0o644)
        with self.assertRaises(f.Rechazo):
            f.clave(debil)


class EntornoTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.raiz = Path(self.temp.name) / 'formulario'
        self.raiz.mkdir()

    def tearDown(self):
        self.temp.cleanup()

    def args(self, **extra):
        valores = dict(proyecto='formulario', hostname=None, puerto=None, puerto_validacion=30444,
                       subred_salida='10.203.76.0/28', subred_pisee='10.203.75.0/29', imagen_app='img:nueva',
                       imagen_proxy=None, imagen_pisee=None, imagen_mysql=None, imagen_antivirus=None, imagen_inspector=None)
        valores.update(extra)
        return argparse.Namespace(**valores)

    def test_puerta_de_enlace_ips_pisee_salud_e_imagenes_heredadas(self):
        manifiesto = {'hostname': 'formulario.example.gob.cl', 'puerto': '30443', 'piseeIdentidad': 'ab' * 32,
                      'saludPath': '/acceso-temporal/salud',
                      'imagenes': {s: 'sha256:' + s for s in ['app', 'proxy', 'pisee', 'mysql', 'antivirus', 'inspector']}}
        v = f.generar_env(self.raiz, manifiesto, self.args())
        self.assertEqual(v['FORM_TRUSTED_PROXIES'], '10.203.76.1/32')
        self.assertEqual((v['PISEE_NODE_IPV4'], v['PISEE_BACKEND_IPV4']), ('10.203.75.2', '10.203.75.3'))
        self.assertEqual(v['FORM_IMAGE'], 'img:nueva')
        self.assertEqual(v['PISEE_IMAGE'], 'sha256:pisee')  # mismo nodo instalado, sin reconstruir
        self.assertEqual(v['FORM_HEALTH_PATH'], '/acceso-temporal/salud')
        self.assertEqual(oct((self.raiz / 'formulario.env').stat().st_mode & 0o777), '0o600')

    def test_imagen_faltante_bloquea(self):
        with self.assertRaises(f.Rechazo):
            f.generar_env(self.raiz, {'hostname': 'h', 'puerto': '1', 'imagenes': {}}, self.args())

    def test_config_pisee_solo_cambia_la_ip_permitida(self):
        config = self.raiz / 'pisee/config.json'
        config.parent.mkdir()
        original = {'servidores': {'interno': {'seguridad': {'ipPermitidas': ['127.0.0.1', '10.203.74.3']}}},
                    'credencial': 'INTACTA', 'log': {'nivel': 'error'}}
        config.write_text(json.dumps(original))
        config.chmod(0o400)
        f.ajustar_pisee(self.raiz, '10.203.75.3')
        nuevo = json.loads(config.read_text())
        self.assertEqual(nuevo['servidores']['interno']['seguridad']['ipPermitidas'], ['127.0.0.1', '10.203.75.3'])
        self.assertEqual({k: v for k, v in nuevo.items() if k != 'servidores'}, {k: v for k, v in original.items() if k != 'servidores'})
        self.assertEqual(oct(config.stat().st_mode & 0o777), '0o400')


class PiseeUnicoTest(unittest.TestCase):
    def test_detecta_nodo_ajeno_por_certificado_montado_o_etiqueta(self):
        with tempfile.TemporaryDirectory() as temp:
            runtime = Path(temp) / 'runtime'
            (runtime / 'certsX509-institucional').mkdir(parents=True)
            pem = runtime / 'certsX509-institucional/public.pem'
            pem.write_text('CERT-INSTITUCIONAL')
            identidad = hashlib.sha256(b'CERT-INSTITUCIONAL').hexdigest()
            activos = [
                {'Name': '/legado-pisee', 'Config': {'Labels': {'com.docker.compose.project': 'ddn-formulario-produccion'}},
                 'Mounts': [{'Destination': '/opt/pisee', 'Source': str(runtime)}]},
                {'Name': '/propio', 'Config': {'Labels': {'com.docker.compose.project': 'formulario',
                                                          'cl.ddn.formulario.pisee-identidad': identidad}}, 'Mounts': []},
                {'Name': '/otro', 'Config': {'Labels': {'com.docker.compose.project': 'x'}}, 'Mounts': []}]
            with patch.object(f, 'run', return_value='a b c'), patch.object(f, 'docker_inspect', return_value=activos):
                self.assertEqual(f.nodos_pisee_en_conflicto(identidad, 'formulario'), ['/legado-pisee'])
                self.assertEqual(f.nodos_pisee_en_conflicto('otra', 'formulario'), [])



class FakeInstalacion:
    """Instalación nueva simulada: MySQL activo o no, huellas controladas y registro de acciones."""
    def __init__(self, raiz, mysql_activo=True, huellas=None, escritores=('p', 'a')):
        self.raiz, self.proyecto, self.acciones = Path(raiz), 'formulario', []
        self.env = {'PISEE_IDENTIDAD': 'id'}
        self.mysql_activo, self._huellas, self._escritores = mysql_activo, huellas, list(escritores)

    def contenedor(self, svc):
        if svc == 'mysql':
            return {'Id': 'mysql', 'State': {'Running': self.mysql_activo}}
        if svc in ('proxy', 'app') and self._escritores:
            return {'Id': 'proxy' if svc == 'proxy' else 'app', 'State': {'Running': True}}
        return None

    def sql(self, q):
        assert q.startswith('CHECKSUM TABLE')
        return '\n'.join(f'formulario_publico.{t}\t{v}' for t, v in self._huellas.items())

    def compose(self, *args, **kw):
        self.acciones.append(('compose',) + args)


def base_huellas(valor='1'):
    return {t: valor for t in f.TABLAS_HUELLA}


class ReversionSeguraTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.raiz = Path(self.temp.name) / 'formulario'
        (self.raiz / 'registro').mkdir(parents=True)
        (self.raiz / 'instalacion.json').write_text('{}')
        (self.raiz / 'registro/linea-base.json').write_text(json.dumps({'huellas': base_huellas()}))
        self.eventos, self.activos = [], []
        self.patches = [patch.object(f, 'detener', side_effect=lambda ids: self.eventos.append(('detener', list(ids)))),
                        patch.object(f, 'arrancar_ids', side_effect=lambda ids: self.eventos.append(('arrancar', list(ids)))),
                        patch.object(f, 'legado_arriba', side_effect=lambda *x, **k: self.eventos.append(('legado',)) or 'ok'),
                        patch.object(f, 'unidad_nueva', return_value='no-instalada'),
                        patch.object(f, 'contenedores', side_effect=lambda proyecto, activos=False: list(self.activos)),
                        patch.object(f, 'requiere_root')]
        for p in self.patches:
            p.start()

    def tearDown(self):
        for p in self.patches:
            p.stop()
        self.temp.cleanup()

    def args(self, **extra):
        return argparse.Namespace(**{'legado': '/srv/legado', 'raiz': str(self.raiz), 'unidad_legado': 'u.service',
                                     'sin_systemd': False, 'clave': None, 'respaldo_nuevo': None, **extra})

    def con(self, inst):
        return patch.object(f, 'Instalacion', return_value=inst)

    def test_mysql_detenido_bloquea_y_no_reanuda_el_origen(self):
        with self.con(FakeInstalacion(self.raiz, mysql_activo=False, huellas=base_huellas())):
            with self.assertRaisesRegex(f.Rechazo, 'MySQL'):
                f.revertir(self.args())
        self.assertNotIn(('legado',), self.eventos)

    def test_sin_linea_base_bloquea(self):
        (self.raiz / 'registro/linea-base.json').unlink()
        with self.con(FakeInstalacion(self.raiz, huellas=base_huellas())):
            with self.assertRaisesRegex(f.Rechazo, 'línea base'):
                f.revertir(self.args())
        self.assertNotIn(('legado',), self.eventos)

    def test_modificacion_de_fila_existente_con_igual_conteo_bloquea_y_restablece_escritores(self):
        cambiadas = {**base_huellas(), 'public_delivery': '999'}  # p. ej. estado de integración actualizado
        inst = FakeInstalacion(self.raiz, huellas=cambiadas)
        with self.con(inst):
            with self.assertRaisesRegex(f.Rechazo, 'public_delivery'):
                f.revertir(self.args())
        self.assertEqual(self.eventos[0][0], 'detener')
        self.assertEqual(self.eventos[-1], ('arrancar', ['app', 'proxy']))
        self.assertNotIn(('legado',), self.eventos)

    def test_respaldo_nuevo_que_no_contiene_el_estado_actual_bloquea(self):
        clave = Path(self.temp.name) / 'k'
        clave.write_text('k' * 40)
        clave.chmod(0o600)
        actuales = {**base_huellas(), 'citizen_submission': '7'}
        with self.con(FakeInstalacion(self.raiz, huellas=actuales)), \
                patch.object(f, 'leer_respaldo', return_value={'proyectoOrigen': 'formulario',
                                                               'baseDatos': {'huellas': base_huellas()}}):
            with self.assertRaisesRegex(f.Rechazo, 'estado actual'):
                f.revertir(self.args(clave=str(clave), respaldo_nuevo='/x.gpg'))
        with self.con(FakeInstalacion(self.raiz, huellas=actuales)), \
                patch.object(f, 'leer_respaldo', return_value={'proyectoOrigen': 'formulario', 'baseDatos': {'huellas': actuales}}):
            r = f.revertir(self.args(clave=str(clave), respaldo_nuevo='/x.gpg'))
        self.assertEqual(r['cambiosRespaldados'], ['citizen_submission'])
        self.assertIn(('legado',), self.eventos)

    def test_sin_cambios_revierte(self):
        inst = FakeInstalacion(self.raiz, huellas=base_huellas())
        with self.con(inst):
            r = f.revertir(self.args())
        self.assertEqual(r['origen'], 'reanudado')
        self.assertIn(('compose', 'stop', '--timeout', '40'), inst.acciones)

    def test_automatica_tras_produccion_exige_demostracion(self):
        with self.con(FakeInstalacion(self.raiz, mysql_activo=False, huellas=base_huellas())):
            with self.assertRaisesRegex(f.Rechazo, 'bloqueada'):
                f.revertir_automatico(self.args(), produccion_iniciada=True)
        self.assertNotIn(('legado',), self.eventos)
        with self.con(FakeInstalacion(self.raiz, huellas={**base_huellas(), 'operation_control': '2'})):
            with self.assertRaisesRegex(f.Rechazo, 'operation_control'):
                f.revertir_automatico(self.args(), produccion_iniciada=True)
        self.assertNotIn(('legado',), self.eventos)

    def test_automatica_antes_de_produccion_no_necesita_base_de_datos(self):
        inst = FakeInstalacion(self.raiz, mysql_activo=False, huellas=base_huellas())
        with self.con(inst):
            r = f.revertir_automatico(self.args(), produccion_iniciada=False)
        self.assertEqual(r['origen'], 'reanudado')
        self.assertIn(('legado',), self.eventos)


    def test_no_reanuda_el_origen_si_la_nueva_sigue_activa(self):
        self.activos = [{'Name': '/formulario-pisee-1', 'Config': {'Labels': {'com.docker.compose.service': 'pisee'}}}]
        for llamada in [lambda: f.revertir(self.args()), lambda: f.revertir_automatico(self.args(), produccion_iniciada=False),
                        lambda: f.revertir_automatico(self.args(), produccion_iniciada=True)]:
            with self.con(FakeInstalacion(self.raiz, huellas=base_huellas())):
                with self.assertRaisesRegex(f.Rechazo, 'No se pudo detener'):
                    llamada()
        self.assertNotIn(('legado',), self.eventos)


class LegadoArribaTest(unittest.TestCase):
    def test_no_arranca_el_origen_con_otro_nodo_pisee_activo(self):
        arranques = []
        with patch.object(f, 'inventario_legado', return_value={'proyecto': 'legado', 'servicios': {}}), \
                patch.object(f, 'nodos_pisee_en_conflicto', return_value=['/formulario-pisee-1']), \
                patch.object(f, 'arrancar_ids', side_effect=arranques.append):
            with self.assertRaisesRegex(f.Rechazo, 'PISEE'):
                f.legado_arriba('/srv/l', 'u.service', True, 'id')
        self.assertEqual(arranques, [])


class TransicionExcepcionesTest(unittest.TestCase):
    def test_error_no_rechazo_en_restauracion_pasa_por_la_recuperacion(self):
        llamado = []
        a = argparse.Namespace(legado='/srv/l', raiz='/srv/n', clave='k', respaldos='/e', unidad_legado='u.service',
                               limite_gib=40, respaldo_local=False, ignorar_montaje=[], sin_systemd=True)
        for error in [OSError('disco'), KeyError('FORM_HOSTNAME'), ValueError('json')]:
            llamado.clear()
            with patch.object(f, 'requiere_root'), patch.object(f, 'clave'), \
                    patch.object(f, 'plan', return_value={'bloqueos': []}), \
                    patch.object(f, 'inventario_legado', return_value={'servicios': {}}), \
                    patch.object(f, 'preflight_systemd'), patch.object(f, 'detener'), \
                    patch.object(f, 'respaldar_legado', return_value={'verificado': True}), \
                    patch.object(f, 'exigir_unidad', return_value='omitido'), \
                    patch.object(f, 'restaurar', side_effect=error), \
                    patch.object(f, 'revertir_automatico', side_effect=lambda a, p: llamado.append(p) or {'origen': 'reanudado'}):
                with self.assertRaisesRegex(f.Rechazo, type(error).__name__):
                    f.transicion(a)
            self.assertEqual(llamado, [False])


class HuellasTest(unittest.TestCase):
    def test_huella_incompleta_falla(self):
        with self.assertRaises(f.Rechazo):
            f.huellas(lambda q: 'formulario_publico.citizen_journey\t1')
        completo = '\n'.join(f'formulario_publico.{t}\t{i}' for i, t in enumerate(f.TABLAS_HUELLA))
        self.assertEqual(len(f.huellas(lambda q: completo)), len(f.TABLAS_HUELLA))


class SystemdTest(unittest.TestCase):
    def test_fallo_o_estado_inesperado_bloquean_y_omitido_solo_en_lab(self):
        with patch.object(f, 'systemctl', return_value='fallo'), patch.object(f, 'estado_unidad', return_value='enabled'):
            with self.assertRaises(f.Rechazo):
                f.exigir_unidad('disable', 'u.service', False)
        with patch.object(f, 'systemctl', return_value='ok'), patch.object(f, 'estado_unidad', return_value='enabled'):
            with self.assertRaisesRegex(f.Rechazo, 'disabled'):
                f.exigir_unidad('disable', 'u.service', False)
            self.assertEqual(f.exigir_unidad('enable', 'u.service', False), 'ok')
        with patch.object(f, 'systemctl', return_value='omitido'):
            with self.assertRaises(f.Rechazo):
                f.exigir_unidad('enable', 'u.service', False)
            self.assertEqual(f.exigir_unidad('enable', 'u.service', True), 'omitido')

    def transicion_args(self):
        return argparse.Namespace(legado='/srv/l', raiz='/srv/n', clave='k', respaldos='/e', unidad_legado='u.service',
                                  limite_gib=40, respaldo_local=False, ignorar_montaje=[], sin_systemd=False)

    def test_transicion_no_interrumpe_si_systemd_previo_falla(self):
        llamado = []
        with patch.object(f, 'requiere_root'), patch.object(f, 'clave'), \
                patch.object(f, 'plan', return_value={'bloqueos': []}), \
                patch.object(f, 'inventario_legado', return_value={'servicios': {}}), \
                patch.object(f, 'preflight_systemd', side_effect=f.Rechazo('unidad anterior no habilitada')), \
                patch.object(f, 'respaldar_legado', side_effect=lambda *a, **k: llamado.append('respaldo')):
            with self.assertRaisesRegex(f.Rechazo, 'no habilitada'):
                f.transicion(self.transicion_args())
        self.assertEqual(llamado, [])

    def test_transicion_bloquea_si_no_puede_deshabilitar_la_unidad_anterior(self):
        llamado = []
        with patch.object(f, 'requiere_root'), patch.object(f, 'clave'), \
                patch.object(f, 'plan', return_value={'bloqueos': []}), \
                patch.object(f, 'inventario_legado', return_value={'servicios': {}}), \
                patch.object(f, 'preflight_systemd'), patch.object(f, 'detener'), \
                patch.object(f, 'respaldar_legado', return_value={'verificado': True}), \
                patch.object(f, 'exigir_unidad', side_effect=f.Rechazo('disable falló')), \
                patch.object(f, 'restaurar', side_effect=lambda a: llamado.append('restaurar')), \
                patch.object(f, 'revertir_automatico', side_effect=lambda a, p: llamado.append(('revertir', p)) or {}):
            with self.assertRaisesRegex(f.Rechazo, 'disable falló'):
                f.transicion(self.transicion_args())
        self.assertEqual(llamado, [('revertir', False)])


class ServiciosObligatoriosTest(unittest.TestCase):
    sanos = {s: 'healthy' for s in f.SERVICIOS}

    def test_produccion_exige_los_seis(self):
        self.assertEqual(f.problemas_servicios(self.sanos, False), [])
        sin_pisee = {k: v for k, v in self.sanos.items() if k != 'pisee'}
        self.assertIn('Servicios ausentes: pisee', f.problemas_servicios(sin_pisee, False))
        self.assertTrue(f.problemas_servicios({**self.sanos, 'antivirus': 'starting'}, False))
        self.assertTrue(f.problemas_servicios({'mysql': 'healthy'}, False))

    def test_validacion_exige_todo_salvo_pisee_y_rechaza_pisee_activo(self):
        sin_pisee = {k: v for k, v in self.sanos.items() if k != 'pisee'}
        self.assertEqual(f.problemas_servicios(sin_pisee, True), [])
        self.assertIn('Nodo PISEE activo durante la validación', f.problemas_servicios(self.sanos, True))
        self.assertTrue(f.problemas_servicios({k: v for k, v in sin_pisee.items() if k != 'inspector'}, True))


HOST = 'formulario.defensorianinez.gob.cl'


import http.server as _http_server


class ServidorSilencioso(_http_server.HTTPServer):
    def handle_error(self, request, client_address):
        pass  # el cliente cierra la conexión TLS al terminar


@unittest.skipUnless(shutil.which('openssl'), 'openssl requerido')
class TlsProxyTest(unittest.TestCase):
    """Regresión DDN-UBUNTU 15/11/2026: en producción pki/proxy/server.crt lo emite origin-ca.crt y
    pki/proxy/ca.crt es la CA interna (confianza hacia app), ambas con el MISMO CN. El healthcheck del
    Compose nuevo usaba ca.crt y el proxy nunca quedaba sano; `plan` no lo detectaba."""

    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.base = Path(self.temp.name)
        self.interna = self.ca('interna')
        self.origen = self.ca('origen')

    def tearDown(self):
        self.temp.cleanup()

    def openssl(self, *args):
        subprocess.run(['openssl', *args], check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

    def ca(self, nombre):
        d = self.base / nombre
        d.mkdir()
        self.openssl('req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-days', '30',
                     '-subj', '/CN=Formulario Origin CA privada', '-keyout', str(d / 'ca.key'), '-out', str(d / 'ca.crt'),
                     '-addext', 'basicConstraints=critical,CA:TRUE', '-addext', 'keyUsage=critical,keyCertSign,cRLSign')
        return d

    def servidor(self, ca, nombre, sans=f'DNS:{HOST},DNS:localhost'):
        d = self.base / nombre
        d.mkdir()
        (d / 'ext').write_text('basicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature\n'
                               f'extendedKeyUsage=serverAuth\nsubjectAltName={sans}\n')
        self.openssl('req', '-new', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-subj', f'/CN={HOST}',
                     '-keyout', str(d / 'server.key'), '-out', str(d / 'server.csr'))
        self.openssl('x509', '-req', '-in', str(d / 'server.csr'), '-CA', str(ca / 'ca.crt'), '-CAkey', str(ca / 'ca.key'),
                     '-set_serial', '1', '-days', '30', '-extfile', str(d / 'ext'), '-out', str(d / 'server.crt'))
        return d

    def pki(self, servidor, ca=True, origen=None):
        archivos = {'pki/proxy/server.crt': servidor / 'server.crt', 'pki/proxy/server.key': servidor / 'server.key'}
        if ca:
            archivos['pki/proxy/ca.crt'] = self.interna / 'ca.crt'
        if origen:
            archivos['pki/proxy/origin-ca.crt'] = origen / 'ca.crt'
        return archivos

    def test_layout_productivo_origin_ca_firma_server_y_ca_interna_no(self):
        archivos = self.pki(self.servidor(self.origen, 's'), origen=self.origen)
        informe, bloqueos = f.tls_proxy(archivos, HOST)
        self.assertEqual(bloqueos, [])
        self.assertEqual(informe['caSalud'], 'pki/proxy/origin-ca.crt')
        self.assertTrue(informe['verificado'])
        # El healthcheck anterior (siempre ca.crt) falla con este mismo material: es el defecto corregido.
        with self.assertRaises(ssl.SSLCertVerificationError):
            f.handshake_tls(archivos['pki/proxy/server.crt'], archivos['pki/proxy/server.key'], self.interna / 'ca.crt', HOST)

    def test_sin_origin_ca_se_usa_ca_crt(self):
        informe, bloqueos = f.tls_proxy(self.pki(self.servidor(self.interna, 's')), HOST)
        self.assertEqual(bloqueos, [])
        self.assertEqual(informe['caSalud'], 'pki/proxy/ca.crt')

    def test_ca_seleccionada_incompatible_bloquea(self):
        # Sin origin-ca.crt, server.crt emitido por otra CA con el mismo CN.
        informe, bloqueos = f.tls_proxy(self.pki(self.servidor(self.origen, 's')), HOST)
        self.assertFalse(informe['verificado'])
        self.assertEqual(len(bloqueos), 1)
        self.assertIn('pki/proxy/ca.crt no verifica pki/proxy/server.crt', bloqueos[0])
        # origin-ca.crt presente tiene prioridad: si no emitió server.crt, también bloquea (no se cae a ca.crt).
        _, bloqueos = f.tls_proxy(self.pki(self.servidor(self.interna, 's2'), origen=self.origen), HOST)
        self.assertIn('pki/proxy/origin-ca.crt no verifica', bloqueos[0])

    def test_nombre_clave_o_material_ausente_bloquean(self):
        ajeno = self.servidor(self.origen, 'ajeno', sans='DNS:otro.example')
        self.assertTrue(f.tls_proxy(self.pki(ajeno, origen=self.origen), HOST)[1])
        mezclado = self.pki(self.servidor(self.origen, 's'), origen=self.origen)
        mezclado['pki/proxy/server.key'] = self.servidor(self.origen, 'otra') / 'server.key'  # clave que no corresponde
        self.assertTrue(f.tls_proxy(mezclado, HOST)[1])
        sin_ca = self.pki(self.servidor(self.interna, 's3'), ca=False)
        self.assertIn('sin CA', f.tls_proxy(sin_ca, HOST)[1][0])
        sin_key = {k: v for k, v in sin_ca.items() if not k.endswith('server.key')}
        self.assertTrue(f.tls_proxy(sin_key, HOST)[1])
        self.assertTrue(f.tls_proxy(self.pki(self.servidor(self.interna, 's4')), None)[1])

    def plan_con(self, pki_dir):
        inv = {'raiz': self.base, 'proyecto': 'legado', 'env': {'FORM_HOSTNAME': HOST}, 'meta': {},
               'servicios': {'mysql': {'Id': 'm'}}, 'entradas': [('pki/proxy', pki_dir, 'proxy:/run/pki')],
               'montajes': [], 'bloqueos': [], 'noMigrado': [], 'imagenes': {}}
        a = argparse.Namespace(legado=str(self.base), destino=None, limite_gib=40, respaldo_local=True, ignorar_montaje=[])
        with patch.object(f, 'inventario_legado', return_value=inv), \
                patch.object(f, 'base_datos', return_value={'bytes': 0, 'conteos': {}, 'flyway': '12', 'huellas': {},
                                                            'controles': {'aceptarNuevos': True, 'recuperar': True}}):
            return f.plan(a)

    def directorio_proxy(self, nombre, servidor, origen=None):
        d = self.base / nombre
        d.mkdir()
        for archivo in ['server.crt', 'server.key']:
            shutil.copy(servidor / archivo, d / archivo)
        shutil.copy(self.interna / 'ca.crt', d / 'ca.crt')
        if origen:
            shutil.copy(origen / 'ca.crt', d / 'origin-ca.crt')
        return d

    def test_plan_informa_la_ca_y_bloquea_la_incompatibilidad(self):
        bueno = self.plan_con(self.directorio_proxy('p-ok', self.servidor(self.origen, 's'), self.origen))
        self.assertEqual(bueno['bloqueos'], [])
        self.assertEqual(bueno['proxyTls']['caSalud'], 'pki/proxy/origin-ca.crt')
        malo = self.plan_con(self.directorio_proxy('p-mal', self.servidor(self.origen, 's2')))
        self.assertTrue(any('healthcheck del proxy' in b for b in malo['bloqueos']))

    def test_transicion_no_interrumpe_con_ca_incompatible(self):
        llamado = []
        pki_dir = self.directorio_proxy('p-mal', self.servidor(self.origen, 's'))
        plan_real = self.plan_con(pki_dir)
        a = argparse.Namespace(legado='/srv/l', raiz='/srv/n', clave='k', respaldos='/e', unidad_legado='u.service',
                               limite_gib=40, respaldo_local=True, ignorar_montaje=[], sin_systemd=False)
        with patch.object(f, 'requiere_root'), patch.object(f, 'clave'), patch.object(f, 'plan', return_value=plan_real), \
                patch.object(f, 'detener', side_effect=lambda ids: llamado.append('detener')), \
                patch.object(f, 'respaldar_legado', side_effect=lambda *x, **k: llamado.append('respaldo')):
            with self.assertRaisesRegex(f.Rechazo, 'healthcheck del proxy'):
                f.transicion(a)
        self.assertEqual(llamado, [])


class HealthcheckProxyComposeTest(unittest.TestCase):
    """El `test` real del healthcheck del proxy (infra/formulario/compose.yml) ejecutado con sh y curl
    contra un servidor TLS local: misma regla que PROXY_CA_SALUD y verificación estricta."""

    @staticmethod
    def comando():
        texto = (ROOT / 'infra/formulario/compose.yml').read_text()
        proxy = texto.split('\n  proxy:\n', 1)[1].split('\n  inspector:\n', 1)[0]
        linea = next(l for l in proxy.splitlines() if l.strip().startswith('test:'))
        tipo, cmd = json.loads(linea.split('test:', 1)[1])
        assert tipo == 'CMD-SHELL'
        return cmd

    def test_sin_modo_inseguro_y_mismo_orden_que_formulario(self):
        cmd = self.comando()
        for inseguro in [' -k ', '--insecure', '--no-verify', 'verify=0']:
            self.assertNotIn(inseguro, cmd + ' ')
        self.assertIn('--cacert', cmd)
        posiciones = [cmd.index('/run/pki/' + n) for n in f.PROXY_CA_SALUD]
        self.assertEqual(posiciones, sorted(posiciones))

    @unittest.skipUnless(shutil.which('openssl') and shutil.which('curl') and shutil.which('sh'), 'openssl, curl y sh requeridos')
    def test_ejecuta_el_healthcheck_con_ambas_ca_y_rechaza_la_incompatible(self):
        import http.server
        import threading
        pk = TlsProxyTest('run')
        pk.setUp()
        self.addCleanup(pk.tearDown)

        def probar(nombre, servidor, origen):
            pki = pk.directorio_proxy(nombre, servidor, origen)
            contexto = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
            contexto.load_cert_chain(str(pki / 'server.crt'), str(pki / 'server.key'))

            class Salud(http.server.BaseHTTPRequestHandler):
                def do_GET(self):
                    self.send_response(200 if self.path == '/acceso-temporal/salud' else 404)
                    self.send_header('Content-Length', '0')  # sin él, curl ve EOF TLS sin close_notify (56)
                    self.end_headers()

                def log_message(self, *args):
                    pass

            httpd = ServidorSilencioso(('127.0.0.1', 0), Salud)
            httpd.socket = contexto.wrap_socket(httpd.socket, server_side=True)
            hilo = threading.Thread(target=httpd.serve_forever, daemon=True)
            hilo.start()
            try:
                # Interpolación de Compose: $$ -> $, ${FORM_HEALTH_PATH:-x} -> x; rutas y puerto del entorno de prueba.
                cmd = (self.comando().replace('$$', '$').replace('${FORM_HEALTH_PATH:-/acceso-temporal/salud}',
                                                                 '/acceso-temporal/salud')
                       .replace('/run/pki', str(pki)).replace(':8443', f':{httpd.server_port}'))
                r = subprocess.run(['sh', '-c', cmd], env={'PATH': os.environ['PATH'], 'FORM_HOSTNAME': 'localhost'},
                                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=30)
                return r.returncode
            finally:
                httpd.shutdown()
                httpd.server_close()

        self.assertEqual(probar('hc-origen', pk.servidor(pk.origen, 'a'), pk.origen), 0)
        self.assertEqual(probar('hc-interna', pk.servidor(pk.interna, 'b'), None), 0)
        self.assertNotEqual(probar('hc-productivo-sin-origin', pk.servidor(pk.origen, 'c'), None), 0)
        self.assertNotEqual(probar('hc-origin-incompatible', pk.servidor(pk.interna, 'd'), pk.origen), 0)




PROPS_PRODUCCION = ('publico.recepcion.habilitada=true\nformulario.recepcion.habilitada=true\n'
                    'publico.integracion.habilitada=true\npublico.recepcion.custodia-durable-autorizada=true\n')


class ValidacionConPullTest(unittest.TestCase):
    """Regresión DDN-UBUNTU 15/11/2026: con operation_control.pull_enabled=1 la validación (que cerraba la
    integración por propiedad) no arrancaba. Ahora conserva la integración y cierra /integracion y /operacion."""

    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.base = Path(self.temp.name)

    def tearDown(self):
        self.temp.cleanup()

    def props(self, texto):
        p = self.base / 'application.properties'
        p.write_text(texto)
        return p

    def test_entorno_de_validacion_no_cierra_integracion_y_activa_el_filtro(self):
        self.assertNotIn('PUBLICO_INTEGRACION_HABILITADA', f.CERRADO)
        self.assertEqual(f.CERRADO['FORMULARIO_VALIDACION_CERRADA'], 'true')
        for clave in ['PUBLICO_RECEPCION_HABILITADA', 'FORMULARIO_RECEPCION_HABILITADA', 'PUBLICO_NNA_HABILITADO',
                      'PISEE_SRCEI_ENABLED', 'CICLOVIDA_ONLINEHABILITADO', 'CICLOVIDA_ELIMINACION_HABILITADA']:
            self.assertEqual(f.CERRADO[clave], 'false', clave)

    def test_arranque_con_pull_abierto_y_cerrado(self):
        props = self.props(PROPS_PRODUCCION)
        for aceptar, pull in [(True, True), (True, False), (False, True), (False, False)]:
            informe, bloqueos = f.arranque_validacion(props, {'aceptarNuevos': aceptar, 'recuperar': pull})
            self.assertEqual(bloqueos, [], (aceptar, pull))
            self.assertTrue(informe['integracion'])

    def test_integracion_cerrada_en_properties_con_pull_abierto_bloquea_el_plan(self):
        props = self.props(PROPS_PRODUCCION.replace('publico.integracion.habilitada=true', 'publico.integracion.habilitada=false'))
        self.assertTrue(f.arranque_validacion(props, {'aceptarNuevos': False, 'recuperar': True})[1])
        self.assertEqual(f.arranque_validacion(props, {'aceptarNuevos': True, 'recuperar': False})[1], [])  # custodia autorizada
        # Con la regla anterior (integración cerrada por entorno) la validación productiva no arrancaba:
        with patch.dict(f.CERRADO, {'PUBLICO_INTEGRACION_HABILITADA': 'false'}):
            self.assertTrue(f.arranque_validacion(self.props(PROPS_PRODUCCION), {'aceptarNuevos': True, 'recuperar': True})[1])

    def test_caddyfile_de_validacion_bloquea_antes_de_todo_handle(self):
        original = (ROOT / 'infra/ubuntu/Caddyfile.production').read_text()
        texto = f.caddyfile_validacion(original)
        bloque = texto.index('@validacion path /integracion /integracion/* /operacion /operacion/*')
        self.assertLess(texto.index('respond @private'), bloque)
        self.assertLess(bloque, texto.index('respond @validacion "Validación cerrada" 503'))
        self.assertLess(texto.index('respond @validacion'), texto.index('handle @bloque'))
        self.assertEqual(texto.replace(f.BLOQUE_CADDY_VALIDACION, ''), original)  # nada más cambia
        with self.assertRaises(f.Rechazo):
            f.caddyfile_validacion(original.replace(f.ANCLA_CADDY, ''))

    def test_validacion_yml_monta_el_caddyfile_de_validacion(self):
        infra = self.base / 'infra'
        infra.mkdir()
        (infra / 'Caddyfile').write_text((ROOT / 'infra/ubuntu/Caddyfile.production').read_text())
        f.generar_validacion(self.base)
        yml = (infra / 'validacion.yml').read_text()
        self.assertIn('FORMULARIO_VALIDACION_CERRADA: "true"', yml)
        self.assertNotIn('PUBLICO_INTEGRACION_HABILITADA', yml)
        self.assertIn('volumes: !override', yml)
        self.assertIn('${FORMULARIO_RAIZ}/infra/Caddyfile.validacion:/etc/caddy/Caddyfile:ro', yml)
        self.assertIn('${FORMULARIO_RAIZ}/pki/proxy:/run/pki:ro', yml)
        self.assertIn('respond @validacion', (infra / 'Caddyfile.validacion').read_text())

    def test_produccion_rechaza_la_marca_de_validacion(self):
        self.assertTrue(f.app_en_validacion({'Config': {'Env': ['A=1', 'FORMULARIO_VALIDACION_CERRADA=true']}}))
        self.assertFalse(f.app_en_validacion({'Config': {'Env': ['PUBLICO_INTEGRACION_HABILITADA=true']}}))
        self.assertFalse(f.app_en_validacion(None))

    def test_sonda_directa_a_la_app_exige_503_con_cabecera(self):
        cerrada = 'HTTP/1.1 503 \r\nx-formulario-validacion: cerrada\r\ncache-control: no-store\r\n\r\n'
        with patch.object(f, 'run', return_value=cerrada):
            self.assertEqual(f.sondear_app_validacion('p')[1], [])
        for respuesta in ['HTTP/1.1 401 \r\n\r\n', 'HTTP/1.1 503 \r\n\r\n', 'HTTP/1.1 200 \r\n\r\n', '']:
            with patch.object(f, 'run', return_value=respuesta):
                self.assertEqual(len(f.sondear_app_validacion('p')[1]), len(f.RUTAS_CERRADAS_VALIDACION), respuesta)
        llamadas = []
        with patch.object(f, 'run', side_effect=lambda args, **k: llamadas.append(args) or cerrada):
            f.sondear_app_validacion('p')
        self.assertFalse(any('Authorization' in ' '.join(a) for a in llamadas))  # nunca envía credenciales


@unittest.skipUnless(shutil.which('openssl'), 'openssl requerido')
class SondaProxyValidacionTest(unittest.TestCase):
    """Sonda HTTP real (TLS estricto) contra servidores que emulan el proxy de validación."""

    def servidor(self, responder):
        import http.server
        import threading
        pk = TlsProxyTest('run')
        pk.setUp()
        self.addCleanup(pk.tearDown)
        raiz = pk.base / 'raiz'
        (raiz / 'pki').mkdir(parents=True)
        pki = pk.directorio_proxy('raiz/pki/proxy', pk.servidor(pk.origen, 's'), pk.origen)
        contexto = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        contexto.load_cert_chain(str(pki / 'server.crt'), str(pki / 'server.key'))

        class Manejador(http.server.BaseHTTPRequestHandler):
            def responder(self):
                n = int(self.headers.get('Content-Length') or 0)
                self.rfile.read(n)
                estado, cabeceras = responder(self.command, self.path)
                self.send_response(estado)
                for k, v in cabeceras.items():
                    self.send_header(k, v)
                self.send_header('Content-Length', '0')
                self.end_headers()
            do_GET = do_POST = do_PUT = responder

            def log_message(self, *args):
                pass

        httpd = ServidorSilencioso(('127.0.0.1', 0), Manejador)
        httpd.socket = contexto.wrap_socket(httpd.socket, server_side=True)
        threading.Thread(target=httpd.serve_forever, daemon=True).start()
        self.addCleanup(httpd.server_close)
        self.addCleanup(httpd.shutdown)
        return raiz, httpd.server_port

    @staticmethod
    def caddy(metodo, ruta):
        cerrada = ruta.lower().startswith(('/integracion', '/operacion'))
        return (503, {}) if cerrada else (200, {})

    def test_proxy_que_bloquea_pasa(self):
        raiz, puerto = self.servidor(self.caddy)
        resultados, problemas = f.sondear_proxy_validacion(raiz, HOST, puerto)
        self.assertEqual(problemas, [])
        self.assertEqual(resultados['POST /integracion/v3/formulario-completo/entregas/reclamar'], 503)

    def test_proxy_que_deja_pasar_integracion_falla(self):
        # Sin bloqueo en el proxy: la solicitud llega a la app (503 CON cabecera) o a un backend abierto (200/401).
        for respuesta in [(503, {'X-Formulario-Validacion': 'cerrada'}), (401, {}), (200, {})]:
            raiz, puerto = self.servidor(lambda m, r, x=respuesta: x if r.lower().startswith('/integracion') else (200, {}))
            problemas = f.sondear_proxy_validacion(raiz, HOST, puerto)[1]
            self.assertTrue(any('/integracion' in p for p in problemas), respuesta)

    def test_proxy_sin_salud_o_inaccesible_falla(self):
        raiz, puerto = self.servidor(lambda m, r: (502, {}))
        self.assertIn('sin salud', ' '.join(f.sondear_proxy_validacion(raiz, HOST, puerto)[1]))
        self.assertIn('inaccesible', ' '.join(f.sondear_proxy_validacion(raiz, HOST, 1)[1]))


@unittest.skipUnless(os.environ.get('FORMULARIO_PROXY_IMAGE') and shutil.which('docker') and shutil.which('openssl'),
                     'FORMULARIO_PROXY_IMAGE (imagen Caddy del proxy), docker y openssl requeridos')
class CaddyValidacionHttpTest(unittest.TestCase):
    """Caddy REAL con el Caddyfile de validación derivado del productivo: /integracion y /operacion 503 incluso con
    credencial; el resto se encamina al backend (502 aquí: sin app)."""

    def test_caddy_real_bloquea_integracion_y_operacion(self):
        pk = TlsProxyTest('run')
        pk.setUp()
        self.addCleanup(pk.tearDown)
        # FORM_HOSTNAME no puede ser 'localhost' (Caddy rechaza el host repetido en @wrongHost): hostname real + --resolve.
        pki = pk.directorio_proxy('pki', pk.servidor(pk.origen, 's'), pk.origen)
        for archivo in pki.iterdir():
            archivo.chmod(0o644)
        caddy = pk.base / 'Caddyfile'
        caddy.write_text(f.caddyfile_validacion((ROOT / 'infra/ubuntu/Caddyfile.production').read_text()))
        caddy.chmod(0o644)
        rutas = [m + ' ' + r for m, r in f.RUTAS_CERRADAS_VALIDACION] + [
            'GET /integracion', 'GET /integracion/', 'GET /Integracion/v1/comunicaciones/pendientes',
            'GET /integracion%2Fv1/comunicaciones/pendientes', 'GET /operacion', 'GET /api/session']
        guion = ('caddy run --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null 2>&1 & '
                 'for i in $(seq 50); do curl -s -o /dev/null --cacert /run/pki/origin-ca.crt https://localhost:8443/ && break; sleep 0.2; done; '
                 + ' '.join(f'printf "%s|" {shlex_quote(r)}; curl -s -o /tmp/b -w "%{{http_code}}|" --cacert /run/pki/origin-ca.crt '
                            f'-X {r.split()[0]} -H "Authorization: Bearer integracion-sintetica-validacion-cerrada-2026" '
                            f'--path-as-is --resolve {HOST}:8443:127.0.0.1 https://{HOST}:8443{r.split()[1]}; head -c 40 /tmp/b; echo;' for r in rutas))
        r = subprocess.run(['docker', 'run', '--rm', '--network', 'none', '--user', '0:0', '-e', f'FORM_HOSTNAME={HOST}',
                            '-e', 'XDG_CONFIG_HOME=/tmp', '-e', 'XDG_DATA_HOME=/tmp',
                            '-v', f'{caddy}:/etc/caddy/Caddyfile:ro', '-v', f'{pki}:/run/pki:ro',
                            '--entrypoint', 'sh', os.environ['FORMULARIO_PROXY_IMAGE'], '-c', guion],
                           stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=120)
        filas = dict(l.split('|', 1) for l in r.stdout.decode().splitlines() if '|' in l)
        self.assertEqual(len(filas), len(rutas), r.stdout.decode() + r.stderr.decode())
        for ruta, valor in filas.items():
            estado, cuerpo = valor.split('|', 1)
            if ruta == 'GET /api/session':
                self.assertEqual(estado, '502', ruta)  # se encamina a la app (ausente): no bloqueado
            else:
                self.assertEqual(estado, '503', f'{ruta}: {valor}')
                if '/operacion' not in ruta.lower():
                    self.assertIn('Validaci', cuerpo, ruta)


def shlex_quote(texto):
    import shlex
    return shlex.quote(texto)


ENV_COMPOSE = {'COMPOSE_PROJECT_NAME': 'ddn-prueba-config', 'FORMULARIO_RAIZ': '/nonexistent', 'FORM_HOSTNAME': HOST,
               'FORM_HTTPS_PORT': '24443', 'FORM_VALIDACION_PORT': '30444', 'FORM_IMAGE': 'sha256:00', 'PROXY_IMAGE': 'sha256:00',
               'PISEE_IMAGE': 'sha256:00', 'MYSQL_IMAGE': 'sha256:00', 'ANTIVIRUS_IMAGE': 'sha256:00', 'INSPECTOR_IMAGE': 'sha256:00',
               'SALIDA_SUBNET': '10.203.76.0/28', 'FORM_TRUSTED_PROXIES': '10.203.76.1/32', 'PISEE_SUBNET': '10.203.75.0/29',
               'PISEE_NODE_IPV4': '10.203.75.2', 'PISEE_BACKEND_IPV4': '10.203.75.3', 'PISEE_IDENTIDAD': 'x',
               'FORM_HEALTH_PATH': '/acceso-temporal/salud'}


def compose_disponible():
    return shutil.which('docker') and subprocess.run(['docker', 'compose', 'version'], stdout=subprocess.DEVNULL,
                                                      stderr=subprocess.DEVNULL).returncode == 0


class DependenciasValidacionTest(unittest.TestCase):
    """Regresión del ensayo 2 en DDN-UBUNTU: `depends_on: !reset` vaciaba las dependencias de app en la validación
    (la app arrancaba antes que ClamAV). Debe ser `!override`: mysql, antivirus e inspector sanos, sin pisee."""

    def test_validacion_reemplaza_y_no_vacia_las_dependencias(self):
        with tempfile.TemporaryDirectory() as d:
            raiz = Path(d)
            (raiz / 'infra').mkdir()
            (raiz / 'infra/Caddyfile').write_text((ROOT / 'infra/ubuntu/Caddyfile.production').read_text())
            f.generar_validacion(raiz)
            yml = (raiz / 'infra/validacion.yml').read_text()
        self.assertIn('depends_on: !override', yml)
        self.assertNotIn('!reset', yml)

    @unittest.skipUnless(compose_disponible(), 'docker compose requerido')
    def test_docker_compose_config_resuelve_tres_dependencias_sanas_sin_pisee(self):
        with tempfile.TemporaryDirectory() as d:
            raiz = Path(d)
            (raiz / 'infra').mkdir()
            (raiz / 'infra/Caddyfile').write_text((ROOT / 'infra/ubuntu/Caddyfile.production').read_text())
            f.generar_validacion(raiz)
            env = raiz / 'f.env'
            env.write_text(''.join(f'{k}={v}\n' for k, v in ENV_COMPOSE.items()))

            def config(*extra):
                r = subprocess.run(['docker', 'compose', '--env-file', str(env), '-f', str(ROOT / 'infra/formulario/compose.yml'),
                                    *extra, 'config', '--format', 'json'], stdout=subprocess.PIPE, stderr=subprocess.PIPE, cwd=d)
                self.assertEqual(r.returncode, 0, r.stderr.decode())
                return json.loads(r.stdout)['services']
            validacion = config('-f', str(raiz / 'infra/validacion.yml'))
            produccion = config()
        dependencias = {k: v['condition'] for k, v in validacion['app']['depends_on'].items()}
        self.assertEqual(dependencias, {'mysql': 'service_healthy', 'antivirus': 'service_healthy', 'inspector': 'service_healthy'})
        self.assertEqual({k: v['condition'] for k, v in produccion['app']['depends_on'].items()},
                         {**dependencias, 'pisee': 'service_healthy'})
        self.assertIn('FORMULARIO_VALIDACION_CERRADA', validacion['app']['environment'])
        self.assertTrue(any(v.get('target') == '/etc/caddy/Caddyfile' and v['source'].endswith('/infra/Caddyfile.validacion')
                            for v in validacion['proxy']['volumes']))
        self.assertNotIn('FORMULARIO_VALIDACION_CERRADA', produccion['app'].get('environment') or {})


@unittest.skipUnless(shutil.which('bash') and shutil.which('perl'), 'bash y perl requeridos')
class SaludAntivirusTest(unittest.TestCase):
    """El healthcheck de antivirus debe garantizar los DOS canales que usa app: TCP 3310 (adjuntos) y el socket
    Unix LocalSocket (multimedia, /ipc/antivirus/clamd.sock en app). Antes solo comprobaba TCP."""

    @staticmethod
    def comando():
        texto = (ROOT / 'infra/formulario/compose.yml').read_text()
        bloque = texto.split('\n  antivirus:\n', 1)[1].split('\n  pisee:\n', 1)[0]
        linea = next(l for l in bloque.splitlines() if l.strip().startswith('test:'))
        cmd = json.loads(linea.split('test:', 1)[1])
        assert cmd[:3] == ['CMD', 'bash', '-ec'], cmd
        return cmd[3].replace('$$', '$')

    def test_ruta_del_socket_coincide_con_clamd_y_con_la_app(self):
        local = next(l.split()[1] for l in (ROOT / 'infra/ubuntu/clamd.conf').read_text().splitlines()
                     if l.strip().startswith('LocalSocket '))
        self.assertEqual(local, '/ipc/clamd.sock')
        self.assertIn('q(' + local + ')', self.comando())
        compose = (ROOT / 'infra/formulario/compose.yml').read_text()
        self.assertIn('${FORMULARIO_RAIZ}/ipc/antivirus:/ipc\n', compose)            # antivirus: /ipc/clamd.sock
        self.assertIn('${FORMULARIO_RAIZ}/ipc/antivirus:/ipc/antivirus\n', compose)  # app: /ipc/antivirus/clamd.sock
        self.assertIn('/dev/tcp/127.0.0.1/3310', self.comando())

    def ejecutar(self, tcp, unix):
        import socket as so
        import threading
        with tempfile.TemporaryDirectory() as d:
            ruta = Path(d) / 'clamd.sock'
            servidores = []

            def atender(srv, respuesta):
                srv.settimeout(10)
                try:
                    c, _ = srv.accept()
                    with c:
                        c.recv(64)
                        c.sendall(respuesta)
                except OSError:
                    pass
            puerto = 1
            if tcp:
                t = so.socket()
                t.bind(('127.0.0.1', 0))
                t.listen(1)
                puerto = t.getsockname()[1]
                servidores.append((t, tcp))
            if unix:
                u = so.socket(so.AF_UNIX)
                u.bind(str(ruta))
                u.listen(1)
                servidores.append((u, unix))
            for srv, respuesta in servidores:
                threading.Thread(target=atender, args=(srv, respuesta), daemon=True).start()
            cmd = self.comando().replace('/dev/tcp/127.0.0.1/3310', f'/dev/tcp/127.0.0.1/{puerto}').replace('q(/ipc/clamd.sock)', f'q({ruta})')
            try:
                return subprocess.run(['bash', '-ec', cmd], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=20).returncode
            finally:
                for srv, _ in servidores:
                    srv.close()

    def test_sano_solo_si_responden_tcp_y_socket_unix(self):
        self.assertEqual(self.ejecutar(b'PONG\n', b'PONG\n'), 0)
        self.assertNotEqual(self.ejecutar(b'PONG\n', None), 0)       # el caso real: TCP listo, socket Unix aún no
        self.assertNotEqual(self.ejecutar(None, b'PONG\n'), 0)
        self.assertNotEqual(self.ejecutar(b'PONG\n', b'ERROR\n'), 0)

class PaqueteReleaseTest(unittest.TestCase):
    def test_docs_operativos_del_paquete_incluyen_los_que_enlazan(self):
        """El paquete 7395a3f omitía GUIA_OPERATIVA_PRODUCCION.md aunque REINSTALACION la enlaza."""
        import re
        spec_p = importlib.util.spec_from_file_location('empaquetar', ROOT / 'scripts/linux/empaquetar-release.py')
        paquete = importlib.util.module_from_spec(spec_p)
        spec_p.loader.exec_module(paquete)
        docs = {i for i in paquete.INCLUDE if i.startswith('docs/')}
        self.assertIn('docs/GUIA_OPERATIVA_PRODUCCION.md', docs)
        for doc in docs:
            self.assertTrue((ROOT / doc).is_file(), doc)
        # El procedimiento de reinstalación (y lo que enlaza) debe poder seguirse solo con el paquete.
        for doc in ['docs/REINSTALACION_LIMPIA_FORMULARIO.md', 'docs/GUIA_OPERATIVA_PRODUCCION.md']:
            for enlace in re.findall(r'\]\(([A-Z0-9_]+\.md)(?:#[^)]*)?\)', (ROOT / doc).read_text()):
                self.assertIn('docs/' + enlace, docs, f'{doc} enlaza {enlace}, que no viaja en el paquete')



# ----------------------------------------------------------------------------- A08a (SIGER 0.9.1)
def tar_docker_save(almacen, config_hex, comprimir=False):
    """Salida sintética de `docker save` de los dos almacenes: containerd (layout OCI, Config en blobs/sha256/) y
    overlay2 (Config <hex>.json en la raíz)."""
    import io as _io
    import gzip as _gzip
    import tarfile as _tarfile
    raw = _io.BytesIO()
    with _tarfile.open(fileobj=raw, mode='w') as tar:
        def agregar(nombre, datos):
            info = _tarfile.TarInfo(nombre)
            info.size = len(datos)
            tar.addfile(info, _io.BytesIO(datos))
        if almacen == 'containerd':
            agregar('blobs/sha256/' + config_hex, b'{}')
            agregar('index.json', b'{"schemaVersion":2}')
            agregar('oci-layout', b'{"imageLayoutVersion":"1.0.0"}')
            agregar('manifest.json', json.dumps([{'Config': 'blobs/sha256/' + config_hex, 'RepoTags': ['x:1'], 'Layers': []}]).encode())
        else:
            agregar('manifest.json', json.dumps([{'Config': config_hex + '.json', 'RepoTags': ['x:1'], 'Layers': []}]).encode())
            agregar(config_hex + '.json', b'{}')
    datos = raw.getvalue()
    return _gzip.compress(datos) if comprimir else datos


CFG = 'c' * 64
MAN = 'sha256:' + 'a' * 64


class IdentidadImagenTest(unittest.TestCase):
    """Punto 4 del GO: identidad por ID local o digest de configuración, sin depender del almacén."""
    def test_digest_de_configuracion_en_ambos_almacenes_y_comprimido(self):
        import io as _io
        for almacen in ['containerd', 'overlay2']:
            for gz in [False, True]:
                self.assertEqual(f.config_de_tar(_io.BytesIO(tar_docker_save(almacen, CFG, gz))), 'sha256:' + CFG)
        with self.assertRaises(f.Rechazo):
            f.config_de_tar(_io.BytesIO(b'no es un tar'))

    def comprobar(self, local, esperado, config_guardada):
        import io as _io
        with patch.object(f, 'imagen_local', return_value=local), \
                patch.object(f, 'config_de_imagen', side_effect=lambda ref: f.config_de_tar(_io.BytesIO(config_guardada))):
            return f.coincide_imagen('ref', esperado)

    def test_containerd_id_es_el_manifiesto(self):
        guardada = tar_docker_save('containerd', CFG)
        self.assertTrue(self.comprobar(MAN, {'id': MAN, 'config': 'sha256:' + CFG}, guardada))
        # Otro ID local (otra carga, otro manifiesto) con la misma configuración: se acepta por el digest.
        self.assertTrue(self.comprobar('sha256:' + 'b' * 64, {'id': MAN, 'config': 'sha256:' + CFG}, guardada))

    def test_overlay2_id_es_la_configuracion(self):
        guardada = tar_docker_save('overlay2', CFG)
        self.assertTrue(self.comprobar('sha256:' + CFG, {'id': MAN, 'config': 'sha256:' + CFG}, guardada))

    def test_ni_id_ni_configuracion_coinciden_se_rechaza(self):
        for almacen in ['containerd', 'overlay2']:
            otra = tar_docker_save(almacen, 'd' * 64)
            self.assertFalse(self.comprobar('sha256:' + 'e' * 64, {'id': MAN, 'config': 'sha256:' + CFG}, otra))
        self.assertFalse(self.comprobar(None, {'id': MAN, 'config': 'sha256:' + CFG}, tar_docker_save('overlay2', CFG)))


class PaqueteTemporal:
    """PAQUETE = <tmp>/fuente con manifiesto.json en <tmp> (como un paquete de release extraído)."""
    def __init__(self, manifiesto):
        self.temp = tempfile.TemporaryDirectory()
        base = Path(self.temp.name)
        (base / 'fuente').mkdir()
        if manifiesto is not None:
            (base / 'manifiesto.json').write_text(json.dumps(manifiesto))
        self.patch = patch.object(f, 'PAQUETE', base / 'fuente')

    def __enter__(self):
        self.patch.start()
        return self

    def __exit__(self, *exc):
        self.patch.stop()
        self.temp.cleanup()


def manifiesto_v2(**extra):
    return {'schema': 'DDN_RELEASE_V2', 'commit': 'f' * 40, 'imagen': 'ddn-formulario:fff', 'imagenId': 'sha256:' + '1' * 64,
            'imagenConfig': 'sha256:' + '2' * 64, 'imagenInspector': 'ddn-formulario-inspector:fff',
            'imagenInspectorId': 'sha256:' + '3' * 64, 'imagenInspectorConfig': 'sha256:' + '4' * 64,
            'inspectorSha256': '5' * 64, **extra}


class ManifiestoPaqueteTest(unittest.TestCase):
    def args(self, **kw):
        return argparse.Namespace(**{'imagen_app': None, 'imagen_inspector': None, **kw})

    def test_commit_paquete_y_lectores_aceptan_v2(self):
        with PaqueteTemporal(manifiesto_v2()):
            self.assertEqual(f.commit_paquete(), 'f' * 40)
            self.assertEqual(f.manifiesto_paquete()['schema'], 'DDN_RELEASE_V2')
            with patch.object(f, 'imagen_local', side_effect=lambda ref: 'sha256:' + ('1' if 'inspector' not in ref else '3') * 64), \
                    patch.object(f, 'coincide_imagen', return_value=True):
                nuevas = f.imagenes_actualizacion(self.args())
        self.assertEqual(nuevas['app']['id'], 'sha256:' + '1' * 64)
        self.assertEqual(nuevas['inspector']['id'], 'sha256:' + '3' * 64)

    def test_paquete_sin_imagen_de_inspector_se_rechaza(self):
        anterior = {'schema': 'DDN_RELEASE_V1', 'commit': 'f' * 40, 'imagen': 'x', 'imagenId': 'sha256:' + '1' * 64}
        for manifiesto in [anterior, manifiesto_v2(imagenInspectorId=None)]:
            with PaqueteTemporal(manifiesto), patch.object(f, 'imagen_local', return_value='sha256:' + '1' * 64), \
                    patch.object(f, 'coincide_imagen', return_value=True):
                with self.assertRaisesRegex(f.Rechazo, 'sin imagen del inspector'):
                    f.imagenes_actualizacion(self.args())
                # Ni forzando la imagen se acepta un paquete sin inspector.
                with self.assertRaisesRegex(f.Rechazo, 'sin imagen del inspector'):
                    f.imagenes_actualizacion(self.args(imagen_inspector='otra'))

    def test_imagen_cargada_que_no_es_la_del_paquete_se_rechaza(self):
        with PaqueteTemporal(manifiesto_v2()), patch.object(f, 'imagen_local', return_value='sha256:' + '9' * 64), \
                patch.object(f, 'config_de_imagen', return_value='sha256:' + '8' * 64):
            with self.assertRaisesRegex(f.Rechazo, 'no es la del paquete'):
                f.imagenes_actualizacion(self.args())

    def test_imagen_no_cargada_y_sin_paquete(self):
        with PaqueteTemporal(manifiesto_v2()), patch.object(f, 'imagen_local', return_value=None):
            with self.assertRaisesRegex(f.Rechazo, 'no cargada'):
                f.imagenes_actualizacion(self.args())
        with PaqueteTemporal(None), patch.object(f, 'imagen_local', return_value='sha256:' + '7' * 64):
            with self.assertRaisesRegex(f.Rechazo, 'indicar --imagen-app e --imagen-inspector'):
                f.imagenes_actualizacion(self.args(imagen_app='a'))
            forzadas = f.imagenes_actualizacion(self.args(imagen_app='a', imagen_inspector='i'))
        self.assertTrue(forzadas['app']['forzada'] and forzadas['inspector']['forzada'])


ID_APP_ANTES, ID_INS_ANTES = 'sha256:' + 'a1' * 32, 'sha256:' + 'b1' * 32
ID_APP_NUEVA, ID_INS_NUEVA = 'sha256:' + 'a2' * 32, 'sha256:' + 'b2' * 32


class ActualizacionTest(unittest.TestCase):
    """actualizar: paquete, preservación, orden, reversión por ID y recuperación desde la exportación."""
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        base = Path(self.temp.name)
        self.raiz, self.respaldos = base / 'formulario', base / 'respaldos'
        (self.raiz / 'infra').mkdir(parents=True)
        (self.raiz / 'bin').mkdir()
        self.respaldos.mkdir()
        (self.raiz / 'instalacion.json').write_text('{"version": 1}')
        self.env = (f'COMPOSE_PROJECT_NAME=formulario\nFORMULARIO_RAIZ={self.raiz}\nFORM_IMAGE={ID_APP_ANTES}\n'
                    f'PROXY_IMAGE=sha256:{"c" * 64}\nINSPECTOR_IMAGE={ID_INS_ANTES}\nFORM_HOSTNAME=h\n')
        (self.raiz / 'formulario.env').write_text(self.env)
        for nombre in ['compose.yml', 'Caddyfile', 'mysql.cnf', 'clamd.conf', 'formulario.service', 'validacion.yml',
                       'Caddyfile.validacion']:
            (self.raiz / 'infra' / nombre).write_text('anterior ' + nombre)
        self.infra_antes = {p.name: p.read_bytes() for p in (self.raiz / 'infra').iterdir()}
        (self.raiz / 'bin/formulario.py').write_text('herramienta anterior')
        self.almacen = {ID_APP_ANTES, ID_INS_ANTES, ID_APP_NUEVA, ID_INS_NUEVA}
        self.etiquetas, self.eventos, self.falla, self.falla_reversion = {}, [], None, False
        self.contenedores = {'app': ID_APP_ANTES, 'inspector': ID_INS_ANTES}
        self.patches = [
            patch.object(f, 'requiere_root'), patch.object(f, 'clave', side_effect=lambda p: Path(p)),
            patch.object(f, 'respaldar_nueva', side_effect=self.respaldo),
            patch.object(f, 'imagenes_actualizacion', return_value={'app': {'id': ID_APP_NUEVA}, 'inspector': {'id': ID_INS_NUEVA}}),
            patch.object(f, 'imagen_local', side_effect=self.local),
            patch.object(f, 'exportar_imagen', side_effect=self.exportar),
            patch.object(f, 'cargar_imagen', side_effect=self.cargar),
            patch.object(f, 'coincide_imagen', side_effect=lambda ref, esp: self.local(ref) in (esp['id'], esp['config'])),
            patch.object(f, 'run', side_effect=self.docker),
            patch.object(f, 'contenedores', side_effect=self.listar),
            patch.object(f, 'verificar', side_effect=lambda a: self.eventos.append(('verificar',)) or {'ok': True, 'problemas': []}),
        ]
        for p in self.patches:
            p.start()

    def tearDown(self):
        for p in self.patches:
            p.stop()
        self.temp.cleanup()

    def respaldo(self, raiz, salida, passfile, mantenimiento=True):
        self.eventos.append(('respaldo',))
        return {'sha256': 'r' * 64}

    def local(self, ref):
        ref = self.etiquetas.get(ref, ref)
        return ref if ref in self.almacen else None

    def exportar(self, ref, salida):
        self.eventos.append(('exportar', ref))
        salida.write_text('exportada ' + self.etiquetas[ref] + ' ' + ref)
        return {'sha256': 'e' * 64, 'config': 'sha256:cfg-' + self.etiquetas[ref]}

    def cargar(self, archivo, huella):
        self.eventos.append(('cargar', Path(archivo).name))
        self.assertEqual(huella, 'e' * 64)
        _, imagen, etiqueta = Path(archivo).read_text().split()
        self.almacen.add(imagen)
        self.etiquetas[etiqueta] = imagen  # docker load restaura la etiqueta protectora

    def listar(self, proyecto, activos=False):
        return [{'Id': svc, 'Image': imagen, 'State': {'Running': True},
                 'Config': {'Labels': {'com.docker.compose.service': svc}}} for svc, imagen in self.contenedores.items()]

    def docker(self, args, **kw):
        if args[:2] == ['docker', 'tag']:
            self.etiquetas[args[3]] = args[2]
            self.eventos.append(('etiqueta', args[3]))
            return ''
        if args[:2] == ['docker', 'compose']:
            accion = [x for x in args[7:] if not x.endswith('.yml') and x != '-f']  # tras --project-name y --env-file
            reversion = 'inspector' in accion and 'app' in accion
            self.eventos.append(('compose', ' '.join(accion)))
            env = f.leer_env(self.raiz / 'formulario.env')
            if 'up' in accion:
                for svc in ['inspector', 'app']:
                    if svc in accion:
                        if not self.local(env[f.IMAGENES_ACTUALIZADAS[svc]]):
                            raise f.Rechazo(f'imagen de {svc} inexistente')
                        self.contenedores[svc] = self.local(env[f.IMAGENES_ACTUALIZADAS[svc]])
                if reversion and self.falla_reversion:
                    raise f.Rechazo('reversión imposible')
                if not reversion and 'app' in accion and self.falla:
                    error, self.falla = self.falla, None
                    if self.borrar_previas:
                        self.almacen -= {ID_APP_ANTES, ID_INS_ANTES}
                        self.etiquetas = {k: v for k, v in self.etiquetas.items() if v not in (ID_APP_ANTES, ID_INS_ANTES)}
                    raise error
            return ''
        return ''

    def ejecutar(self, falla=None, borrar_previas=False):
        self.falla, self.borrar_previas = falla, borrar_previas
        return f.actualizar(argparse.Namespace(raiz=str(self.raiz), clave='k', respaldos=str(self.respaldos),
                                               imagen_app=None, imagen_inspector=None))

    def test_orden_preservacion_y_solo_cambian_las_dos_imagenes(self):
        informe = self.ejecutar()
        tipos = [e[0] for e in self.eventos]
        self.assertLess(tipos.index('respaldo'), tipos.index('exportar'))
        composes = [e[1] for e in self.eventos if e[0] == 'compose']
        self.assertEqual(len(composes), 3)
        self.assertTrue(composes[0].startswith('up') and composes[0].endswith('inspector'), composes)
        self.assertIn('migrar', composes[1])
        self.assertIn('--force-recreate', composes[2])
        self.assertTrue(composes[2].endswith('app proxy'), composes)
        self.assertEqual(self.contenedores, {'app': ID_APP_NUEVA, 'inspector': ID_INS_NUEVA})
        antes, despues = f.leer_env(io_text(self.env)), f.leer_env(self.raiz / 'formulario.env')
        self.assertEqual({k for k in despues if despues[k] != antes.get(k)}, {'FORM_IMAGE', 'INSPECTOR_IMAGE'})
        self.assertEqual((despues['FORM_IMAGE'], despues['INSPECTOR_IMAGE']), (ID_APP_NUEVA, ID_INS_NUEVA))
        datos = json.loads((self.raiz / 'instalacion.json').read_text())
        preservadas = datos['imagenesPreservadas']
        self.assertEqual((preservadas['app']['id'], preservadas['inspector']['id']), (ID_APP_ANTES, ID_INS_ANTES))
        for svc in ['app', 'inspector']:
            self.assertTrue(preservadas[svc]['etiqueta'].startswith(f'formulario-previo/{svc}:'))
            self.assertTrue(Path(preservadas[svc]['exportacion']).is_file())
        ultima = datos['actualizaciones'][-1]
        self.assertEqual(ultima['imagenesNuevas'], {'app': ID_APP_NUEVA, 'inspector': ID_INS_NUEVA})
        self.assertEqual(ultima['imagenesAnteriores']['inspector']['id'], ID_INS_ANTES)
        self.assertEqual(informe['imagenesAnteriores']['app']['id'], ID_APP_ANTES)
        # Las unidades del respaldo automático se copian a infra/ (no se instalan).
        self.assertTrue((self.raiz / 'infra/formulario-respaldo.timer').is_file())

    def comprobar_revertida(self):
        self.assertEqual((self.raiz / 'formulario.env').read_text(), self.env)
        self.assertEqual({p.name: p.read_bytes() for p in (self.raiz / 'infra').iterdir()}, self.infra_antes)
        self.assertEqual((self.raiz / 'bin/formulario.py').read_text(), 'herramienta anterior')
        self.assertEqual(self.contenedores, {'app': ID_APP_ANTES, 'inspector': ID_INS_ANTES})
        ultima = [e[1] for e in self.eventos if e[0] == 'compose'][-1]
        self.assertIn('--force-recreate', ultima)
        self.assertTrue(ultima.endswith('inspector app proxy'), ultima)

    def test_falla_despues_de_migrar_revierte_inspector_app_y_proxy_por_id(self):
        with self.assertRaisesRegex(f.Rechazo, 'revertida a las imágenes anteriores'):
            self.ejecutar(f.Rechazo('app no quedó saludable'))
        self.comprobar_revertida()
        self.assertNotIn('cargar', [e[0] for e in self.eventos])

    def test_cualquier_excepcion_revierte(self):
        with self.assertRaisesRegex(f.Rechazo, 'revertida'):
            self.ejecutar(KeyError('inesperado'))
        self.comprobar_revertida()

    def test_imagenes_anteriores_borradas_se_recuperan_desde_la_exportacion(self):
        with self.assertRaisesRegex(f.Rechazo, 'revertida'):
            self.ejecutar(f.Rechazo('falla'), borrar_previas=True)
        self.assertEqual(sorted(e[1] for e in self.eventos if e[0] == 'cargar'),
                         sorted(Path(p).name for p in [json.loads((self.raiz / 'instalacion.json').read_text())
                                                       ['imagenesPreservadas'][s]['exportacion'] for s in ['app', 'inspector']]))
        self.comprobar_revertida()

    def test_etiqueta_de_formulario_env_borrada_se_fija_al_id_recuperado(self):
        self.env = self.env.replace(ID_APP_ANTES, 'ddn-formulario:anterior')
        (self.raiz / 'formulario.env').write_text(self.env)
        self.etiquetas['ddn-formulario:anterior'] = ID_APP_ANTES
        with self.assertRaises(f.Rechazo) as error:
            self.ejecutar(f.Rechazo('falla'), borrar_previas=True)
        informe = json.loads(str(error.exception).split('anteriores: ', 1)[1])
        self.assertEqual(informe['reversion']['envAjustado'], ['FORM_IMAGE'])
        despues = f.leer_env(self.raiz / 'formulario.env')
        self.assertEqual(despues['FORM_IMAGE'], ID_APP_ANTES)
        self.assertEqual({k: v for k, v in despues.items() if k != 'FORM_IMAGE'},
                         {k: v for k, v in f.leer_env(io_text(self.env)).items() if k != 'FORM_IMAGE'})
        self.assertEqual(self.contenedores, {'app': ID_APP_ANTES, 'inspector': ID_INS_ANTES})

    def test_reversion_fallida_se_informa_y_sale_distinto_de_cero(self):
        self.falla_reversion = True
        with self.assertRaisesRegex(f.Rechazo, 'REVERSIÓN FALLIDA'):
            self.ejecutar(f.Rechazo('falla'))
        self.falla_reversion = True
        self.falla = f.Rechazo('falla')
        self.borrar_previas = False
        (self.raiz / 'formulario.env').write_text(self.env)
        with patch.object(f, 'bloquear', return_value=None):
            self.assertEqual(f.main(['actualizar', '--raiz', str(self.raiz), '--clave', 'k', '--respaldos',
                                     str(self.respaldos)]), 1)

    def test_paquete_sin_inspector_se_rechaza_antes_de_respaldar(self):
        with patch.object(f, 'imagenes_actualizacion', side_effect=f.Rechazo('Paquete sin imagen del inspector')):
            with self.assertRaises(f.Rechazo):
                self.ejecutar()
        self.assertEqual(self.eventos, [])

    def test_imagen_en_uso_distinta_de_formulario_env_bloquea_antes_de_cambiar(self):
        self.contenedores['app'] = ID_APP_NUEVA
        with self.assertRaisesRegex(f.Rechazo, 'no coincide con FORM_IMAGE'):
            self.ejecutar()
        self.assertEqual((self.raiz / 'formulario.env').read_text(), self.env)
        self.assertNotIn('compose', [e[0] for e in self.eventos])


def io_text(texto):
    ruta = Path(tempfile.mkdtemp()) / 'env'
    ruta.write_text(texto)
    return ruta


class RespaldoAutomaticoTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        base = Path(self.temp.name)
        self.raiz = base / 'formulario'
        self.raiz.mkdir()
        (self.raiz / 'instalacion.json').write_text('{}')
        (self.raiz / 'formulario.env').write_text('COMPOSE_PROJECT_NAME=formulario\n')
        self.dir = base / 'formulario-respaldos-automaticos'
        self.dir.mkdir()
        self.ajenos = {'notas.txt': 'ajeno', 'formulario-auto-manual.gpg': 'ajeno',
                       'formulario-auto-20200101T000000Z.gpg.bak': 'ajeno', 'formulario-20200101T000000Z.gpg': 'ajeno'}
        for nombre, texto in self.ajenos.items():
            (self.dir / nombre).write_text(texto)
        self.sellos = iter(f'202612{d:02d}T041000Z' for d in range(1, 30))
        self.llamadas, self.falla = [], None
        self.libre = 500 * f.GIB
        self.patches = [patch.object(f, 'sello_utc', side_effect=lambda: next(self.sellos)),
                        patch.object(f, 'respaldar_nueva', side_effect=self.respaldo),
                        patch.object(f, 'estimar_respaldo', return_value=10 ** 6),
                        patch.object(f.shutil, 'disk_usage', side_effect=lambda p: shutil._ntuple_diskusage(10 ** 13, 0, self.libre))]
        for p in self.patches:
            p.start()

    def tearDown(self):
        for p in self.patches:
            p.stop()
        self.temp.cleanup()

    def respaldo(self, raiz, salida, passfile, mantenimiento=True):
        self.llamadas.append(Path(salida).name)
        Path(salida).write_bytes(b'cifrado' * 100)
        Path(salida).with_name(Path(salida).name + '.sha256').write_text('h' * 64 + '\n')
        if self.falla:
            raise self.falla
        return {'archivo': str(salida), 'sha256': 'h' * 64}

    def correr(self):
        return f.respaldar_automatico(self.raiz, Path('k'), True)

    def conservados(self):
        return sorted(p.name for p in self.dir.iterdir() if f.PATRON_AUTOMATICO.fullmatch(p.name))

    def ajenos_intactos(self):
        for nombre, texto in self.ajenos.items():
            self.assertEqual((self.dir / nombre).read_text(), texto, nombre)

    def test_cuatro_ejecuciones_dejan_tres_y_no_tocan_ajenos(self):
        for _ in range(4):
            r = self.correr()
        self.assertEqual(self.conservados(), [f'formulario-auto-202612{d:02d}T041000Z.gpg' for d in (2, 3, 4)])
        self.assertEqual(r['borrados'], ['formulario-auto-20261201T041000Z.gpg'])
        self.assertFalse((self.dir / 'formulario-auto-20261201T041000Z.gpg.sha256').exists())
        self.assertTrue(all(n.startswith('.parcial-formulario-auto-') for n in self.llamadas))
        self.assertFalse([p for p in self.dir.iterdir() if p.name.startswith('.parcial')])
        self.ajenos_intactos()
        ultimo = f.ultimo_automatico(self.raiz)
        self.assertEqual((ultimo['fecha'], ultimo['sha256']), ('2026-12-04T04:10:00Z', 'h' * 64))

    def test_verificacion_fallida_conserva_los_anteriores_y_borra_solo_el_temporal(self):
        for _ in range(3):
            self.correr()
        antes = self.conservados()
        self.falla = f.Rechazo('Descifrado o integridad GPG fallidos')
        with self.assertRaisesRegex(f.Rechazo, 'GPG'):
            self.correr()
        self.assertEqual(self.conservados(), antes)
        self.assertFalse([p for p in self.dir.iterdir() if p.name.startswith('.parcial')])
        self.ajenos_intactos()

    def test_espacio_insuficiente_cancela_sin_detener_nada(self):
        for libre in [3 * f.GIB, 10 * f.GIB]:  # menos de 2x+2 GiB, o menos de 10 GiB libres después
            self.libre = libre
            with self.assertRaisesRegex(f.Rechazo, 'Espacio insuficiente'):
                self.correr()
        self.assertEqual(self.llamadas, [])
        self.libre = 500 * f.GIB
        self.correr()
        # Con un automático previo, la base del cálculo es su tamaño.
        with patch.object(f, 'estimar_respaldo', side_effect=AssertionError('no debe estimar')):
            self.assertEqual(self.correr()['espacio']['base'], 'ultimo-automatico')

    def test_servicios_no_sanos_conserva_el_respaldo_verificado_y_sale_distinto_de_cero(self):
        self.falla = f.ServiciosNoSanos('servicios no sanos', {'sha256': 'h' * 64})
        with self.assertRaises(f.ServiciosNoSanos):
            self.correr()
        self.assertEqual(self.conservados(), ['formulario-auto-20261201T041000Z.gpg'])

    def test_automatico_solo_con_raiz(self):
        with self.assertRaises(SystemExit):
            f.main(['respaldar', '--legado', '/x', '--automatico', '--clave', 'k'])
        with self.assertRaises(SystemExit):
            f.main(['respaldar', '--raiz', '/x', '--automatico', '--salida', '/y', '--clave', 'k'])


class RespaldoReanudacionTest(unittest.TestCase):
    """Tras un respaldo con --mantenimiento, servicios no sanos al reanudar = código distinto de 0."""
    def test_reanudacion_fallida(self):
        with tempfile.TemporaryDirectory() as tmp:
            raiz = Path(tmp) / 'formulario'
            (raiz / 'store').mkdir(parents=True)
            (raiz / 'store/obj').write_text('x')
            (raiz / 'formulario.env').write_text('COMPOSE_PROJECT_NAME=formulario\nFORM_HOSTNAME=h\nFORM_HTTPS_PORT=1\n'
                                                 + ''.join(f'{k}=i\n' for k in ['FORM_IMAGE', 'PROXY_IMAGE', 'PISEE_IMAGE',
                                                                               'MYSQL_IMAGE', 'ANTIVIRUS_IMAGE', 'INSPECTOR_IMAGE',
                                                                               'PISEE_IDENTIDAD']))
            (raiz / 'instalacion.json').write_text('{}')
            contenedor = lambda proyecto, activos=False: [  # noqa: E731
                {'Id': s, 'Image': 'i', 'State': {'Running': True}, 'Config': {'Labels': {'com.docker.compose.service': s}}}
                for s in ['mysql', 'app', 'proxy']]
            def escribir(salida, *a):
                Path(salida).write_text('r')
                Path(salida).with_name(Path(salida).name + '.sha256').write_text('h' * 64 + '\n')
                return {'archivos': {}, 'baseDatos': {'flyway': '14', 'conteos': {}}}
            with patch.object(f, 'contenedores', side_effect=contenedor), patch.object(f, 'detener'), \
                    patch.object(f, 'arrancar_ids', side_effect=f.Rechazo('app no quedó saludable')), \
                    patch.object(f, 'volcar', side_effect=lambda m, c: Path(c) / 'database.sql'), \
                    patch.object(f, 'base_datos', return_value={}), patch.object(f, 'escribir_respaldo', side_effect=escribir), \
                    patch.object(f, 'leer_respaldo'), patch.object(f, 'resumen_respaldo', return_value={'sha256': 'x'}), \
                    patch.object(f, 'requiere_root'), patch.object(f, 'clave', side_effect=lambda p: Path(p)), \
                    patch.object(f, 'estimar_respaldo', return_value=10 ** 6), \
                    patch.object(f.shutil, 'disk_usage', return_value=shutil._ntuple_diskusage(10 ** 13, 0, 10 ** 12)):
                with self.assertRaisesRegex(f.ServiciosNoSanos, 'no quedaron sanos'):
                    f.respaldar_nueva(raiz, Path(tmp) / 'r.gpg', Path('k'))
                self.assertEqual(f.main(['respaldar', '--raiz', str(raiz), '--salida', str(Path(tmp) / 'r2.gpg'),
                                         '--clave', 'k', '--mantenimiento']), 1)
                self.assertEqual(f.main(['respaldar', '--raiz', str(raiz), '--automatico', '--clave', 'k',
                                         '--mantenimiento']), 1)
                automaticos = f.automaticos(f.directorio_automatico(raiz))
                self.assertEqual(len(automaticos), 1)  # el respaldo verificado se conserva aunque se informe la falla


class BloqueoTest(unittest.TestCase):
    def test_segunda_operacion_sobre_la_misma_raiz_se_cancela_con_su_motivo(self):
        with tempfile.TemporaryDirectory() as tmp:
            raiz = Path(tmp) / 'formulario'
            fd = f.bloquear(raiz, 'respaldar --automatico')
            try:
                self.assertTrue((Path(tmp) / '.formulario.bloqueo').is_file())
                llamadas = []
                with patch.object(f, 'requiere_root'), \
                        patch.object(f, 'actualizar', side_effect=lambda a: llamadas.append('actualizar') or {}), \
                        patch.object(f, 'restaurar', side_effect=lambda a: llamadas.append('restaurar') or {}), \
                        patch.object(f, 'respaldar_nueva', side_effect=lambda *a: llamadas.append('respaldar') or {}), \
                        patch.object(f, 'clave', side_effect=lambda p: Path(p)), \
                        patch('sys.stderr', new_callable=__import__('io').StringIO) as err:
                    for argv in [['actualizar', '--raiz', str(raiz), '--clave', 'k', '--respaldos', tmp],
                                 ['restaurar', '--archivo', 'a', '--clave', 'k', '--raiz', str(raiz), '--imagen-app', 'x'],
                                 ['respaldar', '--raiz', str(raiz), '--salida', tmp + '/s.gpg', '--clave', 'k']]:
                        self.assertEqual(f.main(argv), 1)
                    self.assertEqual(llamadas, [])
                    self.assertIn('respaldar --automatico', err.getvalue())
                    self.assertIn('cancelada sin cambios', err.getvalue())
                    # Otra raíz no se bloquea.
                    self.assertEqual(f.main(['respaldar', '--raiz', tmp + '/otra', '--salida', tmp + '/o.gpg', '--clave', 'k']), 0)
                    self.assertEqual(llamadas, ['respaldar'])
            finally:
                os.close(fd)
            # Liberado el primero, la operación procede.
            segundo = f.bloquear(raiz, 'actualizar')
            os.close(segundo)


class UnidadesRespaldoTest(unittest.TestCase):
    def test_contenido_y_copia_a_infra(self):
        servicio = (ROOT / 'infra/formulario/formulario-respaldo.service').read_text()
        timer = (ROOT / 'infra/formulario/formulario-respaldo.timer').read_text()
        self.assertIn('Type=oneshot', servicio)
        self.assertIn('ExecStart=/usr/bin/python3 /srv/formulario/bin/formulario.py respaldar --raiz /srv/formulario '
                      '--automatico --mantenimiento --clave /srv/ddn-formulario-custodia/backup-encryption-key', servicio)
        self.assertNotIn('[Install]', servicio)  # solo el timer se habilita, y nunca de forma automática
        self.assertIn('OnCalendar=*-*-* 04:10:00 America/Santiago', timer)
        self.assertIn('Persistent=false', timer)
        self.assertIn('WantedBy=timers.target', timer)
        self.assertEqual(f.INFRA['formulario-respaldo.service'], 'infra/formulario/formulario-respaldo.service')
        self.assertEqual(f.INFRA['formulario-respaldo.timer'], 'infra/formulario/formulario-respaldo.timer')

    @unittest.skipUnless(shutil.which('systemd-analyze'), 'sin systemd-analyze')
    def test_systemd_analyze(self):
        r = subprocess.run(['systemd-analyze', 'verify', str(ROOT / 'infra/formulario/formulario-respaldo.service'),
                            str(ROOT / 'infra/formulario/formulario-respaldo.timer')], capture_output=True, text=True)
        self.assertEqual(r.returncode, 0, r.stderr)
        r = subprocess.run(['systemd-analyze', 'calendar', '*-*-* 04:10:00 America/Santiago'], capture_output=True, text=True)
        self.assertEqual(r.returncode, 0, r.stderr)


class EnvoltoriosLabTest(unittest.TestCase):
    """Los envoltorios docker y gpg del LAB, sin variable de inyección o sin la marca del contenedor de herramientas,
    se comportan igual que el binario real (argumentos, entrada, salida, error y código)."""
    MARCA = Path('/run/ddn-lab-herramientas')

    def setUp(self):
        if self.MARCA.exists():
            self.skipTest('marca del contenedor de herramientas presente')
        self.temp = tempfile.TemporaryDirectory()
        self.real = Path(self.temp.name) / 'real'
        self.real.mkdir()
        for nombre in ['docker', 'gpg']:
            p = self.real / nombre
            p.write_text('#!/bin/sh\nprintf "%s|" "$0" "$@"; echo; cat; echo error-real >&2; exit ${CODIGO:-0}\n')
            p.chmod(0o755)
        self.estado = Path(self.temp.name) / 'estado'
        self.estado.mkdir()

    def tearDown(self):
        self.temp.cleanup()

    def correr(self, binario, args, envoltorio, extra):
        ruta = (str(ROOT / 'infra/formulario/lab/bin') + ':' if envoltorio else '') + str(self.real) + ':/usr/bin:/bin'
        env = {'PATH': ruta, 'CODIGO': '3', **extra}
        r = subprocess.run([binario, *args], input=b'entrada', capture_output=True, env=env,
                           executable=shutil.which(binario, path=ruta))
        return r.returncode, r.stdout, r.stderr

    def test_inertes_sin_las_dos_condiciones(self):
        casos = [('docker', ['compose', '-p', 'x', 'up', '-d', '--force-recreate', 'app', 'proxy']),
                 ('docker', ['image', 'rm', 'x']), ('gpg', ['--batch', '--decrypt', 'f.gpg'])]
        for extra in [{}, {'LAB_INYECCION': 'falla-actualizar,borrar-previas,falla-verificacion',
                           'LAB_ESTADO': str(self.estado), 'LAB_BORRAR_IMAGENES': 'sha256:x'}]:
            for binario, args in casos:
                with self.subTest(binario=binario, args=args, extra=bool(extra)):
                    self.assertEqual(self.correr(binario, args, True, extra), self.correr(binario, args, False, extra))
        self.assertEqual(list(self.estado.iterdir()), [])


# ----------------------------------------------------------------------------- BF1 (SIGER 0.9.2)
class CambioAutorizadoTest(unittest.TestCase):
    """cambio-autorizado abrir|cerrar: lista cerrada, estado autorizado, traza solo agregada y efecto en verificar,
    actualizar y restaurar. El manifiesto de origen no se reescribe."""
    HASH, CLARA, CONFIG = 'keys/acceso-temporal-password.hash', 'secrets/acceso-temporal-password', 'config/application.properties'

    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.raiz = Path(self.temp.name) / 'formulario'
        archivos = {self.HASH: (b'pbkdf2-v5_8:' + b'a' * 96, 0o400), self.CLARA: (b'CLARA-SINTETICA-1', 0o400),
                    self.CONFIG: (b'formulario.antecedentes.habilitado=false\n', 0o600),
                    'keys/firma.pem': (b'firma sintetica', 0o400), 'store/objeto': (b'custodia', 0o600)}
        manifiesto = {'archivos': {'database.sql': {'sha256': '0' * 64, 'uid': 0, 'mode': 0o600}}, 'baseDatos': {'conteos': {}}}
        for rel, (datos, modo) in archivos.items():
            p = self.raiz / rel
            p.parent.mkdir(parents=True, exist_ok=True)
            p.write_bytes(datos)
            p.chmod(modo)
            manifiesto['archivos'][rel] = {'sha256': hashlib.sha256(datos).hexdigest(), 'uid': os.getuid(), 'mode': modo}
        (self.raiz / 'registro').mkdir()
        self.origen = self.raiz / 'registro/origen-manifiesto.json'
        self.origen.write_text(json.dumps(manifiesto, sort_keys=True))
        (self.raiz / 'instalacion.json').write_text(json.dumps({'version': 1, 'paqueteCommit': 'c' * 40}))
        (self.raiz / 'instalacion.json').chmod(0o640)
        (self.raiz / 'formulario.env').write_text('COMPOSE_PROJECT_NAME=formulario\n')
        self.patches = [patch.object(f, 'requiere_root'), patch.object(f.Instalacion, 'sql', return_value='0'),
                        patch.object(f, 'contenedores', return_value=[]), patch.object(f, 'run', return_value='')]
        for p in self.patches:
            p.start()

    def tearDown(self):
        for p in self.patches:
            p.stop()
        self.temp.cleanup()

    def escribir(self, rel, datos):
        p = self.raiz / rel
        modo = stat_mode(p)
        p.chmod(0o600)
        p.write_bytes(datos)
        p.chmod(modo)

    def cli(self, *args):
        with patch('sys.stderr', new_callable=__import__('io').StringIO) as err, \
                patch('sys.stdout', new_callable=__import__('io').StringIO) as out:
            rc = f.main(['cambio-autorizado', *args, '--raiz', str(self.raiz)])
        self.salida = out.getvalue() + err.getvalue()
        return rc

    def problemas(self):
        v = f.verificar(argparse.Namespace(raiz=str(self.raiz)))
        return [p for p in v['problemas'] if p.startswith(('Distinto', 'Falta', 'Cambio autorizado'))]

    def traza(self):
        return json.loads((self.raiz / 'instalacion.json').read_text()).get('cambiosAutorizados', [])

    def test_rotacion_sin_abrir_hace_fallar_verificar(self):
        self.assertEqual(self.problemas(), [])
        self.escribir(self.HASH, b'pbkdf2-v5_8:' + b'b' * 96)
        self.escribir(self.CLARA, b'CLARA-SINTETICA-2')
        self.assertEqual(sorted(self.problemas()), sorted(['Distinto ' + self.CLARA, 'Distinto ' + self.HASH]))

    def test_abrir_cambiar_y_cerrar_deja_verificar_conforme_y_traza_sin_contenido(self):
        origen = self.origen.read_bytes()
        self.assertEqual(self.cli('abrir', '--archivo', self.HASH, '--archivo', self.CLARA, '--motivo', 'Rotación sintética'), 0)
        self.assertEqual(self.problemas(), ['Cambio autorizado 1 abierto (cerrarlo con cambio-autorizado cerrar)'])
        self.escribir(self.HASH, b'pbkdf2-v5_8:' + b'b' * 96)
        self.escribir(self.CLARA, b'CLARA-SINTETICA-2')
        self.assertEqual(self.cli('cerrar'), 0)
        self.assertIn('"estado": "CERRADO"', self.salida)
        self.assertEqual(self.problemas(), [])
        abrir, cerrar = self.traza()
        self.assertEqual((abrir['evento'], abrir['id'], cerrar['evento'], cerrar['id'], cerrar['resultado']), ('abrir', 1, 'cerrar', 1, 'CERRADO'))
        self.assertEqual(cerrar['motivo'], 'Rotación sintética')
        self.assertTrue(cerrar['operador'])
        nuevas = {x['ruta']: x for x in cerrar['archivos']}
        self.assertEqual(nuevas[self.CLARA]['nueva'], hashlib.sha256(b'CLARA-SINTETICA-2').hexdigest())
        self.assertEqual(nuevas[self.CLARA]['anterior'], hashlib.sha256(b'CLARA-SINTETICA-1').hexdigest())
        self.assertEqual((nuevas[self.HASH]['uid'], nuevas[self.HASH]['modo']), (os.getuid(), 0o400))
        texto = (self.raiz / 'instalacion.json').read_text()
        for secreto in ('CLARA-SINTETICA', 'pbkdf2-v5_8', 'habilitado'):
            self.assertNotIn(secreto, texto)
            self.assertNotIn(secreto, self.salida)
        self.assertEqual(self.origen.read_bytes(), origen)  # manifiesto de origen inmutable
        self.assertEqual(stat_mode(self.raiz / 'instalacion.json'), 0o640)
        self.assertEqual(json.loads(texto)['paqueteCommit'], 'c' * 40)

    def test_verificar_solo_acepta_la_ultima_huella_cerrada(self):
        for valor in (b'v2', b'v3'):
            self.assertEqual(self.cli('abrir', '--archivo', self.CONFIG, '--motivo', 'Ajuste'), 0)
            self.escribir(self.CONFIG, valor)
            self.assertEqual(self.cli('cerrar'), 0)
        self.assertEqual(self.problemas(), [])
        self.escribir(self.CONFIG, b'v2')  # una huella cerrada anterior ya no vale
        self.assertEqual(self.problemas(), ['Distinto ' + self.CONFIG])
        self.escribir(self.CONFIG, b'formulario.antecedentes.habilitado=false\n')  # ni la del manifiesto
        self.assertEqual(self.problemas(), ['Distinto ' + self.CONFIG])
        self.assertEqual([e['id'] for e in self.traza()], [1, 1, 2, 2])

    def test_deriva_previa_no_se_abre_ni_se_legitima(self):
        self.escribir(self.CONFIG, b'cambiado a mano')
        self.assertEqual(self.cli('abrir', '--archivo', self.CONFIG, '--motivo', 'Legitimar'), 1)
        self.assertIn('deriva previa', self.salida)
        self.assertEqual(self.traza(), [])
        self.assertEqual(self.problemas(), ['Distinto ' + self.CONFIG])
        self.escribir(self.CONFIG, b'formulario.antecedentes.habilitado=false\n')
        (self.raiz / self.CONFIG).chmod(0o644)  # deriva de modo
        self.assertEqual(self.cli('abrir', '--archivo', self.CONFIG, '--motivo', 'Legitimar'), 1)
        self.assertEqual(self.traza(), [])

    def test_ruta_fuera_de_la_lista_cerrada_se_rechaza(self):
        for rel in ['keys/firma.pem', 'store/objeto', 'database.sql', 'registro/origen-manifiesto.json', '../x',
                    '/etc/passwd', 'config/../keys/firma.pem', './config/application.properties', 'CONFIG/application.properties']:
            self.assertEqual(self.cli('abrir', '--archivo', rel, '--motivo', 'Prueba'), 1, rel)
            self.assertIn('fuera de la lista cerrada', self.salida, rel)
        self.assertEqual(self.traza(), [])

    def test_ruta_de_la_lista_con_enlace_se_rechaza(self):
        p = self.raiz / self.CONFIG
        real = self.raiz / 'config/real.properties'
        p.rename(real)
        p.symlink_to(real)
        self.assertEqual(self.cli('abrir', '--archivo', self.CONFIG, '--motivo', 'Prueba'), 1)
        self.assertEqual(self.traza(), [])

    def test_cerrar_exige_el_propietario_y_el_modo_del_manifiesto(self):
        self.assertEqual(self.cli('abrir', '--archivo', self.CONFIG, '--motivo', 'Encender'), 0)
        self.escribir(self.CONFIG, b'formulario.antecedentes.habilitado=true\n')
        (self.raiz / self.CONFIG).chmod(0o644)
        self.assertEqual(self.cli('cerrar'), 1)
        self.assertIn('el cambio sigue abierto', self.salida)
        self.assertEqual(len(self.traza()), 1)
        (self.raiz / self.CONFIG).chmod(0o600)
        manifiesto = json.loads(self.origen.read_text())  # propietario distinto (simula un chown)
        manifiesto['archivos'][self.CONFIG]['uid'] = os.getuid() + 1
        self.origen.write_text(json.dumps(manifiesto))
        self.assertEqual(self.cli('cerrar'), 1)
        self.assertEqual(len(self.traza()), 1)
        manifiesto['archivos'][self.CONFIG]['uid'] = os.getuid()
        self.origen.write_text(json.dumps(manifiesto))
        self.assertEqual(self.cli('cerrar'), 0)
        self.assertEqual(self.problemas(), [])

    def test_sin_cambios_se_registra_cancelado(self):
        self.assertEqual(self.cli('abrir', '--archivo', self.CONFIG, '--motivo', 'Sin efecto'), 0)
        self.assertEqual(self.cli('cerrar'), 0)
        self.assertEqual(self.traza()[-1]['resultado'], 'CANCELADO')
        self.assertEqual(self.problemas(), [])

    def test_un_solo_cambio_abierto_y_argumentos(self):
        self.assertEqual(self.cli('cerrar'), 1)
        self.assertEqual(self.cli('abrir', '--archivo', self.CONFIG, '--archivo', self.CONFIG, '--motivo', 'x'), 1)
        for motivo in ['x' * 201, 'dos\nlíneas', 'tab\tulado']:
            self.assertEqual(self.cli('abrir', '--archivo', self.CONFIG, '--motivo', motivo), 1)
        self.assertEqual(self.traza(), [])
        self.assertEqual(self.cli('abrir', '--archivo', self.CONFIG, '--motivo', 'x' * 200), 0)
        self.assertEqual(self.cli('abrir', '--archivo', self.HASH, '--motivo', 'Otro'), 1)
        self.assertIn('Ya hay un cambio autorizado abierto', self.salida)
        self.assertEqual(len(self.traza()), 1)
        with patch('sys.stderr', new_callable=__import__('io').StringIO):
            for argv in [['abrir', '--motivo', 'x'], ['abrir', '--archivo', self.CONFIG], ['cerrar', '--motivo', 'x']]:
                with self.assertRaises(SystemExit):
                    f.main(['cambio-autorizado', *argv, '--raiz', str(self.raiz)])

    def test_cambio_autorizado_toma_el_bloqueo(self):
        fd = f.bloquear(self.raiz, 'respaldar --automatico')
        try:
            self.assertEqual(self.cli('abrir', '--archivo', self.CONFIG, '--motivo', 'Prueba'), 1)
            self.assertIn('cancelada sin cambios', self.salida)
            self.assertEqual(self.traza(), [])
        finally:
            os.close(fd)
        self.assertEqual(self.cli('abrir', '--archivo', self.CONFIG, '--motivo', 'Prueba'), 0)
        fd = f.bloquear(self.raiz, 'actualizar')
        try:
            self.assertEqual(self.cli('cerrar'), 1)
            self.assertEqual(len(self.traza()), 1)
        finally:
            os.close(fd)

    def test_actualizar_no_empieza_con_un_cambio_abierto(self):
        self.assertEqual(self.cli('abrir', '--archivo', self.CONFIG, '--motivo', 'Encender'), 0)
        with patch.object(f, 'imagenes_actualizacion', side_effect=AssertionError('no debía empezar')), \
                patch.object(f, 'respaldar_nueva', side_effect=AssertionError('no debía respaldar')):
            with self.assertRaisesRegex(f.Rechazo, 'Cambio autorizado 1 abierto: actualizar cancelada sin cambios'):
                f.actualizar(argparse.Namespace(raiz=str(self.raiz), clave='k', respaldos=self.temp.name,
                                                imagen_app=None, imagen_inspector=None))

    def test_restaurar_rechaza_un_respaldo_tomado_con_un_cambio_abierto(self):
        destino = Path(self.temp.name) / 'restaurada'

        def leer(archivo, passfile, tmp=None):
            (tmp / 'payload').mkdir()
            return {'cambioAutorizadoAbierto': True, 'archivos': {}, 'directorios': {}}
        with patch.object(f, 'leer_respaldo', side_effect=leer), patch.object(f, 'clave', side_effect=lambda p: Path(p)), \
                patch.object(f, 'red_libre'):
            with self.assertRaisesRegex(f.Rechazo, 'cambio autorizado abierto'):
                f.restaurar(argparse.Namespace(archivo=str(self.raiz / 'x.gpg'), clave='k', raiz=str(destino),
                                               subred_salida='10.0.0.0/28', subred_pisee='10.0.1.0/29'))
        self.assertFalse(destino.exists())
        self.assertFalse(destino.with_name('.restaurada.restaurando').exists())


def stat_mode(path):
    import stat as _stat
    return _stat.S_IMODE(Path(path).stat().st_mode)


if __name__ == '__main__':
    unittest.main()
