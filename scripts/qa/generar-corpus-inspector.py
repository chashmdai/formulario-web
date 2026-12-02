#!/usr/bin/env python3
"""Generador reproducible de casos sintéticos del inspector documental (A05b, SIGER 0.9.1).

Solo biblioteca estándar; qpdf solo para los dos PDF cifrados, por eso se ejecuta dentro de la imagen del inspector:
  docker run --rm --network none --user 1000:1000 --read-only --tmpfs /tmp --entrypoint python3 \
    -v "$PWD/scripts/qa/generar-corpus-inspector.py:/qa/g.py:ro" -v "<salida>:/out" <imagen-inspector> /qa/g.py /out

Escribe en <salida> los archivos ok-* (deben admitirse) y no-* (deben rechazarse) y esperado.json, con la regla que
ejercita cada uno y, en los negativos, un fragmento de la línea de infra/media/inspector.py que debe rechazarlo
(`control`), para comprobar que el rechazo es por esa regla y no de rebote. Cada negativo se arma desde la misma base
que un positivo, cambiando solo lo que la regla prohíbe. No se versiona lo que genera. Contenido completamente
sintético. Los casos de imagen, audio y video siguen en generar-multimedia-sintetica.py.
"""
import hashlib, json, subprocess, sys, zipfile
from pathlib import Path
from xml.sax.saxutils import escape, quoteattr

OUT = Path(sys.argv[1] if len(sys.argv) > 1 else '/out')
OUT.mkdir(parents=True, exist_ok=True)
CASES = {}
REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/'
PKG = 'http://schemas.openxmlformats.org/package/2006/relationships'
W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
S = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
URL = 'https://www.defensorianinez.cl/'


def case(name, data, rule, control=None, vista=None, error='Invalid'):
    """Registra un caso. control: fragmento de la línea del inspector que debe rechazar (solo negativos)."""
    assert name.startswith(('ok-', 'no-')) and (control is None) == name.startswith('ok-'), name
    path = OUT / name
    path.write_bytes(data) if isinstance(data, bytes) else data(path)
    entry = {'esperado': 'ADMITIDO' if name.startswith('ok-') else 'RECHAZADO', 'regla': rule}
    if control: entry.update(control=control, error=error)
    if vista: entry['vista'] = vista
    CASES[name] = entry


# ---------------------------------------------------------------- OOXML
MAIN = {'docx': ('word/document.xml', W, 'document', 'wordprocessingml.document.main+xml'),
        'xlsx': ('xl/workbook.xml', S, 'workbook', 'spreadsheetml.sheet.main+xml'),
        'pptx': ('ppt/presentation.xml', 'http://schemas.openxmlformats.org/presentationml/2006/main', 'presentation',
                 'presentationml.presentation.main+xml')}


def rels(*items):
    """items: (Id, tipo corto o URI, destino, externo)."""
    body = ''.join(f'<Relationship Id="{i}" Type={quoteattr(t if "://" in t else REL + t)} Target={quoteattr(d)}'
                   + (' TargetMode="External"' if ext else '') + '/>' for i, t, d, ext in items)
    return f'<Relationships xmlns="{PKG}">{body}</Relationships>'


def ooxml(ext, body=None, parts=None, ctypes_extra='', root_rels=None, drop=(), order=None, info=None):
    """Paquete mínimo válido para el inspector; parts agrega o reemplaza entradas (str o bytes)."""
    name, ns, root, mime = MAIN[ext]
    if body is None:
        body = {'docx': '<w:body><w:p><w:r><w:t>Sintetico</w:t></w:r></w:p></w:body>',
                'xlsx': '<w:sheets><w:sheet name="Hoja1" sheetId="1" r:id="rId1"/></w:sheets>',
                'pptx': '<w:sldIdLst/>'}[ext]
    entries = {
        '[Content_Types].xml': '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
        f'<Override PartName="/{name}" ContentType="application/vnd.openxmlformats-officedocument.{mime}"/>{ctypes_extra}</Types>',
        '_rels/.rels': root_rels or rels(('rId1', 'officeDocument', name, False)),
        name: f'<w:{root} xmlns:w="{ns}" xmlns:r="{REL[:-1]}" xmlns:o="urn:schemas-microsoft-com:office:office" '
              f'xmlns:v="urn:schemas-microsoft-com:vml">{body}</w:{root}>'}
    if ext == 'xlsx':
        entries['xl/_rels/workbook.xml.rels'] = rels(('rId1', 'worksheet', 'worksheets/sheet1.xml', False))
        entries['xl/worksheets/sheet1.xml'] = sheet()
    entries.update(parts or {})
    for key in drop: entries.pop(key, None)

    def write(path):
        with zipfile.ZipFile(path, 'w', zipfile.ZIP_DEFLATED) as z:
            for key in (order or entries):
                value = entries[key]
                zinfo = info(key) if info and info(key) else zipfile.ZipInfo(key, (2026, 11, 30, 0, 0, 0))
                zinfo.compress_type = zinfo.compress_type or zipfile.ZIP_DEFLATED
                z.writestr(zinfo, value if isinstance(value, bytes) else value.encode())
    return write


def doc(*paragraphs):
    return '<w:body>' + ''.join(f'<w:p>{p}</w:p>' for p in paragraphs) + '</w:body>'


def run(text): return f'<w:r><w:t xml:space="preserve">{escape(text)}</w:t></w:r>'
def fld(kind): return f'<w:r><w:fldChar w:fldCharType="{kind}"/></w:r>'
def instr(code): return f'<w:r><w:instrText xml:space="preserve">{escape(code)}</w:instrText></w:r>'
def field(*codes, result='resultado'): return fld('begin') + ''.join(map(instr, codes)) + fld('separate') + run(result) + fld('end')


