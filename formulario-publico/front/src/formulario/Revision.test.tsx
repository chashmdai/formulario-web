import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { AdultCapture } from './adultRules';
import type { IdentityView } from './api';
import { adultSections, nnaSections } from './reviewModel';
import type { SummarySection } from './reviewModel';
import { Revision } from './Revision';

const identity: IdentityView = { personaId: 'presentador-adulto', estado: 'REVISADO', autenticada: false, runInformado: false, camposFaltantes: [], camposObligatorios: [], valoresDeclarados: { primerNombre: 'Persona sintética', primerApellido: 'Ejemplo', nacionalidad: 'Perú', tipoDocumento: 'PASAPORTE', numeroDocumento: 'DOC-SINTETICO' }, mensaje: 'Declaración' };
function montar(secciones: SummarySection[], props: Partial<Parameters<typeof Revision>[0]> = {}) {
  const onCambiar = vi.fn(), onEnviar = vi.fn();
  render(<Revision secciones={secciones} correcciones={({ title }) => title === 'Ubicación' ? [['detalles', 'lugar'], ['datos', 'domicilio']] : [['datos']]} onCambiar={onCambiar} onEnviar={onEnviar} onVolver={vi.fn()} onComprobar={vi.fn()} ocupado={false} retenido={false} error="" {...props} />);
  return { onCambiar, onEnviar };
}
const seccion = (name: string) => within(screen.getByRole('region', { name }));

describe('Resumen organizado sin modificar la captura', () => {
  it('separa identificación, contacto, ubicación, comunicación, relato y adjuntos y preserva el texto íntegro', () => {
    const story = 'Primera línea de un relato sintético.\n\n' + 'Texto extenso con contexto. '.repeat(35) + '<script>texto literal</script>';
    const capture: AdultCapture = { campos: { motivo: 'vulneracion', email: 'sintetico@example.test', 'hechos-region': '13', 'hechos-commune': 'Santiago', relato: story, 'adult-preferred': 'Nombre preferido sintético', 'grupo-nna-1-nombre': 'Grupo sintético', 'grupo-nna-1-descripcion': 'Antecedentes colectivos', 'campo-adicional': 'Valor que no se debe perder' }, personas: [], instituciones: [{ nombre: 'Institución sintética', tipo: 'Educación', rol: 'Antecedente sintético', region: '13', comuna: 'Santiago' }], adjuntos: ['archivo'] };
    const original = JSON.stringify(capture);
    montar(adultSections({ ...capture, presenter: identity, authenticatedIdentity: null, people: new Map(), files: [{ nombre: 'respaldo-sintetico.pdf', tamanio: 1024 }] }));
    for (const title of ['Identificación', 'Contacto', 'Ubicación', 'Comunicación', 'Relato', 'Archivos adjuntos']) expect(screen.getByRole('region', { name: title })).toBeTruthy();
    expect(seccion('Identificación').getByText('Nombre preferido sintético')).toBeTruthy(); expect(seccion('Contacto').getByText('sintetico@example.test')).toBeTruthy(); expect(seccion('Comunicación').getByText('Valor que no se debe perder')).toBeTruthy();
    const text = screen.getByRole('region', { name: 'Relato' }).querySelector('dd')!; expect(text.textContent).toBe(story); expect(text.closest('.larga')).toBeTruthy(); expect(document.querySelector('script')).toBeNull();
    expect(screen.getByText('Grupo sintético')).toBeTruthy(); expect(screen.getByText('Institución sintética')).toBeTruthy(); expect(screen.getByText(/respaldo-sintetico.pdf/)).toBeTruthy(); expect(JSON.stringify(capture)).toBe(original);
  });
  it('conserva contacto seguro NNA, ubicación opcional, preferencias y relato en secciones independientes', () => {
    const campos = { 'nna-region': '13', 'nna-preferred': 'Preferido sintético', 'nna-treatment': 'elle', 'nna-primary-method': 'unsafe', 'nna-contact-instructions': 'No llamar', 'nna-story': 'Relato sintético\nSegunda línea.' };
    montar(nnaSections({ campos, identity: { ...identity, personaId: 'presentador-nna', valoresDeclarados: { primerNombre: 'NNA sintético' } }, attachments: [] }));
    expect(seccion('Identificación').getByText('Preferido sintético')).toBeTruthy(); expect(seccion('Contacto').getByText('No tengo una forma segura de contacto')).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Relato' }).querySelector('dd')?.textContent).toBe(campos['nna-story']); expect(seccion('Archivos adjuntos').getByText('Sin archivos adjuntos')).toBeTruthy();
  });
  it('muestra fechas, sexo registral, RUN y teléfonos de forma legible, sin cambiar lo que se envía', () => {
    const campos = { motivo: 'promocion', telefono: '+56912345678', 'fecha-actividad': '2027-03-05' }, valoresDeclarados = { ...identity.valoresDeclarados, fechaNacimiento: '1980-12-01', sexo: 'F' };
    montar(adultSections({ campos, personas: [], instituciones: [], presenter: { ...identity, valoresDeclarados }, authenticatedIdentity: null, people: new Map(), files: [] }));
    expect(seccion('Contacto').getByText('+56 9 1234 5678')).toBeTruthy(); expect(seccion('Comunicación').getByText('05-03-2027')).toBeTruthy(); expect(seccion('Identificación').getByText('01-12-1980')).toBeTruthy(); expect(seccion('Identificación').getByText('Femenino')).toBeTruthy();
    expect(campos).toEqual({ motivo: 'promocion', telefono: '+56912345678', 'fecha-actividad': '2027-03-05' }); expect(valoresDeclarados.sexo).toBe('F');
    const cu = adultSections({ campos, personas: [], instituciones: [], presenter: { ...identity, autenticada: true }, authenticatedIdentity: { run: '12345678-5', nombres: 'NOMBRE', apellidos: 'APELLIDO' }, people: new Map(), files: [] }); expect(cu[0].rows[0].value).toBe('12.345.678-5');
    const nna = nnaSections({ campos: { 'nna-primary-method': 'celular', 'nna-primary-celular': '+56987654321', 'nna-secondary-method': 'email', 'nna-secondary-email': 'a@example.test' }, identity, attachments: [] })[1]; expect(nna.rows.map(fila => fila.value)).toEqual(['Celular: +56 9 8765 4321', 'Correo electrónico: a@example.test']);
  });
  it('lleva a la etapa que corresponde a cada dato y bloquea los cambios con un envío sin confirmar', async () => {
    const secciones: SummarySection[] = [{ title: 'Ubicación', rows: [{ key: 'adult-region', label: 'Región', value: 'Maule', long: false }] }], { onCambiar } = montar(secciones);
    await userEvent.click(screen.getByRole('button', { name: 'Cambiar lugar' })); expect(onCambiar).toHaveBeenLastCalledWith('detalles'); await userEvent.click(screen.getByRole('button', { name: 'Cambiar domicilio' })); expect(onCambiar).toHaveBeenLastCalledWith('datos');
  });
  it('con un envío sin confirmar solo permite reintentar lo mismo o comprobar', () => {
    montar([{ title: 'Relato', rows: [] }], { retenido: true, error: 'No pudimos confirmar la recepción.' }); expect(screen.queryByRole('button', { name: /^Cambiar|^Volver/ })).toBeNull(); expect(screen.getByRole('button', { name: 'Reintentar el mismo envío' })).toBeTruthy(); expect(screen.getByRole('button', { name: 'Comprobar recepción' })).toBeTruthy();
  });
});
