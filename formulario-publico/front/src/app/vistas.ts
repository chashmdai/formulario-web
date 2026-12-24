import { lazy } from 'react';

/** Código por vista. La portada lo adelanta cuando hay intención o el navegador está libre. */
const cargar = {
  nna: () => import('../formulario/NnaPage'),
  adulto: () => import('../formulario/AdultPage'),
  antecedentes: () => import('../antecedentes/AntecedentesPage'),
  provisional: () => import('../provisional/Provisional'),
  certificacion: () => import('../certificacion/CertificationPage'),
};
export const precargar = (vista: 'nna' | 'adulto') => { void cargar[vista]().catch(() => { /* Se reintenta al abrir la vista. */ }); };
export const NnaPage = lazy(cargar.nna);
export const AdultPage = lazy(cargar.adulto);
export const AntecedentesPage = lazy(cargar.antecedentes);
export const Provisional = lazy(cargar.provisional);
export const CertificationPage = lazy(cargar.certificacion);
