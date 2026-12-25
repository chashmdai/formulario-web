import type { FormErrors, FormValues } from './nnaRules';
import { canonicalMobile, normalizeContact, validEmail } from './contacts';
import type { RelatedRole } from './PersonIdentity';
import type { IdentityView } from './api';
import { comunas, regiones } from './territorio';

export interface AdultPersonCard {id:string;role:RelatedRole;kind?:'persona'|'institucion';detalles:Record<string,string>}
export interface PersonReference {personaId:string;detalles:Record<string,string>}
export interface InstitutionReference {nombre:string;tipo:string;rol:string;region:string;comuna:string}
export interface AdultCapture {campos:Record<string,string>;personas:PersonReference[];instituciones:InstitutionReference[];adjuntos:string[]}
export const groupFields=['nombre','descripcion','cantidad','edades','region','comuna'] as const;
export function groupIndexes(c:FormValues):string[]{return [...new Set(Object.keys(c).map(key=>/^grupo-nna-([1-5])-/.exec(key)?.[1]).filter((id):id is string=>!!id))].sort();}
export function requestDate(now=new Date()):string{
  const parts=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Santiago',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(now);
  return ['year','month','day'].map(key=>parts.find(p=>p.type===key)?.value).join('-');
}
const narratives=new Set(['relato','entrevista-motivo','consulta-general-detalle','stats-descripcion']);
/** Qué falta, dicho como instrucción. */
const faltantes: Record<string, string> = {
  motivo: 'Elige el motivo de tu contacto.', tema: 'Elige qué necesitas consultar.', 'adult-region': 'Elige la región donde vives.', 'hechos-region': 'Elige la región donde ocurren los hechos.',
  relato: 'Cuéntanos con tus propias palabras.', riesgo: 'Indica si hay riesgo inminente.', relacion: 'Elige tu relación con el niño, niña o adolescente.', 'relacion-familiar': 'Elige el parentesco.',
  'consulta-general-detalle': 'Escribe lo que necesitas consultar.', 'entrevista-motivo': 'Escribe qué te gustaría tratar en la entrevista.', 'entrevista-rol': 'Elige desde qué ámbito la solicitas.', 'entrevista-rol-otro': 'Escribe desde qué otro ámbito la solicitas.', 'stats-descripcion': 'Escribe qué información necesitas.',
  organizacion: 'Indica si representas a una organización.', 'tipo-organizacion': 'Elige el tipo de entidad.', 'nombre-organizacion': 'Escribe el nombre de la organización.', actividad: 'Elige la actividad que te interesa.', publico: 'Escribe a quién estaría dirigida la actividad.', 'promocion-region': 'Elige la región de la actividad.', 'promocion-commune': 'Elige la comuna de la actividad.',
};
export function adultMaxLength(id:string):number{return narratives.has(id)?5000:500;}
export function adultRequired(c:FormValues,complete=true):string[]{
  const required=['motivo'];
  if(c.motivo==='consulta')required.push('tema','consulta-confirmada',...(c.tema==='estadisticas'?['stats-confirm']:[]));
  if(!complete)return required;
  required.push('adult-region');
  if(c.motivo==='consulta') {
    if(c.tema==='general')required.push('consulta-general-detalle');
    if(c.tema==='entrevista')required.push('entrevista-motivo','entrevista-rol',...(c['entrevista-rol']==='otro'?['entrevista-rol-otro']:[]));
    if(c.tema==='estadisticas')required.push('stats-descripcion');
  }
  if(c.motivo==='vulneracion')required.push('riesgo','relacion','hechos-region','relato',...(c.relacion==='otro-familiar'?['relacion-familiar']:[]));
  if(c.motivo==='promocion')required.push('organizacion','actividad','publico','relato','promocion-region','promocion-commune',...(c.organizacion==='si'?['tipo-organizacion','nombre-organizacion']:[]));
  return required;
}
export function adultValues(c:FormValues):Record<string,string>{
  const active=['motivo','adult-region','adult-commune','adult-address','email','telefono','adult-preferred','adult-treatment'];
  if(c.motivo!=='consulta'||c.tema!=='estadisticas')active.push('relato');
  if(c['adult-treatment']==='otra')active.push('adult-treatment-text');
  if(c.motivo==='consulta'){
    active.push('tema','consulta-confirmada');
    if(c.tema==='general')active.push('consulta-general-detalle');
    if(c.tema==='estadisticas')active.push('stats-confirm','stats-descripcion','stats-periodo','stats-desglose');
    if(c.tema==='entrevista'){active.push('entrevista-motivo','entrevista-rol');if(c['entrevista-rol']==='otro')active.push('entrevista-rol-otro');if(['estudiante','prensa'].includes(c['entrevista-rol']))active.push('entrevista-entidad');}
  }
  if(c.motivo==='vulneracion'){active.push('riesgo','relacion','hechos-region','hechos-commune','lugar','identifica-responsables','afectados-modalidad');if(c.relacion==='otro-familiar')active.push('relacion-familiar');}
  if(c.motivo==='promocion'){active.push('organizacion','actividad','publico','fecha-actividad','promocion-region','promocion-commune');if(c.organizacion==='si')active.push('tipo-organizacion','nombre-organizacion');}
  if(c.motivo==='vulneracion'&&c['afectados-modalidad']&&c['afectados-modalidad']!=='individual')for(const id of groupIndexes(c))for(const field of groupFields)active.push('grupo-nna-'+id+'-'+field);
  return Object.fromEntries(active.filter(id=>c[id]).map(id=>[id,normalizeContact(id,c[id])]));
}
export function validateAdult(c:FormValues,complete=true):FormErrors{
  const errors:FormErrors={};
  for(const id of adultRequired(c,complete))if(!c[id]?.trim())errors[id]=faltantes[id]??'Completa este campo.';
  if(!['consulta','vulneracion','promocion'].includes(c.motivo||''))errors.motivo='Selecciona el motivo de contacto.';
  if(c.motivo==='consulta'){
    if(c['consulta-confirmada']!=='true')errors['consulta-confirmada']='Revisa y confirma la orientación antes de continuar.';
    if(!['general','entrevista','estadisticas'].includes(c.tema||''))errors.tema=c.tema==='empleo'?'Esta alternativa se gestiona en Empleos Públicos.':'Selecciona el tipo de consulta.';
    if(c.tema==='estadisticas'&&c['stats-confirm']!=='true')errors['stats-confirm']='Confirma que revisaste el material disponible.';
  }
  if(!complete)return errors;
  const clean=adultValues(c);
  for(const [id,value] of Object.entries(clean)){
    if(value.length>adultMaxLength(id))errors[id]=`Este campo admite hasta ${adultMaxLength(id)} caracteres.`;
    if(id==='email'&&value&&!validEmail(value))errors[id]='Revisa el formato del correo electrónico.';
    if(id==='telefono'&&value&&canonicalMobile(value)===null)errors[id]='Escribe los ocho dígitos después de +56 9.';
  }
  // Sin una forma de contacto la Defensoría no podría responder. Un medio mal escrito ya informa su propio problema.
  if(!clean.email&&!clean.telefono)errors.contacto='Escribe tu correo electrónico o tu celular. Con uno basta.';
  for(const prefix of ['adult','hechos','promocion']){
    if(prefix==='hechos'&&c.motivo!=='vulneracion'||prefix==='promocion'&&c.motivo!=='promocion')continue;
    const region=c[`${prefix}-region`],commune=c[`${prefix}-commune`];
    if(region&&!regiones[region])errors[`${prefix}-region`]='Selecciona una región válida.';
    if(commune?.trim()&&!(comunas[region]||[]).includes(commune))errors[`${prefix}-commune`]='Selecciona una comuna de la región indicada.';
  }
  const choices:Record<string,string[]>={'adult-treatment':['ella','el','elle','nombre','otra','noresponde']};
  if(c.motivo==='consulta'&&c.tema==='entrevista')choices['entrevista-rol']=['estudiante','independiente','prensa','otro'];
  if(c.motivo==='vulneracion')Object.assign(choices,{riesgo:['si','no'],relacion:['madre','padre','cuidador','otro-familiar','docente','salud','testigo','organizacion','otro'],'afectados-modalidad':['individual','grupal','mixta']});
  if(c.motivo==='vulneracion'&&c.relacion==='otro-familiar')choices['relacion-familiar']=['Abuela o abuelo','Tía o tío','Hermana o hermano','Prima o primo','Madrastra o padrastro','Madrina o padrino','Otro parentesco familiar'];
  if(c.motivo==='promocion')Object.assign(choices,{organizacion:['si','no'],actividad:['Charla','Taller','Capacitación','Otra actividad']});
  if(c.motivo==='promocion'&&c.organizacion==='si')choices['tipo-organizacion']=['ONG o fundación','Establecimiento educacional','Servicio u organismo público','Empresa u otra persona jurídica','Otra organización'];
  for(const [id,options] of Object.entries(choices))if(c[id]&&!options.includes(c[id]))errors[id]='Selecciona una opción válida.';
  if(c.motivo==='vulneracion'&&c['afectados-modalidad']&&c['afectados-modalidad']!=='individual'){
    if(!groupIndexes(c).length)errors['afectados-grupos']='Agrega al menos un grupo de NNA.';
    for(const id of groupIndexes(c)){
      const p='grupo-nna-'+id+'-';for(const key of ['nombre','descripcion'])if(!c[p+key]?.trim())errors[p+key]=key==='nombre'?'Escribe un nombre o referencia del grupo.':'Escribe los antecedentes que permiten contextualizar al grupo.';
      if(c[p+'cantidad']&&!/^[1-9][0-9]{0,5}$/.test(c[p+'cantidad']))errors[p+'cantidad']='Indica una cantidad aproximada de NNA mayor que cero.';
      const region=c[p+'region'],commune=c[p+'comuna'];if(region&&!regiones[region])errors[p+'region']='Selecciona una región válida.';if(commune&&!(comunas[region]||[]).includes(commune))errors[p+'comuna']='Selecciona una comuna de la región indicada.';
    }
  }
  if(c.motivo==='promocion'&&c['fecha-actividad']){const date=c['fecha-actividad'];const parsed=new Date(`${date}T12:00:00Z`);if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||Number(date.slice(0,4))<1||!Number.isFinite(parsed.getTime())||parsed.toISOString().slice(0,10)!==date)errors['fecha-actividad']='Revisa la fecha de la actividad.';else if(date<requestDate())errors['fecha-actividad']='La fecha tentativa no puede ser anterior a la fecha de solicitud.';}
  return errors;
}
export function activeCards(c:FormValues,cards:AdultPersonCard[]):AdultPersonCard[]{return c.motivo==='vulneracion'?cards.filter(card=>(card.role!=='PERSONA_SENALADA'||c['identifica-responsables']==='true')&&(card.role!=='AFECTADO_NNA'||c['afectados-modalidad']!=='grupal')):[];}
export function adultCapture(c:FormValues,cards:AdultPersonCard[],attachments:string[]):AdultCapture{
  const people:PersonReference[]=[],institutions:InstitutionReference[]=[];
  for(const card of activeCards(c,cards)){
    if(card.role==='PERSONA_SENALADA'&&card.kind==='institucion'){const d=card.detalles;institutions.push({nombre:d.nombre||'',tipo:d.tipo||'',rol:d.rol||'',region:d.region||'',comuna:d.comuna||''});continue;}
    const allowed=card.role==='AFECTADO_NNA'?['datosDesconocidos','region','comuna']:card.role==='ADULTO_RELACIONADO'?['relacion']:['alias','rol','region','comuna'];
    people.push({personaId:card.id,detalles:Object.fromEntries(allowed.filter(k=>card.detalles[k]).map(k=>[k,card.detalles[k]]))});
  }
  return {campos:adultValues(c),personas:people,instituciones:institutions,adjuntos:[...attachments]};
}
export function validateCards(c:FormValues,cards:AdultPersonCard[],views:ReadonlyMap<string,IdentityView>):FormErrors{
  const errors:FormErrors={};if(c.motivo!=='vulneracion')return errors;const active=activeCards(c,cards);
  if(!active.some(card=>card.role==='AFECTADO_NNA')&&!(c['afectados-modalidad']==='grupal'&&groupIndexes(c).length))errors['afectados-list']='Agrega al menos un NNA o un grupo afectado.';
  for(const card of active){
    const d=card.detalles,v=views.get(card.id);
    if(card.role==='PERSONA_SENALADA'&&card.kind==='institucion'){if(!d.nombre?.trim())errors[card.id]='Indica el nombre de la institución.';}
    else if(!v||v.estado!=='REVISADO')errors[card.id]='Revisa los datos de esta persona para continuar.';
    else if(card.role==='AFECTADO_NNA'&&!v.runInformado&&!Object.values(v.valoresDeclarados).some(x=>x?.trim())&&!d.region&&!d.comuna&&d.datosDesconocidos!=='true')errors[card.id]='Indica algún antecedente del NNA o marca que no conoces sus datos identificatorios.';
    else if(card.role==='PERSONA_SENALADA'&&!v.runInformado&&!['primerNombre','primerApellido'].some(k=>v.valoresDeclarados[k as 'primerNombre'|'primerApellido']?.trim())&&!d.alias?.trim()&&!d.rol?.trim())errors[card.id]='Indica al menos un dato que permita reconocer a la persona señalada.';
    if(d.region&&!regiones[d.region]||d.comuna&&!(comunas[d.region]||[]).includes(d.comuna))errors[card.id]='Revisa la región y comuna de esta persona o institución.';
  }
  return errors;
}