def sheet(formula=None, extra='', body=''):
    cell = f'<c r="A1"><f>{escape(formula)}</f></c>' if formula else '<c r="A1" t="inlineStr"><is><t>Sintetico</t></is></c>'
    return (f'<worksheet xmlns="{S}" xmlns:r="{REL[:-1]}"><sheetData><row r="1">{cell}</row>{body}</sheetData>'
            f'{extra}</worksheet>')


def docx_rels(*items): return {'word/_rels/document.xml.rels': rels(*items)}


# Bases (los negativos de cada formato parten de estas mismas bases)
case('ok-docx-base.docx', ooxml('docx'), 'base DOCX')
case('ok-xlsx-base.xlsx', ooxml('xlsx'), 'base XLSX')
case('ok-pptx-base.pptx', ooxml('pptx'), 'base PPTX')

# Cambio 1: texto visible con las palabras de la lista de L73
WORDS = 'Transcript: javascript script: webservice( dde( ddeauto includetext oleobject vbaproject macroenabled macrosheet'
case('ok-docx-palabras.docx', ooxml('docx', doc(run(WORDS))), 'cambio 1: palabras en el texto visible')
case('ok-xlsx-palabras.xlsx', ooxml('xlsx', parts={'xl/sharedStrings.xml': f'<sst xmlns="{S}"><si><t>{WORDS} hidden DDE(</t></si></sst>'}),
     'cambio 1: palabras en las cadenas compartidas')
case('ok-pptx-palabras.pptx', ooxml('pptx', parts={'ppt/slides/slide1.xml': '<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" '
     f'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:t>{WORDS}</a:t></p:sld>'}), 'cambio 1: palabras en una diapositiva')

# Cambio 3: hipervínculos
LINKED = doc('<w:hyperlink r:id="rId9">' + run('sitio') + '</w:hyperlink>')
case('ok-docx-vinculo-https.docx', ooxml('docx', LINKED, docx_rels(('rId9', 'hyperlink', URL, True))), 'cambio 3: relación hyperlink https')
case('ok-docx-vinculo-mailto.docx', ooxml('docx', LINKED, docx_rels(('rId9', 'hyperlink', 'mailto:contacto@example.invalid?subject=Antecedentes', True))),
     'cambio 3: relación hyperlink mailto')
case('ok-docx-vinculo-strict.docx', ooxml('docx', LINKED, docx_rels(('rId9', 'http://purl.oclc.org/ooxml/officeDocument/relationships/hyperlink', URL, True))),
     'cambio 3: relación hyperlink de OOXML estricto')
case('ok-xlsx-vinculo.xlsx', ooxml('xlsx', parts={'xl/worksheets/sheet1.xml': sheet(extra='<hyperlinks><hyperlink ref="A1" r:id="rId9"/></hyperlinks>'),
     'xl/worksheets/_rels/sheet1.xml.rels': rels(('rId9', 'hyperlink', URL, True))}), 'cambio 3: vínculo en una hoja')
case('ok-pptx-vinculo.pptx', ooxml('pptx', parts={'ppt/_rels/presentation.xml.rels': rels(('rId9', 'hyperlink', URL, True))}), 'cambio 3: vínculo en PPTX')
for name, target in (('otro-tipo', None), ('javascript', 'javascript:alert(1)'), ('file', 'file:///C:/Windows/win.ini'),
                     ('http-sin-servidor', 'http:sin-servidor'), ('unc', '\\\\servidor\\recurso'), ('control', 'https://ex%01ample.invalid/')):
    item = ('rId9', 'image', URL, True) if target is None else ('rId9', 'hyperlink', target, True)
    case(f'no-docx-rel-externa-{name}.docx', ooxml('docx', LINKED, docx_rels(item)),
         'cambio 3: relación externa que no es hyperlink http/https/mailto', "not in HYPERLINK or not link(target)")
case('no-docx-rel-interna-esquema.docx', ooxml('docx', LINKED, docx_rels(('rId9', 'hyperlink', URL, False))),
     'relación interna con esquema (sin TargetMode External)', 'uri.query')
case('no-docx-rel-inexistente.docx', ooxml('docx', LINKED, docx_rels(('rId9', 'image', 'media/no-existe.png', False))),
     'relación interna a una parte inexistente', 'resolved not in names')
case('no-docx-rel-fuera.docx', ooxml('docx', LINKED, docx_rels(('rId9', 'image', '../../fuera.png', False))),
     'relación interna fuera del paquete', 'resolved not in names')
case('no-docx-rels-raiz.docx', ooxml('docx', parts={'word/_rels/document.xml.rels': '<Relaciones/>'}), 'raíz de .rels inválida',
     "package/2006/relationships}Relationships'")
case('no-docx-targetmode-fuera-de-rels.docx', ooxml('docx', doc('<w:r w:TargetMode="External">' + run('x')[5:])),
     'TargetMode External fuera de un .rels', "k.endswith('TargetMode')")
case('no-docx-href-externo.docx', ooxml('docx', doc('<w:r xmlns:x="urn:x" x:href="https://example.invalid/">' + run('x')[5:])),
     'atributo href con esquema en una parte XML', "'..' in uri.path.split('/')")

# Cambio 3 y P3: campos de Word evaluados por campo completo
TOC = (fld('begin') + instr(' TOC \\o "1-3" \\h \\z \\u ') + fld('separate') + fld('begin') + instr(' HYPERLINK \\l "_Toc1" ')
       + fld('separate') + run('Uno') + fld('begin') + instr(' PAGEREF _Toc1 \\h ') + fld('separate') + run('1') + fld('end') + fld('end') + fld('end'))
