import {useEffect,useRef,useState} from 'react';
import type {ChangeEvent} from 'react';
import {ApiError} from '../api';
import {cancelMedia,commitMedia,mediaManifest,mediaPolicy,pendingMedia,uploadMedia} from '../formulario/mediaApi';
import type {Manifest,MediaPolicy,UploadProgress} from '../formulario/mediaApi';
import type { Attachment } from '../formulario/submission';
import {fileSize} from './archivos';
import {Icono} from './Icono';
import {MensajeError,Opcional} from './Campo';
import {MediaPreview} from './MediaPreview';
export interface MediaControl{journey:string;files:Attachment[];disabled:boolean;onChange:(files:Attachment[])=>void;onBusy:(busy:boolean)=>void}
type Stage='EN_COLA'|'PREPARANDO'|'CARGANDO'|'ANALIZANDO'|'PAUSADO'|'RECHAZADO'|'LISTO'|'CONFIRMANDO';
interface Item{key:string;name:string;size:number;file?:File;id?:string;stage:Stage;bytes:number;message?:string}
const labels:Record<Stage,string>={EN_COLA:'En espera',PREPARANDO:'Preparando archivo',CARGANDO:'Subiendo',ANALIZANDO:'En análisis',PAUSADO:'Carga pausada',RECHAZADO:'No se aceptó el archivo',LISTO:'Análisis completado',CONFIRMANDO:'Añadiendo al formulario'};
function explanation(error:unknown){if(error instanceof ApiError){if(error.status===413)return 'El archivo o el conjunto supera el límite permitido.';if(error.status===415||error.status===422||error.status===400)return 'No pudimos aceptar este archivo. Revisa su formato o elige otro.';if(error.status===409)return 'El formulario cambió en otra pestaña. Actualiza la lista antes de continuar.';if(error.status===507)return 'No hay capacidad disponible para recibir el archivo. Inténtalo más tarde.';if(error.status===401||error.status===403||error.status===404)return 'No pudimos comprobar tu sesión. Tus respuestas siguen en esta pantalla.';}return 'La carga no pudo terminar. Puedes reintentar sin perder tus respuestas.';}
export function MediaAttachments({control,id}:{control:MediaControl;id:string}){
 const {journey}=control,[policy,setPolicy]=useState<MediaPolicy|null>(null),[manifest,setManifest]=useState<Manifest|null>(null),[items,setItems]=useState<Item[]>([]),[error,setError]=useState(''),[notice,setNotice]=useState(''),[reload,setReload]=useState(0),[active,setActive]=useState(false),[mutating,setMutating]=useState(false),[preview,setPreview]=useState<Attachment|null>(null),[sobre,setSobre]=useState(false);
 const callbacks=useRef(control);callbacks.current=control;const input=useRef<HTMLInputElement>(null),alive=useRef(true),controller=useRef<AbortController|null>(null),running=useRef(false),current=useRef<Item|null>(null),sequence=useRef(0),itemsRef=useRef(items);itemsRef.current=items;
 useEffect(()=>{alive.current=true;let valid=true;void Promise.all([mediaPolicy(journey),mediaManifest(journey),pendingMedia(journey)]).then(([p,m,pending])=>{if(!valid)return;setPolicy(p);setManifest(m);callbacks.current.onChange(m.archivos);setError('');setItems(old=>{const known=new Set(old.map(i=>i.id));const extra:Item[]=pending.filter(s=>!m.archivos.some(f=>f.id===s.id)&&!known.has(s.id)&&!['CANCELADO','EXPIRADO'].includes(s.estado)).map(s=>({key:s.id,name:s.nombre,size:s.tamanio,id:s.id,stage:s.estado==='VALIDADO'?'LISTO':s.estado==='RECHAZADO'?'RECHAZADO':'PAUSADO',bytes:s.recibidos,message:s.estado==='VALIDADO'?'Puedes añadirlo sin volver a subirlo.':'Vuelve a elegir el archivo para reanudarlo.'}));return [...old,...extra];});}).catch(e=>{if(valid)setError(explanation(e));});return()=>{valid=false;alive.current=false;controller.current?.abort();};},[journey,reload]);
 // Solo retiene la revisión lo que la persona dejó a medias: si el servicio de adjuntos no responde, igual puede enviar su mensaje.
 useEffect(()=>{callbacks.current.onBusy(active||mutating||items.length>0);},[active,mutating,items.length]);
 async function confirm(attachment:Attachment){
  const live=await mediaManifest(journey);if(live.archivos.some(f=>f.id===attachment.id)){if(alive.current){setManifest(live);callbacks.current.onChange(live.archivos);}return;}
  const wanted=[...live.archivos.map(f=>f.id),attachment.id];let next:Manifest;
  try{next=await commitMedia(journey,wanted,live.revision);}catch(e){const check=await mediaManifest(journey);if(!check.archivos.some(f=>f.id===attachment.id))throw e;next=check;}
  if(alive.current){setManifest(next);callbacks.current.onChange(next.archivos);}
 }
 async function start(item:Item){
  if(!policy||running.current||control.disabled)return;running.current=true;current.current=item;const abort=new AbortController();controller.current=abort;setActive(true);setError('');
  const change=(data:Partial<Item>)=>{if(alive.current)setItems(old=>old.map(i=>i.key===item.key?{...i,...data}:i));};
  try{
   if(!item.file)throw new Error();
   if(item.stage==='RECHAZADO'&&item.id)await cancelMedia(journey,item.id);
   const attachment=await uploadMedia(journey,item.file,policy,abort.signal,(p:UploadProgress)=>{change({stage:p.fase,bytes:p.bytes,id:p.id??item.id,message:undefined});if(p.id)current.current={...item,id:p.id};});
   if(abort.signal.aborted)throw new DOMException('Pausado','AbortError');change({stage:'CONFIRMANDO'});await confirm(attachment);if(alive.current){setItems(old=>old.filter(i=>i.key!==item.key));setNotice('Archivo preparado para enviar: '+attachment.nombre);}
  }catch(e){if(alive.current)change({stage:abort.signal.aborted||!(e instanceof ApiError)||[429,503].includes(e.status)?'PAUSADO':'RECHAZADO',message:abort.signal.aborted?'Puedes reanudar esta carga.':explanation(e),id:current.current?.id??item.id});}
  finally{running.current=false;current.current=null;controller.current=null;if(alive.current)setActive(false);}
 }
 useEffect(()=>{if(active||running.current||!policy)return;const next=items.find(i=>i.stage==='EN_COLA'&&i.file);if(next)void start(next);});
 function choose(files:File[]){
  if(!policy)return;setError('');const pending=itemsRef.current;const confirmed=manifest?.archivos||control.files;
  const restored=(file:File)=>pending.find(i=>!i.file&&i.name===file.name&&i.size===file.size&&['PAUSADO','RECHAZADO'].includes(i.stage));
  const fresh=files.filter(file=>!restored(file));
  if(confirmed.length+pending.length+fresh.length>policy.limites.cantidad){setError(`Puedes adjuntar hasta ${policy.limites.cantidad} archivos.`);return;}
  if(confirmed.reduce((s,f)=>s+f.tamanio,0)+pending.reduce((s,f)=>s+f.size,0)+fresh.reduce((s,f)=>s+f.size,0)>policy.limites.total){setError('El conjunto de archivos supera '+fileSize(policy.limites.total)+'.');return;}
  for(const file of files){const extension=file.name.split('.').at(-1)?.toLowerCase(),format=policy.formatos.find(f=>f.extension===extension);if(!format||!file.size||file.size>format.maximo){setError(`No podemos recibir ${file.name}. Revisa el formato y el tamaño permitido.`);return;}}
  setItems(old=>{const next=[...old];for(const file of files){const match=restored(file);if(match){const index=next.findIndex(i=>i.key===match.key);next[index]={...next[index],file,stage:'EN_COLA',message:undefined};}else next.push({key:'archivo-'+(++sequence.current),name:file.name,size:file.size,file,stage:'EN_COLA',bytes:0});}return next;});setNotice('Archivos añadidos a la cola.');
 }
 async function remove(file:Attachment){if(mutating)return;setMutating(true);setError('');try{const current=await mediaManifest(journey);const next=await commitMedia(journey,current.archivos.filter(f=>f.id!==file.id).map(f=>f.id),current.revision);if(alive.current){setManifest(next);callbacks.current.onChange(next.archivos);setNotice('Archivo retirado: '+file.nombre);}}catch(e){setError(explanation(e));}finally{setMutating(false);}}
 async function discard(item:Item){if(current.current?.key===item.key)controller.current?.abort();try{const uploadId=current.current?.key===item.key?current.current.id:item.id;if(uploadId)await cancelMedia(journey,uploadId);if(alive.current)setItems(old=>old.filter(i=>i.key!==item.key));}catch(e){setError(explanation(e));}}
 async function useReady(item:Item){if(mutating)return;setMutating(true);try{const ready=(await pendingMedia(journey)).find(f=>f.id===item.id);if(!ready?.archivo)throw new Error();await confirm(ready.archivo);setItems(old=>old.filter(i=>i.key!==item.key));}catch(e){setError(explanation(e));}finally{setMutating(false);}}
 function onSelect(event:ChangeEvent<HTMLInputElement>){choose(Array.from(event.target.files||[]));event.target.value='';}
 const files=manifest?.archivos||control.files;
 const cancelable=(item:Item)=>['PREPARANDO','CARGANDO','ANALIZANDO'].includes(item.stage),reintentable=(item:Item)=>['PAUSADO','RECHAZADO'].includes(item.stage)&&!!item.file;
 return <section className="media-panel" aria-labelledby={id+'-title'} id={id}>
  <p className="etiqueta" id={id+'-title'}>Fotos, documentos, audio o video<Opcional/></p>
  {policy?<>
   <p className="ayuda" id={id+'-limits'}>Agrega solo lo necesario para comprender tu comunicación. Hasta {policy.limites.cantidad} archivos, {fileSize(policy.limites.total)} en total.</p>
   <div className="zona-archivos" data-sobre={sobre||undefined} onDragOver={event=>{event.preventDefault();setSobre(true);}} onDragLeave={()=>setSobre(false)} onDrop={event=>{event.preventDefault();setSobre(false);if(!control.disabled)choose(Array.from(event.dataTransfer.files));}}>
    <input ref={input} className="zona-entrada" type="file" id={id+'-input'} multiple accept={policy.formatos.map(f=>'.'+f.extension).join(',')} aria-label="Elegir archivos para adjuntar" aria-describedby={id+'-limits'} disabled={control.disabled} onChange={onSelect}/>
    <span className="boton boton-secundario boton-chico" aria-hidden="true"><Icono nombre="adjuntar"/>Elegir archivos</span><small>Puedes seguir escribiendo mientras se cargan.</small>
   </div>
   <details className="desplegable sin-borde"><summary><Icono nombre="mas"/>Formatos y tamaños admitidos</summary><div className="ayuda"><p>Imágenes {fileSize(policy.limites.imagen)}, documentos {fileSize(policy.limites.documento)}, audio {fileSize(policy.limites.audio)}, video {fileSize(policy.limites.video)}. Formatos: {policy.formatos.map(f=>f.extension.toUpperCase()).join(', ')}.</p><p>Los documentos con macros, contenido activo, objetos incrustados o enlaces externos no se aceptan. Excel debe contener valores sin fórmulas ni conexiones. Video de hasta tres minutos, audio de hasta treinta minutos; la reproducción depende del formato de tu navegador.</p><p>DOC, HEIC y HEIF aún no están habilitados. Puedes convertirlos en tu dispositivo a un formato admitido.</p></div></details>
  </>:!error&&<p className="ayuda" role="status">Estamos comprobando los límites de los adjuntos…</p>}
  {error&&<><MensajeError alerta id={id+'-error'}>{error}</MensajeError><button type="button" className="boton boton-texto" onClick={()=>setReload(n=>n+1)}>Actualizar lista</button></>}
  <p className="solo-lectores" role="status" aria-live="polite">{notice}</p>
  {files.length>0&&<ul className="archivos" aria-label="Archivos confirmados">{files.map(file=><li key={file.id}><Icono nombre="hoja"/><div><strong>{file.nombre}</strong><small>{fileSize(file.tamanio)} · Preparado para el envío</small></div><div className="acciones"><button type="button" className="boton boton-texto" aria-label={"Ver archivo "+file.nombre} onClick={()=>setPreview(file)}>Ver</button><button type="button" className="boton boton-texto" disabled={control.disabled||mutating} aria-label={"Quitar "+file.nombre} onClick={()=>{void remove(file);}}>Quitar</button></div></li>)}</ul>}
  {items.length>0&&<><ul className="archivos" aria-label="Archivos pendientes">{items.map(item=><li key={item.key}><Icono nombre={item.stage==='RECHAZADO'?'alerta':'hoja'}/><div><strong>{item.name}</strong><small>{fileSize(item.size)} · {labels[item.stage]}</small>{item.message&&<p className={item.stage==='RECHAZADO'?'error':'ayuda'}>{item.message}</p>}</div>
    <div className="acciones">{cancelable(item)&&<button type="button" className="boton boton-texto" aria-label={"Pausar "+item.name} onClick={()=>controller.current?.abort()}>Pausar</button>}{reintentable(item)&&<button type="button" className="boton boton-texto" aria-label={"Reintentar "+item.name} disabled={active} onClick={()=>{void start(item);}}>Reintentar</button>}{item.stage==='LISTO'&&<button type="button" className="boton boton-texto" onClick={()=>{void useReady(item);}}>Añadir al formulario</button>}<button type="button" className="boton boton-texto" disabled={item.stage==='CONFIRMANDO'} aria-label={"Cancelar "+item.name} onClick={()=>{void discard(item);}}>Cancelar</button></div>
    {['CARGANDO','PREPARANDO','ANALIZANDO','CONFIRMANDO'].includes(item.stage)&&<progress aria-label={'Progreso de '+item.name} max={item.size} value={item.stage==='CARGANDO'?item.bytes:item.stage==='PREPARANDO'?0:item.size}/>}</li>)}</ul>
   <p className="ayuda">Los archivos pendientes todavía no son parte de tu comunicación: espera, reintenta o quítalos antes de revisar. Tus otras respuestas se conservan.</p></>}
  {preview&&<MediaPreview journey={journey} file={preview} onClose={()=>setPreview(null)}/>}
 </section>;
}
