import './estilos/base.css';
import { renderToString } from 'react-dom/server';
import { Aplicacion } from './app/Aplicacion';

/** HTML de la portada, generado al compilar: es lo primero que se ve, antes de que llegue el código. */
export const portada = () => renderToString(<Aplicacion />);