case('ok-docx-campo-toc-anidado.docx', ooxml('docx', doc(TOC)), 'P3: TOC con HYPERLINK \\l y PAGEREF \\h anidados')
case('ok-docx-campo-hyperlink.docx', ooxml('docx', doc(field(f' HYPERLINK "{URL}" \\o "Sitio | institucional" '))), 'cambio 3: campo HYPERLINK https')
case('ok-docx-campo-hyperlink-mailto.docx', ooxml('docx', doc(field(' HYPERLINK "mailto:contacto@example.invalid" '))), 'cambio 3: campo HYPERLINK mailto')
case('ok-docx-campo-hyperlink-fragmentado.docx', ooxml('docx', doc(field(' HYPER', 'LINK ', f'"{URL[:12]}', f'{URL[12:]}" '))),
     'P3: HYPERLINK partido en varios instrText')
case('ok-docx-campo-simple.docx', ooxml('docx', doc(f'<w:fldSimple w:instr=" HYPERLINK &quot;{URL}&quot; ">' + run('x') + '</w:fldSimple>')),
     'cambio 3: fldSimple HYPERLINK https')
case('no-docx-campo-ddeauto-fragmentado.docx', ooxml('docx', doc(field(' DD', 'EAUTO "c:\\\\x.xls" "y" '))),
     'P3: DDEAUTO partido en dos instrText (evasión previa)', 'if active_field(fields[-1])')
case('no-docx-campo-includetext-anidado.docx', ooxml('docx', doc(fld('begin') + instr(' TOC \\o ') + fld('separate')
     + field(' INCLUDETEXT "C:\\\\a.docx" ') + fld('end'))), 'P3: INCLUDETEXT anidado en el resultado de otro campo',
     'if active_field(fields[-1])')
case('no-docx-campo-hyperlink-file.docx', ooxml('docx', doc(field(' HYPERLINK "file:///C:/x.exe" '))), 'cambio 3: HYPERLINK con file:',
     'if active_field(fields[-1])')
case('no-docx-campo-hyperlink-javascript.docx', ooxml('docx', doc(field(' HYPERLINK "javascript:alert(1)" '))),
     'cambio 3: HYPERLINK con javascript:', 'if active_field(fields[-1])')
case('no-docx-campo-tras-separador.docx', ooxml('docx', doc(fld('begin') + instr(' REF x ') + fld('separate')
     + instr(' INCLUDEPICTURE "http://example.invalid/a.png" ') + fld('end'))), 'P3: código agregado después del separador',
     'if active_field(fields[-1])')
case('no-docx-campo-sin-cerrar.docx', ooxml('docx', doc(fld('begin') + instr(' DDEAUTO x y '))), 'P3: campo sin separador ni fin',
     'for code in fields')
case('no-docx-campo-instr-suelto.docx', ooxml('docx', doc(instr(' INCLUDEPICTURE "http://example.invalid/a.png" '))),
     'P3: instrText sin fldChar', "local=='instrText' and active_field")
case('no-docx-fldsimple-includepicture.docx', ooxml('docx', doc('<w:fldSimple w:instr=" INCLUDEPICTURE &quot;http://example.invalid/a.png&quot; ">'
     + run('x') + '</w:fldSimple>')), 'campo simple con contenido externo', "attribute(node,'instr')")

# Cambio 4 y P1: fórmulas
def xlsx_formula(formula): return ooxml('xlsx', parts={'xl/worksheets/sheet1.xml': sheet(formula)})


for i, f in enumerate(['SUM(B1:B3)', 'IF(B1>5,"alto","bajo")', 'VLOOKUP(B1,Hoja1!A1:C3,2,FALSE)', f'HYPERLINK("{URL}","sitio")',
                       'TEXTJOIN("|",TRUE,B1:B3)', 'IF(B1="CALL(",DDE_x,"WEBSERVICE(x)")', 'CONCAT("a""|""b","x")',
                       '"a""|"&"CALL(""x"")"', '_xlfn.XLOOKUP(B1,A1:A3,C1:C3)']):
    case(f'ok-xlsx-formula-{i}.xlsx', xlsx_formula(f), f'cambio 4 y P1: fórmula legítima: {f}')
for i, f in enumerate(['WEBSERVICE("https://example.invalid/")', '_xlfn.WEBSERVICE("https://example.invalid/")', 'FILTERXML(B1,"//a")',
                       'RTD("prog",,"x")', 'CALL("kernel32","WinExec","JCJ","calc",0)', 'REGISTER.ID("kernel32","WinExec")', '_xlfn.IMAGE("https://example.invalid/a.png")',
                       'EXEC("calc")', 'DDE("cmd","/c calc","x")', 'IF(TRUE, webservice ("x"))']):
    case(f'no-xlsx-funcion-{i}.xlsx', xlsx_formula(f), f'cambio 4: función prohibida: {f}', "active_formula(''")
for i, f in enumerate(['cmd|\'/c calc\'!A0', '"x"""&cmd|\'/c calc\'!A0', '"abc|', '""&CALL("k")', '"a""b"&WEBSERVICE("x")']):
    case(f'no-xlsx-literal-{i}.xlsx', xlsx_formula(f), f'P1: expresión activa fuera de literales: {f}', "active_formula(''")
case('no-xlsx-referencia-externa.xlsx', xlsx_formula('[1]Hoja1!A1'), 'cambio 4: referencia externa [n]', "active_formula(''")
case('no-xlsx-referencia-externa-literal.xlsx', xlsx_formula("'[2]Hoja con espacio'!A1"), 'cambio 4: referencia externa [n] entre comillas simples',
     "active_formula(''")
WB = '<w:sheets><w:sheet name="Hoja1" sheetId="1" r:id="rId1"/></w:sheets><w:definedNames><w:definedName name="{n}" localSheetId="0">{v}</w:definedName></w:definedNames>'
case('ok-xlsx-definedname-print-area.xlsx', ooxml('xlsx', WB.format(n='_xlnm.Print_Area', v='Hoja1!$A$1:$C$3')), 'cambio 4: Print_Area como definedName')
case('no-xlsx-definedname-webservice.xlsx', ooxml('xlsx', WB.format(n='Datos', v='WEBSERVICE("https://example.invalid/")')),
     'cambio 4: definedName con función prohibida', "active_formula(''")
