/**
 * Espera de apertura. Aparece con retardo (CSS): una carga rápida nunca destella un indicador.
 */
export function Abriendo({ children = 'Estamos abriendo el sitio…' }: { children?: string }) {
  return <div className="abriendo" role="status"><span className="girando" aria-hidden="true" /><p>{children}</p></div>;
}
