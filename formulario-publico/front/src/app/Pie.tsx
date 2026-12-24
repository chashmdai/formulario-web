export function Pie({ nota = 'Tu información se utiliza para gestionar tu comunicación.' }: { nota?: string }) {
  return <footer className="pie"><div className="ancho pie-fila">
    <div><strong>Plataforma Digital de Comunicaciones</strong><p>Defensoría de la Niñez. {nota}</p></div>
    <ul aria-label="Otros canales de la Defensoría">
      <li><a href="tel:+56224979602">Atención de usuarios <span className="telefono">+56 2 2497 9602</span></a></li>
      <li><a href="https://www.defensorianinez.cl/home-nna/oficinas-regionales-ninos/" target="_blank" rel="noopener noreferrer">Oficinas regionales{' '}<span className="solo-lectores">(se abre en otra pestaña)</span></a></li>
    </ul>
  </div></footer>;
}
