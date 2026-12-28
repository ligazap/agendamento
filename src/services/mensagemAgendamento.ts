/** Mensagem do agendamento para o paciente no WhatsApp (ADR-679): o texto muda com a situação; só o agendamento ativo leva chegada, documentos e preparo. */
import { fmtLocal, weekdayLocal } from '../lib/format.js';
import { linhaMensagem } from './documentosExigidos.js';

const FRASE: Record<string, string> = {
  agendado: '✅ Seu agendamento está marcado.', confirmado: '✅ Sua presença está confirmada.', em_atendimento: 'Seu atendimento está em andamento.',
  realizado: 'Seu atendimento foi concluído.', faltou: 'Registramos a sua ausência neste atendimento.',
  cancelado: '❌ Seu agendamento foi cancelado.', reagendado: '🔄 Este agendamento foi remarcado para outro horário.',
};
const hora = (d: Date, tz: string) => d.toLocaleTimeString('pt-BR', { timeZone: tz, hour: '2-digit', minute: '2-digit' });

export function montarMensagem(a: any, preparo: any, fin: any, o: { tz: string; hospital: string; endereco?: unknown; telefone?: unknown; portal: string | null }): string {
  const ativo = ['agendado', 'confirmado'].includes(a.status), inicio = new Date(a.start_at);
  const nome = String(a.patient_name ?? '').trim().split(/\s+/)[0];
  const dia = weekdayLocal(inicio, o.tz), [data] = fmtLocal(inicio, o.tz).split(' ');
  const remarcado = a.status === 'agendado' && a.inicio_anterior ? new Date(a.inicio_anterior) : null;   // o novo agendamento de uma remarcação
  const frase = remarcado ? '🔄 Seu agendamento foi remarcado.' : FRASE[a.status] ?? 'Veja os dados do seu agendamento.';
  const l = [`🏥 *${o.hospital}*`, `Olá${nome ? `, ${nome}` : ''}! ${frase}`, '',
    `📌 *${a.proc_name}*`, `📅 ${dia[0].toUpperCase()}${dia.slice(1)}, ${data}, às *${hora(inicio, o.tz)}*`];
  if (remarcado && +remarcado !== +inicio) l.push(`↩️ Antes: ${fmtLocal(remarcado, o.tz).split(' ')[0]}, às ${hora(remarcado, o.tz)}`);
  if (ativo && !a.teleconsulta) {
    const min = a.chegada_min ?? 15;
    l.push(`⏰ Chegue às ${hora(new Date(inicio.getTime() - min * 60_000), o.tz)} (${min} min antes${a.chegada_motivo ? `: ${a.chegada_motivo}` : ''})`);
  }
  if (a.prof_name) l.push(`🧑‍⚕️ ${a.prof_name}`);
  if (a.teleconsulta) l.push('💻 Teleconsulta: entre pelo link da sala de vídeo que enviamos por aqui');
  else {
    l.push(`📍 ${a.room_name}${a.room_floor ? ` – ${/\d/.test(a.room_floor) ? `${a.room_floor} andar` : a.room_floor}` : ''}${a.chair_code ? ` – ${a.chair_code}` : ''}`);
    if (ativo && typeof o.endereco === 'string' && o.endereco.trim()) l.push(`🗺️ ${o.endereco.trim()}`);
  }
  l.push(`🔖 Protocolo: *${a.protocol}*`);
  if (ativo) {
    const av: string[] = [];
    if (!a.teleconsulta) av.push(`🆔 Leve documento com foto${fin?.insurer_name ? ' e a carteirinha do convênio' : ''}.`);
    const docs = linhaMensagem(a.documentos);
    if (docs) av.push(docs);
    if (fin?.status === 'pendente_autorizacao') av.push('📝 Aguardando autorização do convênio. Avisaremos quando a guia for liberada.');
    if (fin?.status === 'particular_pendente') av.push('💳 Atendimento particular: pagamento na recepção.');
    if (a.pharma_validation_status === 'pendente') av.push('💊 Sua prescrição passará pela validação da farmácia antes da sessão.');
    if (av.length) l.push('', ...av);
    if (preparo) l.push('', preparo.texto_whatsapp);
  }
  if (o.portal) l.push('', '🔐 *Portal do paciente*', ativo ? 'Confirme ou cancele, veja o preparo e acompanhe seus laudos:' : 'Veja seus agendamentos e acompanhe seus laudos:', o.portal,
    'O acesso pede a sua data de nascimento. O link é pessoal: não repasse.');
  if (ativo) l.push('', `Precisa remarcar? Avise a recepção com antecedência${typeof o.telefone === 'string' && o.telefone.trim() ? `, pelo telefone ${o.telefone.trim()}` : ''}.`);
  return l.join('\n');
}
