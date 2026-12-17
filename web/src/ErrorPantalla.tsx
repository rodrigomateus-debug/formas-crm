import { Component, type ErrorInfo, type ReactNode } from 'react';
import { avisarError } from './errores';

// Si una pantalla se rompe al dibujarse, en vez de quedar en blanco se ve este aviso con «Recargar», y el error queda
// anotado en Salud del Hub (errores.ts). Pedido de Rodrigo del 17/12/2026.
export class ErrorPantalla extends Component<{ children: ReactNode }, { roto: boolean }> {
  state = { roto: false };
  static getDerivedStateFromError() { return { roto: true }; }
  componentDidCatch(error: Error, info: ErrorInfo) { avisarError(error, info.componentStack ?? undefined); }
  render() {
    if (!this.state.roto) return this.props.children;
    return (
      <div className="content" role="alert" style={{ maxWidth: 520, margin: '15vh auto', textAlign: 'center' }}>
        <h1>Algo falló en esta pantalla</h1>
        <p className="muted">Ya quedó anotado para arreglarlo. Recargá para seguir.</p>
        <button type="button" className="btn primary" onClick={() => window.location.reload()}>Recargar</button>
      </div>
    );
  }
}