case('no-xlsx-formula-condicional.xlsx', ooxml('xlsx', parts={'xl/worksheets/sheet1.xml': sheet(extra='<conditionalFormatting sqref="A1"><cfRule type="expression" priority="1">'
     '<formula>FILTERXML(A1,"//a")</formula></cfRule></conditionalFormatting>')}), 'cambio 4: formula de formato condicional', "active_formula(''")
for k in ('1', '2'):
    case(f'no-xlsx-validacion-formula{k}.xlsx', ooxml('xlsx', parts={'xl/worksheets/sheet1.xml': sheet(extra='<dataValidations count="1"><dataValidation type="custom" sqref="A1">'
         + ('<formula1>1</formula1>' if k == '2' else '') + f'<formula{k}>WEBSERVICE("https://example.invalid/")</formula{k}></dataValidation></dataValidations>')}),
         f'P2: formula{k} de validación de datos', "active_formula(''")
MATH = '<m:oMath xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"><m:f><m:num><m:r><m:t>|x|</m:t></m:r></m:num><m:den><m:r><m:t>2</m:t></m:r></m:den></m:f></m:oMath>'
case('ok-docx-ecuacion.docx', ooxml('docx', doc(MATH)), 'cambio 4: m:f de una ecuación no es una fórmula de hoja')

# Cambio 5: printerSettings
PS = {'xl/worksheets/sheet1.xml': sheet(extra='<pageSetup r:id="rId1"/>'),
      'xl/worksheets/_rels/sheet1.xml.rels': rels(('rId1', 'printerSettings', '../printerSettings/printerSettings1.bin', False)),
      'xl/printerSettings/printerSettings1.bin': b'\x00' * 2048}
case('ok-xlsx-printersettings.xlsx', ooxml('xlsx', parts=PS), 'cambio 5: printerSettings referenciado')
case('ok-docx-printersettings.docx', ooxml('docx', parts={**docx_rels(('rId9', 'printerSettings', 'printerSettings/printerSettings1.bin', False)),
     'word/printerSettings/printerSettings1.bin': b'\x01' * 512}), 'cambio 5: printerSettings de Word')
case('no-bin-otra-ruta.xlsx', ooxml('xlsx', parts={'xl/worksheets/sheet1.xml': PS['xl/worksheets/sheet1.xml'],
     'xl/worksheets/_rels/sheet1.xml.rels': rels(('rId1', 'printerSettings', '../media/printerSettings1.bin', False)),
     'xl/media/printerSettings1.bin': b'\x00' * 2048}), 'cambio 5: .bin fuera de la ruta exacta', "endswith('.bin') and not printer")
case('no-bin-nombre-distinto.xlsx', ooxml('xlsx', parts={'xl/worksheets/sheet1.xml': PS['xl/worksheets/sheet1.xml'],
     'xl/worksheets/_rels/sheet1.xml.rels': rels(('rId1', 'printerSettings', '../printerSettings/configuracion.bin', False)),
     'xl/printerSettings/configuracion.bin': b'\x00' * 2048}), 'cambio 5: .bin con otro nombre en la carpeta de impresión',
     "endswith('.bin') and not printer")
case('no-bin-sin-relacion.xlsx', ooxml('xlsx', parts={**PS, 'xl/printerSettings/printerSettings2.bin': b'\x00' * 2048}),
     'cambio 5: printerSettings sin relación que lo referencie', 'printer_bins<=printer_targets')
case('no-bin-otro-tipo.xlsx', ooxml('xlsx', parts={**PS, 'xl/worksheets/_rels/sheet1.xml.rels': rels(('rId1', 'image', '../printerSettings/printerSettings1.bin', False))}),
     'cambio 5: referenciado por una relación de otro tipo', 'printer_bins<=printer_targets')
case('no-bin-grande.xlsx', ooxml('xlsx', parts={**PS, 'xl/printerSettings/printerSettings1.bin': b'\x00' * (1024 * 1024 + 1)}),
     'cambio 5: printerSettings de más de 1 MB', "endswith('.bin') and not printer")
case('no-bin-vbaproject.docx', ooxml('docx', parts={'word/vbaProject.bin': b'MACRO_NO_EJECUTABLE_DE_PRUEBA'}), 'macros VBA (nombre)', 'entry.flag_bits&1')

# P2 y equivalencia de L73: construcciones activas fuera de .rels y [Content_Types].xml
case('no-xlsx-oleobject.xlsx', ooxml('xlsx', parts={'xl/worksheets/sheet1.xml': sheet(extra='<oleObjects><oleObject progId="Excel.Sheet.12" r:id="rId9"/></oleObjects>'),
     'xl/worksheets/_rels/sheet1.xml.rels': rels(('rId9', 'package', '../media/libro.xlsx', False)), 'xl/media/libro.xlsx': b'PK\x05\x06' + b'\x00' * 18}),
     'P2: oleObject con paquete fuera de embeddings/', "'oleobject','binary-data'")
case('no-docx-oleobject-vml.docx', ooxml('docx', doc('<w:r><w:pict><o:OLEObject Type="Embed" ProgID="Package" ShapeID="_x0000_i1025"/></w:pict></w:r>')),
     'P2: o:OLEObject sin w:object', "'oleobject','binary-data'")
for tag, label in (('w:object', 'objeto'), ('w:control', 'control ActiveX')):
    case(f'no-docx-{tag[2:]}.docx', ooxml('docx', doc(f'<w:r><{tag}/></w:r>')), f'elemento {label}', "'oleobject','binary-data'")
case('no-pptx-oleobj.pptx', ooxml('pptx', parts={'ppt/slides/slide1.xml': '<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:oleObj progId="Package"/></p:sld>'}),
     'elemento p:oleObj', "'oleobject','binary-data'")
