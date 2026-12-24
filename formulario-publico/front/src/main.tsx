// Primero la base: las hojas de cada vista se apoyan en ella y la ajustan.
import './estilos/base.css';
import { StrictMode } from 'react';
import { createRoot, hydrateRoot } from 'react-dom/client';
import { Aplicacion } from './app/Aplicacion';
import { esperaIngreso } from './app/ingreso';
import { aplicarPreferencias } from './app/preferencias';
import { interpretar } from './app/rutas';

aplicarPreferencias();
const raiz = document.getElementById('root')!, { vista } = interpretar(window.location.pathname, window.location.search);
const aplicacion = <StrictMode><Aplicacion /></StrictMode>;
// La portada llega ya dibujada en el HTML; las demás vistas reemplazan ese contenido.
const portada = raiz.childElementCount > 0 && (vista === 'raiz' || vista === 'inicio') && !esperaIngreso();
if (portada) hydrateRoot(raiz, aplicacion); else { raiz.replaceChildren(); createRoot(raiz).render(aplicacion); }
delete document.documentElement.dataset.ruta;
