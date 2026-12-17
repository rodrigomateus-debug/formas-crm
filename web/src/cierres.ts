// Compartido por la pantalla y el conector. «Lead calificado» y «Pedido completo» también pueden tener is_won.
export const esGanada = (s?: { is_closed: number; is_won: number; label: string } | null) =>
  !!s?.is_closed && !!s?.is_won && /ganad/i.test(s.label);

export const conSteamboat = (email?: string | null) => email?.toLowerCase() === 'emilia.formosa@formaspublicitarias.com';

export interface CierrePendiente {
  reserva: string;
  nombre: string;
  monto: number | null;
  moneda: string;
}
