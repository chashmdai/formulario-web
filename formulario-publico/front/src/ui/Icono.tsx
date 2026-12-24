const TRAZOS = {
  flecha: 'M4 12h15m-6-6 6 6-6 6',
  volver: 'M20 12H5m6 6-6-6 6-6',
  bien: 'm4.5 12.5 5 5 10-11',
  cerrar: 'M5.5 5.5l13 13m0-13-13 13',
  mas: 'M12 5v14M5 12h14',
  alerta: 'M12 8.5v5m0 3.3v.1M10.4 3.9 2.6 17.6a1.9 1.9 0 0 0 1.6 2.9h15.6a1.9 1.9 0 0 0 1.6-2.9L13.600 3.900a1.900 1.900 0 0 0-3.200 0Z',
  info: 'M12 11.500v5M12 7.800v.1M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z',
  candado: 'M8 10.500V7.200a4 4 0 0 1 8 0v3.300M6.500 10.500h11A1.500 1.500 0 0 1 19 12v7a1.500 1.500 0 0 1-1.500 1.500h-11A1.500 1.500 0 0 1 5 19v-7a1.500 1.500 0 0 1 1.500-1.500Z',
  hoja: 'M14 3v5.500h5.500M8.500 13h7M8.500 17h5M14.200 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10.500a2 2 0 0 0 2-2V8.300L14.200 3Z',
  adjuntar: 'M12 16V4.500m-5 5 5-5 5 5M4.500 15.500v3a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-3',
  descargar: 'M12 4v11.500m-5-5 5 5 5-5M4.500 16v2.500a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2V16',
  telefono: 'M6.200 3.500h2.600l1.600 4.300-2 1.500a12 12 0 0 0 6.300 6.300l1.500-2 4.300 1.600v2.600a2.200 2.200 0 0 1-2.400 2.200A16.500 16.500 0 0 1 4 5.900a2.200 2.200 0 0 1 2.200-2.400Z',
  correo: 'M4.500 5.500h15A1.500 1.500 0 0 1 21 7v10a1.500 1.500 0 0 1-1.500 1.500h-15A1.500 1.500 0 0 1 3 17V7a1.500 1.500 0 0 1 1.500-1.500Zm-1 2 8.500 6 8.500-6',
  arroba: 'M15.500 12a3.500 3.500 0 1 1-7 0 3.500 3.500 0 0 1 7 0Zm0 0v1.300a2.600 2.600 0 0 0 5.200 0V12a8.700 8.700 0 1 0-3.600 7',
  resguardo: 'M12 3.500 5 6v5.500c0 4.300 2.900 7.500 7 9 4.100-1.500 7-4.700 7-9V6l-7-2.500Zm-3 5.700 6 5.600m0-5.600-6 5.600',
  persona: 'M16 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM4.500 20.500a7.500 7.500 0 0 1 15 0',
  abajo: 'm6 9.500 6 6 6-6',
} as const;
export type NombreIcono = keyof typeof TRAZOS;
/** Iconografía propia: un solo trazo de extremos redondos, decorativa por definición (el texto siempre la acompaña). */
export function Icono({ nombre, className = '' }: { nombre: NombreIcono; className?: string }) {
  return <svg className={`icono ${className}`.trim()} viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d={TRAZOS[nombre]} /></svg>;
}
