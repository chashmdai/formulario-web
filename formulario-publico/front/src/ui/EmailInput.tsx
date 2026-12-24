import { useState } from 'react';
import type { InputHTMLAttributes } from 'react';
import { cleanEmail, validEmail } from '../formulario/contacts';
import { MensajeError } from './Campo';

type Props = Pick<InputHTMLAttributes<HTMLInputElement>, 'name' | 'required' | 'disabled' | 'aria-invalid' | 'aria-describedby'> & { id: string; value: string; onValueChange: (value: string) => void };
export function EmailInput({ id, value, onValueChange, ...props }: Props) {
  const [feedback, setFeedback] = useState('');
  return <>
    <input {...props} id={id} type="email" autoComplete="email" inputMode="email" autoCapitalize="none" spellCheck={false} maxLength={254} placeholder="nombre@ejemplo.cl" value={value} aria-invalid={!!feedback || props['aria-invalid']}
      aria-describedby={[props['aria-describedby'], feedback ? id + '-format-error' : ''].filter(Boolean).join(' ') || undefined}
      onChange={event => { setFeedback(''); onValueChange(event.target.value); }}
      onBlur={event => { const next = cleanEmail(event.target.value); if (next !== value) onValueChange(next); setFeedback(next && !validEmail(next) ? 'Revisa el formato del correo electrónico.' : ''); }} />
    <MensajeError alerta id={id + '-format-error'}>{feedback}</MensajeError>
  </>;
}
