import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

export const porId = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
export const pulsar = (nombre: string | RegExp) => userEvent.click(screen.getByRole('button', { name: nombre }));
export const continuar = () => pulsar('Continuar');
export const revisar = () => pulsar('Revisar mi comunicación');
export const enEtapa = (titulo: string | RegExp) => screen.findByRole('heading', { name: titulo, level: 2 });
/** La revisión es una etapa: aparece cuando el servidor confirmó la identificación. */
export const enRevision = () => screen.findByRole('button', { name: 'Enviar comunicación' });
export async function escribirNombre() {
  await userEvent.type(await screen.findByRole('textbox', { name: /^Primer nombre/ }), 'NOMBRE');
  await userEvent.type(screen.getByRole('textbox', { name: /^Primer apellido/ }), 'APELLIDO');
}
export const listo = () => waitFor(() => { if (document.querySelector('main[aria-busy]')) throw new Error('Ocupado'); });
