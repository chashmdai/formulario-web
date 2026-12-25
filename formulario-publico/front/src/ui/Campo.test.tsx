import { render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { Opciones } from './Campo';

const pregunta = (titulos: string[], enLinea = true) => render(<Opciones id="p" leyenda="¿Pregunta?" enLinea={enLinea} valor="" onElegir={vi.fn()} alternativas={titulos.map(titulo => ({ valor: titulo, titulo }))} />);

it('marca como breves solo las respuestas de una palabra corta: en el teléfono van lado a lado', () => {
  const { unmount } = pregunta(['Sí', 'No']);
  expect(screen.getByRole('group', { name: '¿Pregunta?' }).dataset.breve).toBe('true'); unmount();
  const largas = pregunta(['Persona', 'Institución u organización']);
  expect(screen.getByRole('group', { name: '¿Pregunta?' }).dataset.breve).toBeUndefined(); largas.unmount();
  pregunta(['Sí', 'No'], false);
  expect(screen.getByRole('group', { name: '¿Pregunta?' }).dataset.breve).toBeUndefined();
});
