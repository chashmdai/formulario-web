import { describe, expect, it } from 'vitest';
import { celularLegible, fechaChilena, runLegible } from './presentacion';

describe('Presentación de los datos capturados', () => {
  it.each([['2027-01-15', '15-01-2027'], ['1980-12-01', '01-12-1980'], ['', ''], ['marzo de 2027', 'marzo de 2027'], ['2027-1-5', '2027-1-5']])('fecha %s → %s', (valor, visible) => expect(fechaChilena(valor)).toBe(visible));
  it.each([['+56912345678', '+56 9 1234 5678'], ['+5691234567', '+5691234567'], ['+14155550100', '+14155550100'], ['@usuario', '@usuario']])('celular %s → %s', (valor, visible) => expect(celularLegible(valor)).toBe(visible));
  it.each([['12345678-5', '12.345.678-5'], ['7654321-k', '7.654.321-K'], ['Informado', 'Informado']])('RUN %s → %s', (valor, visible) => expect(runLegible(valor)).toBe(visible));
});
