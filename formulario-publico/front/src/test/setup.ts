import { afterEach, beforeEach } from 'vitest';
import { cleanup, configure } from '@testing-library/react';
import { forgetCsrf } from '../api';
import { salidaConfirmada } from '../app/cierre';
import { reiniciarRutas } from '../app/rutas';

// Las vistas se cargan a pedido: con varios procesos en paralelo, la primera puede tardar más de un segundo.
configure({ asyncUtilTimeout: 4000 });
// Las pruebas del PDF corren sin DOM.
if (typeof window !== 'undefined') {
  // jsdom no implementa el diálogo modal nativo ni el desplazamiento.
  HTMLDialogElement.prototype.showModal ??= function () { this.setAttribute('open', ''); };
  HTMLDialogElement.prototype.close ??= function () { this.removeAttribute('open'); };
  window.scrollTo = () => {};
  // Cada prueba parte como una página recién abierta: sin token CSRF en memoria, en la raíz y sin pasos anteriores.
  beforeEach(() => { salidaConfirmada(); forgetCsrf(); window.history.replaceState(null, '', '/'); reiniciarRutas(); });
}
afterEach(cleanup);
