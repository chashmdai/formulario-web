import { Icono } from '../ui/Icono';
import './aviso.css';

/** Texto institucional versionado (aviso adulto): cambiar una palabra exige una nueva versión aprobada del aviso. */
export function TextoAviso() {
  return <div className="aviso-texto">
    <p className="aviso-destacado"><Icono nombre="candado" /><span><strong>Tu información se utilizará para gestionar tu comunicación</strong> La Defensoría de la Niñez es responsable de los datos que recibe en el ejercicio de sus funciones legales.</span></p>
    <h3>¿Para qué se utilizan?</h3>
    <p>Si decides utilizar este formulario, la Defensoría podrá recopilar y tratar los datos que proporciones, incluidos antecedentes de niños, niñas o adolescentes cuando sean necesarios, para <strong>recibir, registrar, evaluar, clasificar, derivar, gestionar, hacer seguimiento y responder</strong> tu comunicación en el marco de sus competencias legales.</p>
    <h3>¿Cómo se resguardan?</h3>
    <p>Solo se solicitarán los datos necesarios para atender lo comunicado. Cuando corresponda, la institución podrá verificar antecedentes mediante los servicios de interoperabilidad habilitados y comunicarlos a organismos competentes para una finalidad legal específica, bajo las reglas aplicables de confidencialidad y seguridad. La información no debe usarse para fines ajenos a la gestión informada.</p>
    <p>Podrás solicitar información sobre el tratamiento y ejercer los derechos que te reconozca la legislación vigente a través de los canales oficiales de la Defensoría. La conservación de datos deberá ajustarse a los plazos y obligaciones legales aplicables.</p>
    <p className="aviso-legal">Fundamento: Ley N.° 21.067 y Ley N.° 19.628. La Ley N.° 21.719 refuerza el régimen de protección de datos desde el <strong>1 de diciembre de 2026</strong>; en particular, regula el tratamiento que realizan los organismos públicos en sus funciones legales. <a href="https://www.bcn.cl/leychile/navegar?idNorma=1209272" rel="noopener noreferrer" target="_blank">Consultar la Ley 21.719{' '}<span className="solo-lectores">(se abre en otra pestaña)</span></a></p>
  </div>;
}

export type Decision = 'yes' | 'no' | null;
/** Elección del canal: vive en memoria y no acredita identidad. */
export function DecisionCanal({ decision, onDecision, disabled = false }: { decision: Decision; onDecision: (valor: 'yes' | 'no') => void; disabled?: boolean }) {
  const opcion = (valor: 'yes' | 'no', titulo: string, detalle: string) => <label className="opcion">
    <input name="privacy-decision" type="radio" value={valor} checked={decision === valor} onChange={() => onDecision(valor)} />
    <span><strong>{titulo}</strong><small>{detalle}</small></span>
  </label>;
  return <>
    <fieldset className="opciones" disabled={disabled} aria-describedby="privacy-explicacion">
      <legend>¿Quieres continuar mediante este formulario digital?</legend>
      <div className="opciones-lista">
        {opcion('yes', 'Acepto', 'He leído este aviso y elijo continuar por este medio.')}
        {opcion('no', 'No acepto', 'Prefiero conocer otros canales de atención de la Defensoría.')}
      </div>
    </fieldset>
    <p className="ayuda" id="privacy-explicacion">Esta elección corresponde al uso del canal digital. <strong>No reemplaza las bases legales</strong> para el tratamiento de datos de un organismo público, ni implica una autorización para otros fines.</p>
  </>;
}
export function OtrosCanales() {
  return <section className="otros-canales" aria-labelledby="otros-canales-titulo">
    <h2 id="otros-canales-titulo">Otras formas de comunicarte</h2>
    <p>No tienes que utilizar este formulario para comunicarte con la Defensoría. Puedes recurrir a sus canales oficiales:</p>
    <ul>
      <li><a href="tel:+56224979602"><strong>Atención de usuarios</strong><span className="telefono">+56 2 2497 9602</span></a></li>
      <li><a href="tel:+56224979600"><strong>Mesa central</strong><span className="telefono">+56 2 2497 9600</span></a></li>
      <li><a href="https://www.defensorianinez.cl/home-nna/oficinas-regionales-ninos/" rel="noopener noreferrer" target="_blank"><strong>Oficinas regionales</strong><span>Direcciones, teléfonos y contactos de cada sede{' '}<span className="solo-lectores">(se abre en otra pestaña)</span></span></a></li>
    </ul>
  </section>;
}
