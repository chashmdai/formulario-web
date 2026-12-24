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
  it('lleva a la etapa que corresponde a cada dato y bloquea los cambios con un envío sin confirmar', async () => {
    const secciones: SummarySection[] = [{ title: 'Ubicación', rows: [{ key: 'adult-region', label: 'Región', value: 'Maule', long: false }] }], { onCambiar } = montar(secciones);
    await userEvent.click(screen.getByRole('button', { name: 'Cambiar lugar' })); expect(onCambiar).toHaveBeenLastCalledWith('detalles'); await userEvent.click(screen.getByRole('button', { name: 'Cambiar domicilio' })); expect(onCambiar).toHaveBeenLastCalledWith('datos');
  });
  it('con un envío sin confirmar solo permite reintentar lo mismo o comprobar', () => {
    montar([{ title: 'Relato', rows: [] }], { retenido: true, error: 'No pudimos confirmar la recepción.' }); expect(screen.queryByRole('button', { name: /^Cambiar|^Volver/ })).toBeNull(); expect(screen.getByRole('button', { name: 'Reintentar el mismo envío' })).toBeTruthy(); expect(screen.getByRole('button', { name: 'Comprobar recepción' })).toBeTruthy();
  });
});
