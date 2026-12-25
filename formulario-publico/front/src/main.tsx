// Primero la base: las hojas de cada vista se apoyan en ella y la ajustan.
import './estilos/base.css';
import { StrictMode } from 'react';
import { createRoot, hydrateRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { Aplicacion } from './app/Aplicacion';
import { esperaIngreso } from './app/ingreso';
import { aplicarPreferencias } from './app/preferencias';
import { interpretar } from './app/rutas';
import { alSalir } from './app/salida';

aplicarPreferencias();
const raiz = document.getElementById('root')!, { vista } = interpretar(window.location.pathname, window.location.search);
const aplicacion = <StrictMode><Aplicacion /></StrictMode>;
// La portada llega ya dibujada en el HTML; las demás vistas reemplazan ese contenido.
const portada = raiz.childElementCount > 0 && (vista === 'raiz' || vista === 'inicio') && !esperaIngreso();
let montada: Root;
if (portada) montada = hydrateRoot(raiz, aplicacion); else { raiz.replaceChildren(); montada = createRoot(raiz); montada.render(aplicacion); }
alSalir(() => montada.unmount());
// Desde aquí «Salir rápido» lo atiende la aplicación; hasta entonces, `arranque.js`.
document.documentElement.dataset.lista = '';
delete document.documentElement.dataset.ruta;
