/**
 * Respostas às ofertas pelo WhatsApp (ADR-208).
 *  - O paciente responde "1" (aceitar) ou "2" (recusar) à oferta que recebeu no WhatsApp: vaga da lista de espera em
 *    cascata (waitlist.slot_offered), vaga mais cedo (appointment.earlier_slot_offered) ou vaga de hoje do sobreaviso
 *    (standby.slot_available). O LigaZap guarda a oferta, reconhece a resposta na conversa e chama esta rota pelo conector.
 *  - Uma rota para os três tipos, sempre com o telefone da conversa (a oferta tem de ser do paciente desse número).
 *  - Nunca falha por regra de negócio: devolve o resultado (aceita, recusada, encerrada, indisponivel, nao_autorizado)
 *    e a mensagem pronta para o paciente. Erro só para falha técnica (o conector tenta de novo).
 *  - Idempotente: a mesma resposta repetida devolve o mesmo resultado (o conector pode reenviar).
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { AppError } from '../lib/errors.js';
import { findPatients } from './patients.js';
import * as cascata from './ofertaCascata.js';
import * as antecipacao from './antecipacao.js';
import * as sobreaviso from './sobreaviso.js';

export const responderSchema = z.object({
  tipo: z.enum(['lista_espera', 'antecipacao', 'sobreaviso']),
  id: z.string().uuid(),
  resposta: z.enum(['aceitar', 'recusar']),
  telefone: z.string().trim().min(8).max(30),
  slot_token: z.string().min(20).optional(),
}).strict().refine((b) => b.tipo !== 'sobreaviso' || b.resposta === 'recusar' || b.slot_token, { message: 'slot_token obrigatório', path: ['slot_token'] });
type Resposta = z.infer<typeof responderSchema>;

const ENCERRADA = new Set(['OFERTA_VENCIDA', 'OFERTA_RESPONDIDA', 'SOBREAVISO_ENCERRADO', 'SOBREAVISO_VENCIDO', 'SLOT_INDISPONIVEL', 'CONFLITO_HORARIO']);

const ESTADO: Record<Resposta['tipo'], string> = {
  lista_espera: `SELECT o.status, o.patient_id, a.protocol, a.start_at, pr.name AS proc FROM waitlist_offers o
                   JOIN slot_holds h ON h.id = o.hold_id JOIN procedures pr ON pr.id = h.procedure_id
                   LEFT JOIN appointments a ON a.id = o.appointment_id WHERE o.id = $1`,
  antecipacao: `SELECT o.status, x.patient_id, a.protocol, a.start_at, pr.name AS proc FROM early_offers o
                  JOIN appointments x ON x.id = o.appointment_id JOIN procedures pr ON pr.id = x.procedure_id
                  LEFT JOIN appointments a ON a.id = o.new_appointment_id WHERE o.id = $1`,
  sobreaviso: `SELECT CASE e.status WHEN 'agendado' THEN 'aceita' WHEN 'ativo' THEN 'ofertada' ELSE e.status END AS status, e.patient_id,
                      a.protocol, a.start_at, pr.name AS proc
                 FROM standby_entries e JOIN procedures pr ON pr.id = e.procedure_id LEFT JOIN appointments a ON a.id = e.appointment_id
                WHERE e.id = $1`,
};

export async function responder(db: Db, ctx: Ctx, b: Resposta) {
  const quando = (d: Date | string) => new Date(d).toLocaleString('pt-BR', { timeZone: ctx.timezone, day: '2-digit', month: '2-digit',
    hour: '2-digit', minute: '2-digit' }).replace(', ', ' às ');
  const fim = (resultado: string, mensagem: string, extra: Record<string, unknown> = {}) =>
    ({ tipo: b.tipo, id: b.id, resposta: b.resposta, resultado, ...extra, mensagem_whatsapp: mensagem });
  const aceitaMsg = (protocolo: string, inicio: Date | string, proc: string) => b.tipo === 'antecipacao'
    ? `✅ Pronto! A sua consulta de ${proc} passou para ${quando(inicio)}. Protocolo ${protocolo}. O horário antigo foi liberado.`
    : `✅ Pronto! A vaga é sua: ${proc} em ${quando(inicio)}. Protocolo ${protocolo}.${b.tipo === 'sobreaviso' ? ' Venha com antecedência.' : ''}`;
  const recusaMsg = { lista_espera: 'Tudo bem, a vaga vai para o próximo da fila. Você continua na lista de espera.',
    antecipacao: 'Tudo bem, você mantém o seu horário. Se abrir outra vaga mais cedo, avisamos.',
    sobreaviso: 'Tudo bem. Você continua de sobreaviso hoje: se abrir outra vaga, avisamos.' }[b.tipo];
  const encerradaMsg = 'Essa vaga não está mais disponível: o prazo para responder acabou ou outra pessoa ficou com ela. Se abrir outra, avisamos.';

  const { rows: [e] } = await db.query(ESTADO[b.tipo], [b.id]);
  if (!e) return fim('nao_encontrada', 'Não encontramos essa oferta. A recepção vai verificar e falar com você.');
  const doNumero = (await findPatients(db, { telefone: b.telefone })).some((p: any) => p.id === e.patient_id);
  if (!doNumero) return fim('nao_autorizado', 'Essa oferta não é para este número. A recepção vai verificar e falar com você.');
  // já respondida: a mesma resposta devolve o mesmo resultado
  if (e.status === 'aceita') return b.resposta === 'aceitar'
    ? fim('aceita', aceitaMsg(e.protocol, e.start_at, e.proc), { ja_respondida: true, agendamento: { protocolo: e.protocol, inicio: e.start_at } })
    : fim('encerrada', 'Você já tinha aceitado essa vaga. Para desmarcar, é só pedir aqui.', { ja_respondida: true });
  if (e.status === 'recusada' && b.resposta === 'recusar') return fim('recusada', recusaMsg, { ja_respondida: true });
  if (e.status !== 'ofertada') return fim('encerrada', encerradaMsg, { ja_respondida: e.status === 'recusada' });
  if (b.tipo === 'sobreaviso' && b.resposta === 'recusar') return fim('recusada', recusaMsg);

  await db.query('SAVEPOINT resposta_oferta');
  try {
    const dono = { telefone: b.telefone };
    let ag: { protocolo: string; inicio: string } | null = null;
    if (b.resposta === 'aceitar') {
      if (b.tipo === 'lista_espera') ag = (await cascata.aceitar(db, ctx, b.id, dono)).agendamento;
      else if (b.tipo === 'antecipacao') ag = (await antecipacao.aceitar(db, ctx, b.id, dono)).novo_agendamento;
      else ag = (await sobreaviso.aceitar(db, ctx, b.id, { ...dono, slot_token: b.slot_token!, aceita_particular: false })).agendamento;
    } else if (b.tipo === 'lista_espera') await cascata.recusar(db, ctx, b.id, dono);
    else await antecipacao.recusar(db, ctx, b.id, dono);
    await db.query('RELEASE SAVEPOINT resposta_oferta');
    return ag ? fim('aceita', aceitaMsg(ag.protocolo, ag.inicio, e.proc), { agendamento: { protocolo: ag.protocolo, inicio: ag.inicio } })
      : fim('recusada', recusaMsg);
  } catch (err) {
    if (!(err instanceof AppError) || err.status >= 500) throw err;
    await db.query('ROLLBACK TO SAVEPOINT resposta_oferta');
    if (err.status === 403) return fim('nao_autorizado', 'Essa oferta não é para este número. A recepção vai verificar e falar com você.', { codigo: err.code });
    if (ENCERRADA.has(err.code) || err.status === 409) return fim('encerrada', encerradaMsg, { codigo: err.code });
    return fim('indisponivel', `Não conseguimos confirmar a vaga: ${err.message}. A recepção vai falar com você.`, { codigo: err.code });
  }
}
