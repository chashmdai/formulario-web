import { useCallback, useRef, useState } from 'react';
import { ApiError } from '../api';
import { getSubmission, submitCapture } from './submission';
import type { CompleteCapture, SubmissionState } from './submission';

const NO_CONFIRMADO = 'No pudimos confirmar la recepción. Comprueba el estado o reintenta el mismo envío para evitar duplicados.';
/**
 * Envío único y verificable. La primera captura fija clave de idempotencia y contenido: cualquier reintento repite
 * exactamente lo mismo, y desde ese momento ya no se puede editar hasta saber si se recibió.
 */
export function useEnvio(recorrido: string | null, disponible: boolean, { onDerivado }: { onDerivado?: (error: unknown) => boolean } = {}) {
  const [comprobante, setComprobante] = useState<SubmissionState | null>(null), [ocupado, setOcupado] = useState(false), [error, setError] = useState(''), [retenido, setRetenido] = useState(false);
  const intento = useRef<{ key: string; body: CompleteCapture } | null>(null), enCurso = useRef(false), recibido = useRef<SubmissionState | null>(null);
  recibido.current = comprobante;
  async function enviar(captura: CompleteCapture, impedimento = '') {
    if (!recorrido || enCurso.current) return;
    if (!disponible) { setError('La recepción está temporalmente cerrada. Vuelve a intentarlo más tarde.'); return; }
    if (!intento.current && impedimento) { setError(impedimento); return; }
    intento.current ??= { key: crypto.randomUUID(), body: captura };
    enCurso.current = true; setOcupado(true); setRetenido(true); setError('');
    try { setComprobante(await submitCapture(recorrido, intento.current.key, intento.current.body)); }
    catch (e) { if (!onDerivado?.(e)) setError(e instanceof ApiError && e.status === 401 ? 'Tu sesión terminó. No podemos confirmar la recepción desde esta sesión.' : NO_CONFIRMADO); }
    finally { enCurso.current = false; setOcupado(false); }
  }
  const comprobar = useCallback(async () => {
    const id = recibido.current?.id || intento.current?.key;
    if (!id || enCurso.current) return;
    enCurso.current = true; setOcupado(true);
    try { setComprobante(await getSubmission(id)); setError(''); }
    catch {
      setError(recibido.current ? 'No pudimos actualizar el estado. Volveremos a intentarlo automáticamente. Conserva tu referencia de recepción; no necesitas enviar nuevamente tu comunicación.'
        : 'No pudimos recuperar una recepción confirmada. Puedes reintentar el mismo envío.');
    } finally { enCurso.current = false; setOcupado(false); }
  }, []);
  return { comprobante, restaurar: setComprobante, ocupado, error, retenido, enviar, comprobar, limpiarError: useCallback(() => setError(''), []) };
}
