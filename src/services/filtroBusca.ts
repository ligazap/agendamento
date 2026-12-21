/**
 * Filtro único da busca de horários: numa consulta só, tira os horários que a marcação recusaria por
 *  - precaução de contato na sala (ADR-215/217),
 *  - alergia a látex na sala (ADR-227),
 *  - hora-limite do jejum do preparo (ADR-225),
 *  - peso do paciente acima do limite do equipamento (ADR-231),
 *  - paciente diabético em exame com jejum depois da hora-limite (ADR-232),
 *  - sala de espera lotada na faixa do horário (ADR-235),
 *  - exame com sedação fora de período com anestesista e vaga (ADR-238),
 *  - recuperação pós-sedação sem leito (ADR-241),
 *  - exame do paciente na ordem errada no dia, com a regra que bloqueia (ADR-242).
 * Cada módulo mantém a sua condição (CONDICAO_BUSCA) ao lado da verificação da marcação.
 */
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import * as precaucaoSala from './precaucaoSala.js';
import * as latexSala from './latexSala.js';
import * as jejumHorario from './jejumHorario.js';
import * as pesoEquipamento from './pesoEquipamento.js';
import * as jejumDiabetico from './jejumDiabetico.js';
import * as salaEspera from './salaEspera.js';
import * as sedacao from './sedacao.js';
import * as recuperacao from './recuperacao.js';
import * as ordemExames from './ordemExames.js';
import * as radiofarmaco from './radiofarmaco.js';
import * as quimioPet from './quimioPet.js';
import * as oxigenio from './oxigenio.js';
import * as dialiseExame from './dialiseExame.js';
import * as captacaoPet from './captacaoPet.js';
import * as proteseMamaria from './proteseMamaria.js';
import * as controleQualidade from './controleQualidade.js';
import * as marcapassoRm from './marcapassoRm.js';
import * as barioTc from './barioTc.js';
import * as iodoterapia from './iodoterapia.js';
import * as janelaMenstrual from './janelaMenstrual.js';
import * as jejumCrianca from './jejumCrianca.js';
import * as tatuagemRm from './tatuagemRm.js';
import * as radiologistaContraste from './radiologistaContraste.js';

export async function filtrar<T extends { room_id: string; start_at: Date; equipment_id: string | null }>(db: Db, ctx: Ctx, a: { patientId: string | null; preparoId: string | null; procedureId: string }, slots: T[]): Promise<T[]> {
  if (!slots.length) return slots;
  const { rows } = await db.query(
    `WITH c AS (SELECT * FROM unnest($1::uuid[], $2::timestamptz[], $6::uuid[]) WITH ORDINALITY AS c(room_id, start_at, equipment_id, i))
     SELECT c.i FROM c JOIN rooms r ON r.id = c.room_id
      WHERE ${precaucaoSala.CONDICAO_BUSCA} OR ${latexSala.CONDICAO_BUSCA} OR ${jejumHorario.CONDICAO_BUSCA} OR ${pesoEquipamento.CONDICAO_BUSCA}
         OR ${jejumDiabetico.CONDICAO_BUSCA} OR ${salaEspera.CONDICAO_BUSCA} OR ${sedacao.CONDICAO_BUSCA}
         OR ${recuperacao.CONDICAO_BUSCA} OR ${ordemExames.CONDICAO_BUSCA}
         OR ${radiofarmaco.CONDICAO_BUSCA} OR ${quimioPet.CONDICAO_BUSCA}
         OR ${oxigenio.CONDICAO_BUSCA} OR ${dialiseExame.CONDICAO_BUSCA} OR ${captacaoPet.CONDICAO_BUSCA}
         OR ${proteseMamaria.CONDICAO_BUSCA} OR ${controleQualidade.CONDICAO_BUSCA} OR ${marcapassoRm.CONDICAO_BUSCA}
         OR ${barioTc.CONDICAO_BUSCA} OR ${iodoterapia.CONDICAO_BUSCA} OR ${janelaMenstrual.CONDICAO_BUSCA} OR ${tatuagemRm.CONDICAO_BUSCA}
         OR ${radiologistaContraste.CONDICAO_BUSCA} OR ${jejumCrianca.CONDICAO_BUSCA}`,
    [slots.map((s) => s.room_id), slots.map((s) => s.start_at), a.patientId, ctx.timezone, a.preparoId, slots.map((s) => s.equipment_id), a.procedureId]);
  if (!rows.length) return slots;
  const fora = new Set(rows.map((r: any) => Number(r.i) - 1));
  return slots.filter((_, i) => !fora.has(i));
}
