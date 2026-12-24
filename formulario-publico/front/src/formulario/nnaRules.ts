import {canonicalMobile,normalizeContact,validEmail} from './contacts';
import { comunas, regiones } from './territorio';

export type FormValues = Readonly<Record<string, string>>;
export type FormErrors = Record<string, string>;
/** Qué falta, dicho como instrucción. */
function faltante(id: string): string {
  if (id === 'nna-story') return 'Cuéntanos qué pasó o cómo podemos ayudarte.';
  if (id === 'nna-region') return 'Elige la región donde vives.';
  if (id === 'nna-primary-method') return 'Elige cómo podemos contactarte.';
  if (id === 'nna-secondary-method') return 'Elige la otra forma de contacto.';
  if (id.endsWith('-email')) return 'Escribe tu correo electrónico.';
  if (id.endsWith('-celular')) return 'Escribe tu número de celular.';
  if (id.endsWith('-other-network')) return 'Escribe qué red social usas.';
  if (id.endsWith('-network')) return 'Elige la red social que usas.';
  if (id.endsWith('-handle')) return 'Escribe tu usuario o el enlace de tu perfil.';
  return 'Completa este campo.';
}
export function nnaRequired(values: FormValues): string[] {
  const required = ['nna-region', 'nna-primary-method'];
  for (const prefix of ['nna-primary', 'nna-secondary']) {
    if (prefix === 'nna-secondary' && values['nna-extra-contact'] !== 'true') continue;
    if (prefix === 'nna-secondary') required.push(`${prefix}-method`);
    const method = values[`${prefix}-method`];
    if (method === 'celular' || method === 'email') required.push(`${prefix}-${method}`);
    if (method === 'social') { required.push(`${prefix}-network`, `${prefix}-handle`); if (values[`${prefix}-network`] === 'otra') required.push(`${prefix}-other-network`); }
  }
  return required;
}
export function validMobile(value: string): boolean {
  return canonicalMobile(value)!==null&&canonicalMobile(value)!=='';
}
export function nnaValues(values: FormValues): Record<string, string> {
  const output: Record<string, string> = {};
  for (const id of ['nna-region','nna-commune','nna-preferred','nna-treatment','nna-contact-instructions','nna-story','nna-primary-method','nna-extra-contact']) {
    if (values[id]) output[id] = values[id];
  }
  if (values['nna-treatment'] === 'otra' && values['nna-treatment-text']) output['nna-treatment-text'] = values['nna-treatment-text'];
  if (values['nna-primary-method'] && values['nna-primary-method'] !== 'unsafe' && values['nna-safe']) output['nna-safe'] = values['nna-safe'];
  for (const prefix of ['nna-primary', 'nna-secondary']) {
    if (prefix === 'nna-secondary' && values['nna-extra-contact'] !== 'true') continue;
    const method = values[`${prefix}-method`];
    if (method) output[`${prefix}-method`] = method;
    const keys = method === 'social' ? ['network','handle', ...(values[`${prefix}-network`] === 'otra' ? ['other-network'] : [])] : method === 'celular' || method === 'email' ? [method] : [];
    for (const key of keys) if (values[`${prefix}-${key}`]) output[`${prefix}-${key}`] = normalizeContact(`${prefix}-${key}`,values[`${prefix}-${key}`]);
  }
  return output;
}
export function validateNna(values: FormValues, story: boolean): FormErrors {
  const errors: FormErrors = {};
  const clean = nnaValues(values);
  for (const id of [...nnaRequired(values), ...(story ? ['nna-story'] : [])]) {
    if (!values[id]?.trim()) errors[id] = faltante(id);
  }
  if (values['nna-region'] && !regiones[values['nna-region']]) errors['nna-region'] = 'Selecciona una región válida.';
  if (values['nna-commune'] && !(comunas[values['nna-region']] || []).includes(values['nna-commune'])) errors['nna-commune'] = 'Selecciona una comuna de la región indicada.';
  if (values['nna-primary-method'] && !['celular','email','social','unsafe'].includes(values['nna-primary-method'])) errors['nna-primary-method'] = 'Selecciona una forma de contacto.';
  if (values['nna-extra-contact'] === 'true' && values['nna-secondary-method'] && !['celular','email','social'].includes(values['nna-secondary-method'])) errors['nna-secondary-method'] = 'Selecciona una forma de contacto.';
  for (const [id, value] of Object.entries(clean)) {
    if (id === 'nna-story' && !story) continue;
    if (value.length > (id === 'nna-story' ? 5000 : 500)) errors[id] = id === 'nna-story' ? 'Tu relato admite hasta 5000 caracteres.' : 'Este campo admite hasta 500 caracteres.';
    if (id.endsWith('-email') && value && !validEmail(value)) errors[id] = 'Revisa el formato del correo electrónico.';
    if (id.endsWith('-celular') && value && !validMobile(value)) errors[id] = 'Escribe los ocho dígitos después de +56 9.';
  }
  return errors;
}
