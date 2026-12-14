import type { Ctx } from '../middleware/auth.js';

/** Canal de uma ação sobre o agendamento: portal do paciente, bot do WhatsApp, rotina do sistema ou equipe. */
export type Canal = 'recepcao' | 'whatsapp' | 'portal' | 'sistema';
export function canalDe(ctx: Ctx): Canal {
  if ((ctx.role as string) === 'paciente') return 'portal';
  if (ctx.isBot) return 'whatsapp';
  if (ctx.origin === 'sistema') return 'sistema';
  return 'recepcao';
}
/** Canais em que o próprio paciente age sozinho. */
export const AUTOMATICOS: Canal[] = ['whatsapp', 'portal'];
