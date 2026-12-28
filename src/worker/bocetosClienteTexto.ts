// Lo que dice el mail con los bocetos al cliente (bocetosCliente.ts). Lo usan el servidor y la ventana, que lo rearma mientras nadie
// lo haya cambiado a mano. Sin nombres de productos: los de Finnegans no son para el cliente, y abajo va cada uno con su imagen.
export function textoParaCliente(x: { cliente: string; firma: string; cuantos: number; aprobar: boolean; corregidos: boolean; pedido: boolean }) {
  const uno = x.cuantos === 1, corr = x.corregidos ? (uno ? ' corregido' : ' corregidos') : '';
  const paso = `Te paso ${uno ? 'el boceto' : 'los bocetos'}${corr} de tu ${x.pedido ? 'pedido' : 'proyecto'}.`;
  const pregunta = !x.aprobar ? 'Cualquier cosa, contestame este mail.'
    : `¿Nos confirmás si ${uno ? 'está bien así lo mandamos' : 'están bien así los mandamos'} a producir? Si querés cambiar algo, contestame este mail y ${uno ? 'lo' : 'los'} ajustamos.`;
  return `Hola${x.cliente ? `, ${x.cliente}` : ''}:\n${paso} ${pregunta}\n¡Gracias!${x.firma ? `\n\n${x.firma}` : ''}`;
}
