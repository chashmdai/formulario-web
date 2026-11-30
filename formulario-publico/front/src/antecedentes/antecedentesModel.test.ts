import { describe, expect, it } from 'vitest';
import { MAX_TEXTO, contarCaracteres, fechaChile, leerToken, problemaDelAporte, textoParaEnviar } from './antecedentesModel';

describe('Modelo de antecedentes complementarios', () => {
  it('solo acepta un token base64url de 43 caracteres en el fragmento', () => {
    expect(leerToken('#eptkMmcq6qgM_tRZkuEJJhF5jZspeaLvNmp29ZhLrqs')).toBe('eptkMmcq6qgM_tRZkuEJJhF5jZspeaLvNmp29ZhLrqs');
    for (const hash of ['', '#', '#corto', '#eptkMmcq6qgM_tRZkuEJJhF5jZspeaLvNmp29ZhLrqs=', '#eptkMmcq6qgM+tRZkuEJJhF5jZspeaLvNmp29ZhLrqs', 'eptkMmcq6qgM_tRZkuEJJhF5jZspeaLvNmp29ZhLrqs']) expect(leerToken(hash)).toBeNull();
  });
  it('cuenta puntos de código como el servidor', () => {
    expect(contarCaracteres('ñandú')).toBe(5);
    expect(contarCaracteres('🙂🙂')).toBe(2);
  });
  it('normaliza el texto y exige texto o archivo', () => {
    expect(textoParaEnviar('  hola\r\nmundo\t ')).toBe('hola\nmundo');
    expect(textoParaEnviar('   ')).toBeNull();
    expect(problemaDelAporte('', 0)).toMatch(/al menos un archivo/);
    expect(problemaDelAporte('', 1)).toBe('');
    expect(problemaDelAporte('Texto', 0)).toBe('');
    expect(problemaDelAporte('x'.repeat(MAX_TEXTO), 0)).toBe('');
    expect(problemaDelAporte('x'.repeat(MAX_TEXTO + 1), 0)).toMatch(/hasta 4\.000/);
    expect(problemaDelAporte('a\u0007b', 0)).toMatch(/caracteres/);
  });
  it('muestra la vigencia en la fecha de Chile', () => {
    expect(fechaChile('2026-12-14T02:59:59Z')).toBe('13-12-2026');
  });
});
