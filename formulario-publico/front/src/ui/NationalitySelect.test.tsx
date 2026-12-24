import {useState} from 'react';
import {cleanup,render,screen} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {afterEach,describe,expect,it,vi} from 'vitest';
import {NationalitySelect} from './NationalitySelect';
import {canonicalNationality,nationalityPrefix,validNationality} from '../formulario/nationality';
function mount(value='',disabled=false){
 const change=vi.fn();
 function Form(){const [current,setCurrent]=useState(value);return <><label htmlFor="nationality">Nacionalidad</label><NationalitySelect id="nationality" value={current} required disabled={disabled} onValueChange={v=>{change(v);setCurrent(v);}}/><output data-testid="stored">{current}</output></>;}
 render(<Form/>);return change;
}
afterEach(cleanup);
const campo=()=>screen.getByRole('combobox',{name:/^Nacionalidad/}) as HTMLInputElement;
async function elegir(nombre:string){await userEvent.click(campo());await userEvent.click(screen.getByRole('option',{name:nombre}));}
describe('Nacionalidad seleccionada de un catálogo compartido',()=>{
 it('ofrece 249 países y una excepción; buscar no guarda texto libre',async()=>{
  const change=mount();expect(screen.queryByRole('option')).toBeNull();await userEvent.click(campo());expect(screen.getAllByRole('option')).toHaveLength(250);
  await userEvent.type(campo(),'peru');
  expect(screen.getByRole('option',{name:'Perú'})).toBeTruthy();expect(change).not.toHaveBeenCalled();expect(screen.getByTestId('stored').textContent).toBe('');
  await userEvent.click(screen.getByRole('option',{name:'Perú'}));
  expect(change).toHaveBeenLastCalledWith('Perú');expect(campo().value).toBe('Perú');expect(screen.queryByRole('option')).toBeNull();
 });
 it('se maneja completo con el teclado y anuncia la opción activa',async()=>{
  const change=mount();campo().focus();await userEvent.keyboard('estados uni{ArrowDown}');
  const activa=document.getElementById(campo().getAttribute('aria-activedescendant')!)!;expect(activa.textContent).toBe('Estados Unidos');
  await userEvent.keyboard('{Enter}');expect(change).toHaveBeenLastCalledWith('Estados Unidos');expect(campo().getAttribute('aria-expanded')).toBe('false');
  await userEvent.keyboard('{ArrowDown}');expect(campo().getAttribute('aria-expanded')).toBe('true');await userEvent.keyboard('{Escape}');expect(campo().value).toBe('Estados Unidos');
 });
 it('una búsqueda sin resultados no inventa ni reemplaza el país ya elegido',async()=>{
  const change=mount('Perú');await userEvent.click(campo());await userEvent.type(campo(),'no-existe-123');
  expect(screen.getByText(/No encontramos coincidencias/)).toBeTruthy();await userEvent.tab();
  expect(campo().value).toBe('Perú');expect(change).not.toHaveBeenCalled();
 });
 it('solo habilita el detalle al elegir la opción excepcional y lo elimina al elegir un país',async()=>{
  const change=mount();expect(screen.queryByRole('textbox')).toBeNull();
  await elegir('Otra / situación especial');
  expect(validNationality(screen.getByTestId('stored').textContent||'')).toBe(false);
  const input=screen.getByRole('textbox',{name:/Indica tu nacionalidad/});expect((input as HTMLInputElement).required).toBe(true);expect((input as HTMLInputElement).maxLength).toBe(120);
  await userEvent.type(input,'Apátrida');expect(change).toHaveBeenLastCalledWith(nationalityPrefix+'Apátrida');expect(validNationality(nationalityPrefix+'Apátrida')).toBe(true);
  await elegir('Canadá');expect(screen.queryByRole('textbox')).toBeNull();expect(screen.getByTestId('stored').textContent).toBe('Canadá');
 });
 it('admite borrar y corregir la selección; un nombre escrito completo equivale a elegirlo',async()=>{
  const change=mount('Perú');await userEvent.click(campo());await userEvent.type(campo(),'x');await userEvent.clear(campo());expect(change).toHaveBeenLastCalledWith('');
  await userEvent.type(campo(),'canada');await userEvent.tab();expect(change).toHaveBeenLastCalledWith('Canadá');
 });
 it('restaura antecedentes anteriores como excepción sin sobrescribirlos automáticamente',()=>{
  const change=mount('Venezolana');expect(campo().value).toBe('Otra / situación especial');
  expect((screen.getByRole('textbox') as HTMLInputElement).value).toBe('Venezolana');expect(change).not.toHaveBeenCalled();
  expect(canonicalNationality('Venezolana')).toBe(nationalityPrefix+'Venezolana');
  expect(canonicalNationality('Perú')).toBe('Perú');
 });
 it('queda deshabilitada durante operaciones en curso',()=>{mount('',true);expect(campo().disabled).toBe(true);});
 it('rechaza valores libres, excepciones vacías, demasiado largas o con controles',()=>{
  for(const value of ['SINTÉTICA','PE',nationalityPrefix,nationalityPrefix+' ',nationalityPrefix+'x'.repeat(121),nationalityPrefix+'Apátrida\n'])expect(validNationality(value)).toBe(false);
 });
});