case('no-docx-customui.docx', ooxml('docx', parts={'customUI/customUI.xml': '<customUI xmlns="http://schemas.microsoft.com/office/2006/01/customui"/>'}),
     'elemento customUI', "'oleobject','binary-data'")
case('no-docx-externaldata.docx', ooxml('docx', parts={'word/charts/chart1.xml': '<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:externalData/></c:chartSpace>'}),
     'datos externos de un gráfico', "'oleobject','binary-data'")
case('no-docx-script.docx', ooxml('docx', doc('<w:r><w:script/></w:r>')), 'elemento script', "'event-listener'")
case('no-ctypes-macroenabled.docx', ooxml('docx', ctypes_extra='<Default Extension="bin" ContentType="application/vnd.ms-word.document.macroEnabled.main+xml"/>'),
     'L73 en [Content_Types].xml: macroEnabled', "b'macroenabled'")
case('no-rels-oleobject.docx', ooxml('docx', parts={**docx_rels(('rId9', 'oleObject', 'media/objeto.dat', False)), 'word/media/objeto.dat': b'datos'}),
     'L73 en .rels: relación oleObject', "b'macroenabled'")
for label, path in (('activex', 'word/activeX/activeX1.xml'), ('embeddings', 'word/embeddings/hoja.xlsx'), ('externallinks', 'xl/externalLinks/externalLink1.xml'),
                    ('connections', 'xl/connections.xml'), ('macrosheets', 'xl/macrosheets/sheet1.xml'), ('scripts', 'word/scripts/a.xml'),
                    ('exe', 'word/media/a.exe'), ('svg', 'word/media/a.svg'), ('js', 'word/media/a.js'), ('html', 'word/media/a.html'),
                    ('punto-punto', '../fuera.txt'), ('barra-invertida', 'word\\media\\a.png'), ('absoluta', '/word/media/a.png')):
    ext = 'xlsx' if path.startswith('xl/') else 'docx'
    case(f'no-nombre-{label}.{ext}', ooxml(ext, parts={path: '<a/>' if path.endswith('.xml') else b'x'}), f'nombre prohibido: {path}', 'entry.flag_bits&1')


def flagged(build, member):
    """zipfile reescribe flag_bits al escribir: la marca de cifrado se fija después en los encabezados local y central."""
    def write(path):
        build(path); data = bytearray(path.read_bytes()); name = member.encode()
        for signature, flag, length in ((b'PK\x03\x04', 6, 26), (b'PK\x01\x02', 8, 28)):
            at = data.find(signature)
            while at >= 0:
                size = int.from_bytes(data[at + length:at + length + 2], 'little')
                start = at + length + (4 if signature == b'PK\x03\x04' else 18)
                if data[start:start + size] == name: data[at + flag] |= 1
                at = data.find(signature, at + 4)
        path.write_bytes(bytes(data))
    return write


def symlinked(k):
    if k != 'word/media/a.png': return None
    z = zipfile.ZipInfo(k, (2026, 11, 30, 0, 0, 0)); z.external_attr = (0o120777 << 16); z.create_system = 3; return z


case('no-zip-cifrado.docx', flagged(ooxml('docx', parts={'word/media/a.png': b'x'}), 'word/media/a.png'), 'entrada marcada como cifrada', 'entry.flag_bits&1')
case('no-zip-enlace-simbolico.docx', ooxml('docx', parts={'word/media/a.png': b'/etc/passwd'}, info=symlinked), 'entrada enlace simbólico', 'entry.flag_bits&1')


def stream(n):
    """Bytes deterministas y poco compresibles."""
    out, i = bytearray(), 0
    while len(out) < n: out += hashlib.sha256(i.to_bytes(8, 'big')).digest(); i += 1
    return bytes(out[:n])


case('no-zip-proporcion.docx', ooxml('docx', parts={'word/media/a.png': b'\x00' * (1024 * 1024)}), 'proporción de compresión mayor que 200', 'compress_size')
case('no-zip-entrada-grande.docx', ooxml('docx', parts={'word/media/a.png': stream(50 * 1024 * 1024 + 1)}), 'entrada de más de 50 MB', 'compress_size')
case('no-zip-xml-grande.docx', ooxml('docx', parts={'word/extra.xml': '<a>' + stream(6 * 1024 * 1024).hex()[:8 * 1024 * 1024] + '</a>'}),
     'parte XML de más de 8 MB', 'if entry.file_size>8*1024*1024')
case('no-zip-principal-grande.docx', ooxml('docx', doc(run(stream(5 * 1024 * 1024).hex()[:8 * 1024 * 1024]))), 'parte principal de más de 8 MB', 'getinfo(required)')
case('no-zip-total.docx', ooxml('docx', parts={f'word/media/z{i}.png': b'\x00' * (34 * 1024 * 1024) for i in range(3)}), 'tamaño total descomprimido mayor que 100 MB',
     'len(set(names))')
case('no-zip-entradas.docx', ooxml('docx', parts={f'word/media/e{i}.png': b'x' for i in range(2000)}), 'más de 2000 entradas', 'len(set(names))')
_dup = ooxml('docx')


def duplicated(path):
    _dup(path)
    with zipfile.ZipFile(path, 'a') as z:
        import warnings
        with warnings.catch_warnings():
            warnings.simplefilter('ignore'); z.writestr(zipfile.ZipInfo('word/document.xml', (2026, 11, 30, 0, 0, 0)), '<w:document xmlns:w="%s"/>' % W)


case('no-zip-duplicado.docx', duplicated, 'nombre de entrada repetido', 'len(set(names))')
case('no-zip-cabecera.docx', b'%PDF-1.4\n' + b'x' * 64, 'no es un ZIP', "b'PK\\x03\\x04'")
case('no-docx-sin-principal.docx', ooxml('docx', drop=('word/document.xml',)), 'falta la parte principal', 'required not in names')
case('no-docx-raiz.docx', lambda p: ooxml('docx', parts={'word/document.xml': f'<w:otro xmlns:w="{W}"/>'})(p), 'raíz de la parte principal', 'main.tag!=roots')
case('no-docx-content-types.docx', ooxml('docx', parts={'[Content_Types].xml': '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>'}),
     'tipo de contenido de la parte principal ausente', "[0].lower()!=expected")

