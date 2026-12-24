import { useEffect, useMemo, useRef, useState } from 'react';
import type { InputHTMLAttributes, KeyboardEvent } from 'react';
import { countryNames, nationalityDetail, nationalityPrefix, nationalitySelection, otherNationality, searchCountries } from '../formulario/nationality';
import { Campo } from './Campo';
import { Icono } from './Icono';

const OTRA = 'Otra / situación especial';
const plegar = (texto: string) => texto.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('es').trim();
type Props = Pick<InputHTMLAttributes<HTMLInputElement>, 'required' | 'disabled' | 'aria-invalid' | 'aria-describedby'> & { id: string; value: string; onValueChange: (value: string) => void };

/**
 * Selección con búsqueda sobre el catálogo de países (patrón combobox de ARIA). El texto de búsqueda nunca se guarda
 * como nacionalidad: al salir sin elegir, el campo vuelve a mostrar lo que estaba seleccionado.
 */
export function NationalitySelect({ id, value, onValueChange, disabled, required, ...aria }: Props) {
  const elegida = nationalitySelection(value), visible = elegida === otherNationality ? OTRA : elegida;
  const [busqueda, setBusqueda] = useState<string | null>(null), [activa, setActiva] = useState(-1);
  const abierta = busqueda !== null, lista = useRef<HTMLUListElement>(null), entrada = useRef<HTMLInputElement>(null);
  const paises = useMemo(() => busqueda ? searchCountries(busqueda) : countryNames, [busqueda]);
  const alternativas = [...paises, OTRA], opcion = (indice: number) => `${id}-opcion-${indice}`;
  useEffect(() => { if (activa >= 0) lista.current?.children[activa]?.scrollIntoView?.({ block: 'nearest' }); }, [activa]);

  const cerrar = () => { setBusqueda(null); setActiva(-1); };
  function elegir(nombre: string) {
    const siguiente = nombre === OTRA ? nationalityPrefix : nombre;
    if (nationalitySelection(siguiente) !== elegida) onValueChange(siguiente);
    cerrar();
  }
  function salir() {
    if (busqueda !== null) {
      const exacta = busqueda && countryNames.find(nombre => plegar(nombre) === plegar(busqueda));
      if (exacta) { elegir(exacta); return; }
    }
    cerrar();
  }
  function tecla(evento: KeyboardEvent) {
    if (evento.key === 'ArrowDown' || evento.key === 'ArrowUp') {
      evento.preventDefault();
      if (!abierta) { setBusqueda(''); setActiva(Math.max(0, countryNames.indexOf(elegida))); return; }
      const paso = evento.key === 'ArrowDown' ? 1 : -1;
      setActiva((activa + paso + alternativas.length) % alternativas.length);
    } else if (evento.key === 'Enter' && abierta) { evento.preventDefault(); if (activa >= 0) elegir(alternativas[activa]); else if (paises.length === 1) elegir(paises[0]); }
    else if (evento.key === 'Escape' && abierta) { evento.preventDefault(); cerrar(); }
  }
  return <>
    <div className="combo"><div className="selector-control selector">
      <input ref={entrada} {...aria} id={id} type="text" role="combobox" autoComplete="off" spellCheck={false} maxLength={100} required={required} disabled={disabled} placeholder="Escribe para buscar un país"
        aria-expanded={abierta} aria-controls={`${id}-lista`} aria-autocomplete="list" aria-activedescendant={abierta && activa >= 0 ? opcion(activa) : undefined} value={busqueda ?? visible}
        onClick={() => { if (!abierta) setBusqueda(''); }} onKeyDown={tecla} onBlur={salir}
        onChange={evento => { const texto = evento.target.value; setBusqueda(texto); setActiva(-1); if (!texto && value) onValueChange(''); }} /><Icono nombre="abajo" />
    </div>
    {/* `preventDefault` en la presión conserva el foco del campo mientras se elige con el puntero. */}
    <ul className="combo-lista" id={`${id}-lista`} role="listbox" aria-label="Países" ref={lista} hidden={!abierta} onPointerDown={evento => evento.preventDefault()}>
      {abierta && alternativas.map((nombre, indice) => <li key={nombre} id={opcion(indice)} role="option" aria-selected={nombre === visible} data-activa={indice === activa} className={nombre === OTRA ? 'combo-otra' : undefined} onClick={() => elegir(nombre)}>{nombre}</li>)}
    </ul></div>
    <p className="solo-lectores" role="status">{abierta && busqueda ? paises.length ? `${paises.length} países coinciden con la búsqueda.` : 'No encontramos coincidencias. Puedes elegir Otra / situación especial.' : ''}</p>
    {elegida === otherNationality && <Campo id={`${id}-other`} className="combo-detalle" obligatorio={required} etiqueta="Indica tu nacionalidad o situación especial" ayuda="Utiliza esta opción si tu nacionalidad no aparece o necesitas indicar una situación especial, como no tener nacionalidad.">{accesibles =>
      <input {...accesibles} type="text" maxLength={120} disabled={disabled} value={nationalityDetail(value)} aria-invalid={aria['aria-invalid']} onChange={evento => onValueChange(nationalityPrefix + evento.target.value)} />}</Campo>}
  </>;
}
