import { useLayoutEffect, useRef, useState } from 'react';
import type { SelectHTMLAttributes } from 'react';
import { Icono } from './Icono';

const LARGA = 22;
/** Selector nativo (el mejor en un teléfono). En pantallas angostas repite completa una selección larga que se cortaría. */
export function ReadableSelect({ children, ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  const ref = useRef<HTMLSelectElement>(null), [elegida, setElegida] = useState('');
  // El texto se toma de la opción elegida en la página: las opciones pueden venir de otros componentes.
  useLayoutEffect(() => { const opcion = ref.current?.selectedOptions[0]; setElegida(opcion?.value ? opcion.text : ''); }, [props.value, children]);
  return <div className="selector"><div className="selector-control"><select {...props} ref={ref}>{children}</select><Icono nombre="abajo" /></div>
    {elegida.length > LARGA && <span className="ayuda readable-selection" aria-hidden="true">{elegida}</span>}</div>;
}