# BF1 (HF-01): tipo efectivo OPC de la parte principal = su Override o, si no hay, el Default de la extensión.
XLSX_MAIN = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml'
XLSM_MAIN = 'application/vnd.ms-excel.sheet.macroEnabled.main+xml'


def ctypes(*items):
    body = ''.join(f'<Default Extension="{v}" ContentType="{t}"/>' if k == 'D' else f'<Override PartName="{v}" ContentType="{t}"/>'
                   for k, v, t in items)
    return {'[Content_Types].xml': '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
            '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' + body
            + '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>'}


case('ok-xlsx-default.xlsx', ooxml('xlsx', parts=ctypes(('D', 'xml', XLSX_MAIN))), 'BF1: tipo de la parte principal solo por Default')
case('ok-xlsx-default-mayusculas.xlsx', ooxml('xlsx', parts=ctypes(('D', 'XML', XLSX_MAIN.upper()))), 'BF1: Default sin distinguir mayúsculas')
case('no-xlsx-default-macroenabled.xlsx', ooxml('xlsx', parts=ctypes(('D', 'xml', XLSM_MAIN))), 'BF1: Default macroEnabled', "[0].lower()!=expected")
case('no-xlsx-override-macroenabled.xlsx', ooxml('xlsx', parts=ctypes(('D', 'xml', XLSX_MAIN), ('O', '/xl/workbook.xml', XLSM_MAIN))),
     'BF1: Override macroEnabled con Default correcto (el Override prevalece)', "[0].lower()!=expected")
case('no-xlsx-sin-tipo.xlsx', ooxml('xlsx', parts=ctypes()), 'BF1: ni Override ni Default de la parte principal', "[0].lower()!=expected")
case('no-xlsx-default-generico.xlsx', ooxml('xlsx', parts=ctypes(('D', 'xml', 'application/xml'))), 'BF1: Default genérico sin Override', "[0].lower()!=expected")
case('no-xlsx-override-generico.xlsx', ooxml('xlsx', parts=ctypes(('D', 'xml', XLSX_MAIN), ('O', '/xl/workbook.xml', 'application/xml'))),
     'BF1: Override genérico con Default correcto (el Override prevalece)', "[0].lower()!=expected")
case('no-xlsx-default-duplicado.xlsx', ooxml('xlsx', parts=ctypes(('D', 'xml', XLSX_MAIN), ('D', 'XML', XLSX_MAIN))),
     'BF1: Default duplicado de la extensión', "len(defaults)>1")
case('no-xlsx-override-duplicado.xlsx', ooxml('xlsx', parts=ctypes(('O', '/xl/workbook.xml', XLSX_MAIN), ('O', '/XL/workbook.xml', XLSX_MAIN))),
     'BF1: Override duplicado de la parte principal', "len(overrides)>1")
case('no-docx-sin-rels.docx', ooxml('docx', drop=('_rels/.rels',)), 'falta _rels/.rels', "'_rels/.rels' not in names")
case('no-docx-sin-officedocument.docx', ooxml('docx', root_rels=rels(('rId1', 'image', 'word/document.xml', False))), 'sin relación officeDocument',
     "endswith('/officeDocument')")

# ---------------------------------------------------------------- ODT
ODT_NS = ('xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" '
          'xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" '
          'xmlns:script="urn:oasis:names:tc:opendocument:xmlns:script:1.0" xmlns:form="urn:oasis:names:tc:opendocument:xmlns:form:1.0"')


def odt(body='<text:p>Sintetico</text:p>', extra=None, stored=True, manifest=True, scripts=''):
    def write(path):
        with zipfile.ZipFile(path, 'w', zipfile.ZIP_DEFLATED) as z:
            z.writestr(zipfile.ZipInfo('mimetype', (2026, 11, 30, 0, 0, 0)), 'application/vnd.oasis.opendocument.text',
                       compress_type=zipfile.ZIP_STORED if stored else zipfile.ZIP_DEFLATED)
            z.writestr('content.xml', f'<office:document-content {ODT_NS}>{scripts}<office:body><office:text>{body}</office:text></office:body></office:document-content>')
            if manifest:
                z.writestr('META-INF/manifest.xml', '<manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0">'
                           '<manifest:file-entry manifest:full-path="/" manifest:media-type="application/vnd.oasis.opendocument.text"/></manifest:manifest>')
            for key, value in (extra or {}).items(): z.writestr(key, value)
    return write


def a(href): return f'<text:p><text:a xlink:type="simple" xlink:href={quoteattr(href)}>vínculo</text:a></text:p>'


case('ok-odt-base.odt', odt(), 'base ODT')
case('ok-odt-vinculos.odt', odt(a(URL) + a('mailto:contacto@example.invalid') + a('#Marcador') + f'<text:p>{WORDS}</text:p>'),
     'cambios 1 y 3: text:a https, mailto e interno; palabras en el texto')
for name, href in (('javascript', 'javascript:alert(1)'), ('macro', 'vnd.sun.star.script:Standard.Module1.Main?language=Basic&location=document'),
                   ('file', 'file:///C:/x.exe')):
    case(f'no-odt-vinculo-{name}.odt', odt(a(href)), f'cambio 3: text:a con {href.split(":")[0]}:', "'..' in uri.path.split('/')")
case('no-odt-draw-a.odt', odt(f'<draw:a xlink:type="simple" xlink:href="{URL}"><draw:frame/></draw:a>'), 'cambio 3: xlink:href externo fuera de text:a',
     "'..' in uri.path.split('/')")
