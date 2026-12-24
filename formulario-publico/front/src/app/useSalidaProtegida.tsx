import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { getSession } from '../api';
import { Dialogo } from '../ui/Dialogo';
import { retenerSalida } from './rutas';
import { permitirSalida, salidaPermitida } from './salida';

/**
 * Protege lo escrito y no enviado: pregunta antes de volver a la portada (también con «Atrás») y advierte al cerrar
 * o recargar. No guarda borradores: lo escrito vive solo en esta página.
 */
export function useSalidaProtegida(activa: boolean): ReactNode {
  const [continuar, setContinuar] = useState<(() => void) | null>(null);
  useEffect(() => {
    permitirSalida(false);
    if (!activa) return;
    retenerSalida(seguir => { setContinuar(() => seguir); return true; });
    const alCerrar = (evento: BeforeUnloadEvent) => { if (salidaPermitida()) return; evento.preventDefault(); evento.returnValue = ''; };
    window.addEventListener('beforeunload', alCerrar);
    return () => { retenerSalida(null); window.removeEventListener('beforeunload', alCerrar); };
  }, [activa]);
  if (!continuar) return null;
  const quedarse = () => setContinuar(null);
  return <Dialogo titulo="¿Quieres volver al inicio?" cerrar="Cerrar y seguir completando" onCerrar={quedarse} acciones={<>
    <button type="button" className="boton boton-secundario" onClick={() => { setContinuar(null); continuar(); }}>Volver al inicio</button>
    <button type="button" className="boton boton-principal" onClick={quedarse} autoFocus>Seguir completando</button>
  </>}><p>Aún no has enviado tu comunicación. Si sales ahora, lo que escribiste se perderá.</p></Dialogo>;
}

const INTERVALO_MS = 4 * 60 * 1000;
/**
 * La sesión vence a los 20 minutos sin solicitudes, aunque la persona siga escribiendo un relato largo. Mientras hay
 * actividad real en la página se consulta la sesión cada tanto, para que el plazo mida inactividad de verdad.
 */
export function useSesionViva(activa: boolean) {
  const ultimo = useRef(0);
  useEffect(() => {
    if (!activa) return;
    ultimo.current = Date.now();
    const actividad = () => {
      if (Date.now() - ultimo.current < INTERVALO_MS) return;
      ultimo.current = Date.now(); void getSession().catch(() => { /* Se comprobará al guardar o enviar. */ });
    };
    document.addEventListener('input', actividad); document.addEventListener('pointerdown', actividad);
    return () => { document.removeEventListener('input', actividad); document.removeEventListener('pointerdown', actividad); };
  }, [activa]);
}
