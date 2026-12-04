import type { Ctx, Env, User } from './env';
import { llamarApi, type Exec } from './mcpPuente';

// Configuración desde Claude, solo para mirar (plan «todo el Hub desde Claude», 04/12/2026): cómo vienen las integraciones
// (ClickUp, Finnegans, remitos), Gmail, el calendario, el agente de facturación, los remitos de Recorridos y los usuarios.
// Solo administradores, como la pantalla de Configuración. Cambiar la configuración, los tokens, los avisos a otros
// sistemas (tienen secretos) e importar o exportar quedan en pantalla.

interface Tool {
  name: string; description: string; inputSchema: Record<string, unknown>; readOnly?: boolean; ver?: (u: User) => boolean;
  run: (args: Record<string, any>, ctx: Ctx, env: Env, base: string, exec?: Exec) => Promise<unknown>;
}

const RUTAS: Record<string, string> = {
  integraciones: '/integrations/pedidos',
  gmail: '/gmail',
  calendario: '/calendar',
  facturacion: '/facturacion/config',
  recorridos: '/recorridos/config',
  usuarios: '/users',
};

export const CONFIGURACION_TOOLS: Tool[] = [
  {
    name: 'configuracion',
    description: 'Mirar la Configuración del Hub (administradores): integraciones (ClickUp, Finnegans y lectura de remitos: si andan, última corrida, '
      + 'pendientes), gmail (qué bandejas se leen y cómo vienen), calendario, facturacion (el agente de facturación), recorridos (remitos) o usuarios '
      + '(con su perfil). Con usuario_id, cuánto tiene a su nombre (antes de darlo de baja). Para cambiar algo, desde la pantalla.',
    readOnly: true,
    ver: (u) => u.role === 'admin',
    inputSchema: { type: 'object', properties: { que: { type: 'string', enum: Object.keys(RUTAS) }, usuario_id: { type: 'number' } } },
    run: (a, ctx, env, _b, exec) => a.usuario_id
      ? llamarApi(env, ctx, exec, 'GET', `/users/${Number(a.usuario_id)}/uso`)
      : llamarApi(env, ctx, exec, 'GET', RUTAS[String(a.que)] ?? RUTAS.integraciones),
  },
];