case('no-odt-formulario.odt', odt(f'<form:form xlink:href="{URL}" form:method="post"/>'), 'cambio 3: formulario con destino externo', "'..' in uri.path.split('/')")
case('no-odt-basic.odt', odt(extra={'Basic/script-lc.xml': '<library:libraries xmlns:library="http://openoffice.org/2000/library"/>',
     'Basic/Standard/Module1.xml': '<script:module xmlns:script="http://openoffice.org/2000/script" script:name="Module1">Sub Main\nEnd Sub</script:module>'}),
     'cambio 6: macros Basic/', "startswith('basic/')")
case('no-odt-scripts-dir.odt', odt(extra={'Scripts/python/a.py': 'print(1)'}), 'macros Scripts/', 'entry.flag_bits&1')
case('no-odt-event-listener.odt', odt(scripts='<office:event-listeners><script:event-listener script:language="ooo:script" script:event-name="dom:load" '
     'script:macro-name="Standard.Module1.Main"/></office:event-listeners>'), 'evento con macro', "'event-listener'")
case('no-odt-office-scripts.odt', odt(scripts='<office:scripts><office:script script:language="ooo:Basic">x</office:script></office:scripts>'),
     'office:scripts con contenido', "'event-listener'")
case('no-odt-objeto.odt', odt('<draw:frame><draw:object-ole/></draw:frame>'), 'objeto OLE', "'oleobject','binary-data'")
case('no-odt-binary-data.odt', odt('<draw:frame><office:binary-data>U0lOVEVUSUNP</office:binary-data></draw:frame>'), 'datos binarios incrustados',
     "'oleobject','binary-data'")
# Enlaces DDE (A06b, H-A06-1): todo elemento cuyo nombre local empiece por dde-. En los cuatro primeros, el único
# elemento dde- es el que se prueba; el último reproduce lo que escribe LibreOffice (contenedor, declaración con
# actualización automática y campo). El positivo lleva esos nombres solo como texto.
DDE = 'office:dde-application="soffice" office:dde-topic="file:///C:/x.ods" office:dde-item="Hoja1.A1" office:automatic-update="true"'
case('ok-odt-texto-dde.odt', odt('<text:p>dde-connection-decl DDEAUTO dde-source dde-link dde-connection</text:p>'),
     'A06b: nombres dde- solo en el texto')
case('no-odt-dde-connection-decl.odt', odt(f'<text:dde-connection-decl office:name="Vinculo1" {DDE}/><text:p>x</text:p>'),
     'A06b: text:dde-connection-decl con actualización automática', "startswith('dde-')")
case('no-odt-dde-connection.odt', odt('<text:p>Valor: <text:dde-connection text:connection-name="Vinculo1">42</text:dde-connection></text:p>'),
     'A06b: campo text:dde-connection', "startswith('dde-')")
case('no-odt-dde-source.odt', odt(f'<text:section text:name="Seccion1"><office:dde-source office:name="Vinculo1" {DDE}/><text:p>x</text:p></text:section>'),
     'A06b: sección con office:dde-source', "startswith('dde-')")
case('no-odt-dde-link.odt', odt('<table:dde-link xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0"><table:table table:name="Vinculo1"/></table:dde-link>'),
     'A06b: table:dde-link', "startswith('dde-')")
case('no-odt-dde-completo.odt', odt(f'<text:dde-connection-decls><text:dde-connection-decl office:name="Vinculo1" {DDE}/></text:dde-connection-decls>'
     '<text:p>Valor: <text:dde-connection text:connection-name="Vinculo1">42</text:dde-connection></text:p>'),
     'A06b: estructura de LibreOffice (H-A06-1)', "startswith('dde-')")
case('no-odt-sin-manifest.odt', odt(manifest=False), 'falta el manifiesto', "'META-INF/manifest.xml' not in names")
case('no-odt-mimetype-comprimido.odt', odt(stored=False), 'mimetype comprimido', 'compress_type!=0')

# ---------------------------------------------------------------- TXT (cambio 7)
case('ok-txt-utf8.txt', 'Antecedente sintético: niñez, acción y señal.\n'.encode('utf-8'), 'cambio 7: UTF-8')
case('ok-txt-utf8-bom.txt', '\ufeffAntecedente sintético con BOM.\r\n'.encode('utf-8'), 'cambio 7: UTF-8 con BOM')
case('ok-txt-cp1252.txt', 'Antecedente sintético: niñez, acción “citada” — fin.\r\n'.encode('cp1252'), 'cambio 7: cp1252 (Windows)')
case('no-txt-control-utf8.txt', 'Antecedente\x07 sintético\n'.encode('utf-8'), 'cambio 7: carácter de control en UTF-8', "c not in '\\t\\r\\n'")
case('no-txt-del.txt', b'Antecedente\x7f\n', 'cambio 7: carácter DEL', "c not in '\\t\\r\\n'")
case('no-txt-control-cp1252.txt', 'Acción\x01\n'.encode('cp1252'), 'cambio 7: carácter de control en cp1252', "c not in '\\t\\r\\n'")
case('no-txt-indefinido.txt', b'Acci\xf3n \x81\n', 'cambio 7: byte sin definir en cp1252', 'decoder.decode', error='UnicodeDecodeError')

