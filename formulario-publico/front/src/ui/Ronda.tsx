/** Colores del isotipo, desde la figura superior y en el sentido del reloj. */
const COLORES = ['#f05a30', '#8bc53f', '#ffe72c', '#e34d7f', '#faaf4c', '#2fa9d7'];
/** Irregularidad fija del trazo (grados por pasada): el dibujo se reconoce hecho a mano y siempre es el mismo. */
const PULSO = [[1.5, -2], [-2.5, 1.5], [2, -3], [-1, 2.5], [3, -.5], [-2, 1]];
const CENTRO = 100, RADIO = 76, PASADAS = 5, SEPARACION = 8.6;
const punto = (grados: number, radio: number) => {
  const t = (grados - 90) * Math.PI / 180;
  return `${(CENTRO + radio * Math.cos(t)).toFixed(1)} ${(CENTRO + radio * Math.sin(t)).toFixed(1)}`;
};
/** Recorrido del crayón: ida y vuelta por el arco de la figura, de afuera hacia adentro. */
function garabato(indice: number, total: number): string {
  const centro = indice * 360 / total, medio = 180 / Math.max(total, 5.4) - 10;
  let d = '';
  for (let pasada = 0; pasada < PASADAS; pasada++) {
    const radio = RADIO - pasada * SEPARACION, [a, b] = PULSO[(pasada + indice * 2) % PULSO.length];
    const inicio = centro - medio + a, fin = centro + medio + b, vuelta = pasada % 2 === 1;
    d += `${pasada ? 'L' : 'M'}${punto(vuelta ? fin : inicio, radio)}A${radio} ${radio} 0 ${medio > 90 ? 1 : 0} ${vuelta ? 0 : 1} ${punto(vuelta ? inicio : fin, radio)}`;
  }
  return d;
}
/**
 * La ronda del logotipo como señal de avance: una figura por etapa, a medio colorear mientras se responde y completa
 * al terminarla.
 * Es decorativa; el texto que la acompaña comunica lo mismo. Sin atributos `style`: la portada prerrenderizada los
 * perdería con la CSP vigente (`style-src 'self'`).
 */
export function Ronda({ total = 6, listas = total, className = '' }: { total?: number; listas?: number; className?: string }) {
  const estado = (i: number) => i < listas ? 'lista' : i === listas ? 'actual' : 'pendiente';
  return <svg className={`ronda ${className}`.trim()} viewBox="0 0 200 200" aria-hidden="true" focusable="false">
    {Array.from({ length: total }, (_, i) => {
      const [cx, cy] = punto(i * 360 / total + 1.5, RADIO + 17).split(' '), d = garabato(i, total);
      return <g key={i} data-estado={estado(i)}>
        <path className="fondo" d={d} strokeWidth={9.6} />
        <path className="color" d={d} strokeWidth={9.6} pathLength={1} stroke={COLORES[i % COLORES.length]} />
        <circle cx={cx} cy={cy} r={6.4} fill={COLORES[i % COLORES.length]} />
      </g>;
    })}
  </svg>;
}