# ---------------------------------------------------------------- PDF (cambios 2 y 8)
def pdf(catalog_extra=b'', page_extra=b'', extra=(), info=b''):
    """PDF mínimo correcto: 1 catálogo, 2 páginas, 3 página, 4 contenido, 5.. objetos extra."""
    content = b'BT /F1 12 Tf 10 50 Td (Sintetico) Tj ET'
    objects = [b'<< /Type /Catalog /Pages 2 0 R' + catalog_extra + b' >>', b'<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
               b'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 100] /Contents 4 0 R /Resources << /Font << /F1 << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> >> >>'
               + page_extra + b' >>', b'<< /Length %d >>\nstream\n' % len(content) + content + b'\nendstream', *extra]
    data, offsets = b'%PDF-1.7\n', []
    for i, obj in enumerate(objects, 1):
        offsets.append(len(data)); data += b'%d 0 obj\n' % i + obj + b'\nendobj\n'
    start = len(data)
    data += b'xref\n0 %d\n0000000000 65535 f \n' % (len(objects) + 1) + b''.join(b'%010d 00000 n \n' % o for o in offsets)
    return data + b'trailer\n<< /Size %d /Root 1 0 R' % (len(objects) + 1) + info + b' >>\nstartxref\n%d\n%%%%EOF\n' % start


case('ok-pdf-base.pdf', pdf(), 'base PDF', vista='IMAGEN_DERIVADA')
case('ok-pdf-openaction-destino.pdf', pdf(b' /OpenAction [3 0 R /XYZ null null 0]'), 'cambio 2: OpenAction a un destino (LibreOffice)')
case('ok-pdf-openaction-goto.pdf', pdf(b' /OpenAction << /S /GoTo /D [3 0 R /Fit] >>'), 'cambio 2: OpenAction GoTo')
case('ok-pdf-openaction-referencia.pdf', pdf(b' /OpenAction 5 0 R', extra=[b'<< /S /GoTo /D [3 0 R /Fit] >>']), 'cambio 2: OpenAction por referencia a GoTo')
case('ok-pdf-openaction-referencia-destino.pdf', pdf(b' /OpenAction 5 0 R', extra=[b'[3 0 R /Fit]']), 'cambio 2: OpenAction por referencia a un destino')
case('ok-pdf-texto-nombres.pdf', pdf(info=b' /Info 5 0 R', extra=[b'<< /Title (/JavaScript /OpenAction /Launch) >>']),
     'cambio 2: nombres prohibidos solo como texto (JSON 2 distingue textos de nombres)')
case('ok-pdf-link-uri.pdf', pdf(page_extra=b' /Annots [5 0 R]', extra=[b'<< /Type /Annot /Subtype /Link /Rect [0 0 50 20] /A << /S /URI /URI (' + URL.encode() + b') >> >>']),
     'vínculo URI en una anotación (ya admitido)')
for name, action in (('uri', b'<< /S /URI /URI (https://example.invalid/) >>'), ('named', b'<< /S /Named /N /Print >>'),
                     ('next', b'<< /S /GoTo /D [3 0 R /Fit] /Next << /S /URI /URI (https://example.invalid/) >> >>'), ('nombre', b'(destino)')):
    case(f'no-pdf-openaction-{name}.pdf', pdf(b' /OpenAction ' + action), f'cambio 2: OpenAction {name}', "target.get('/S')=='/GoTo'")
case('no-pdf-openaction-referencia-uri.pdf', pdf(b' /OpenAction 5 0 R', extra=[b'<< /S /URI /URI (https://example.invalid/) >>']),
     'cambio 2: OpenAction por referencia a URI', "target.get('/S')=='/GoTo'")
case('no-pdf-openaction-javascript.pdf', pdf(b' /OpenAction 5 0 R', extra=[b'<< /S /JavaScript /JS (app.alert\\(1\\)) >>']),
     'cambio 2: OpenAction a JavaScript', "target.get('/S')=='/GoTo'")
ANNOT = b'<< /Type /Annot /Subtype /Link /Rect [0 0 50 20] /A << /S %s >> >>'
for action in (b'/JavaScript', b'/Launch', b'/SubmitForm', b'/ImportData', b'/GoToR', b'/Sound', b'/Movie'):
    case(f'no-pdf-accion-{action[1:].decode().lower()}.pdf', pdf(page_extra=b' /Annots [5 0 R]', extra=[ANNOT % action]), f'acción {action.decode()}', 'obj in forbidden')
case('no-pdf-richmedia.pdf', pdf(page_extra=b' /Annots [5 0 R]', extra=[b'<< /Type /Annot /Subtype /RichMedia /Rect [0 0 50 20] >>']), 'anotación RichMedia', 'obj in forbidden')
for key, catalog, page in ((b'/JS', b'', b' /JS (x)'), (b'/AA', b'', b' /AA << >>'), (b'/EmbeddedFiles', b' /Names << /EmbeddedFiles << /Names [] >> >>', b''),
                           (b'/XFA', b' /AcroForm << /Fields [] /XFA 5 0 R >>', b'')):
    case(f'no-pdf-clave-{key[1:].decode().lower()}.pdf', pdf(catalog, page, extra=[b'<< >>']), f'clave {key.decode()}', 'forbidden.intersection(obj)')
case('no-pdf-corrupto.pdf', b'%PDF-1.7\nno es un pdf\n%%EOF\n', 'PDF dañado (qpdf --check)', 'run.returncode')


def encrypted(user):
    def write(path):
        plain = OUT / '.claro.pdf'; plain.write_bytes(pdf())
        subprocess.run(['qpdf', '--encrypt', user, 'propietario-sintetico', '256', '--print=none', '--modify=none', '--', str(plain), str(path)], check=True)
        plain.unlink()
    return write


case('ok-pdf-propietario.pdf', encrypted(''), 'cambio 8 y P4: cifrado solo con clave de propietario; vista previa en el aislamiento', vista='IMAGEN_DERIVADA')
case('no-pdf-usuario.pdf', encrypted('usuario-sintetico'), 'cambio 8: exige contraseña de usuario', 'password.returncode')

(OUT / 'esperado.json').write_text(json.dumps(CASES, indent=1, ensure_ascii=False, sort_keys=True) + '\n', encoding='utf-8')
print(f'Generados {sum(1 for k in CASES if k.startswith("ok-"))} positivos y {sum(1 for k in CASES if k.startswith("no-"))} negativos.')
