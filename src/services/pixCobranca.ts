/**
 * PIX de cobrança (ADR-656): a partir da chave PIX do hospital, monta o BR Code estático ("copia e cola", padrão EMV do
 * Banco Central) com o valor da dívida, para a cobrança de particulares (ADR-085). Entra no lembrete do WhatsApp
 * (billing.reminder) e na carta/portal. Gratuito e sem gateway (ADR-006). Uma configuração por hospital, editável.
 */
import { z } from 'zod';
import type { Db } from '../db.js';
import type { Ctx } from '../middleware/auth.js';
import { audit } from './audit.js';

const ator = (ctx: Ctx) => `${ctx.actorName} (${ctx.role})`;

export const configSchema = z.object({
  tipo: z.enum(['cpf', 'cnpj', 'email', 'telefone', 'aleatoria']),
  chave: z.string().trim().min(1).max(77),
  beneficiario: z.string().trim().min(1).max(25),   // limite do campo 59 do EMV
  cidade: z.string().trim().min(1).max(15),         // limite do campo 60 do EMV
}).strict();

// só ASCII em maiúsculas nos campos de texto do BR Code (nome e cidade)
function ascii(s: string, max: number) {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\x20-\x7E]/g, '').toUpperCase().trim().slice(0, max);
}
function crc16(str: string) {
  let crc = 0xFFFF;
  for (let i = 0; i < str.length; i++) {
    crc ^= str.charCodeAt(i) << 8;
    for (let b = 0; b < 8; b++) crc = (crc & 0x8000) ? ((crc << 1) ^ 0x1021) & 0xFFFF : (crc << 1) & 0xFFFF;
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}
const tlv = (id: string, v: string) => id + String(v.length).padStart(2, '0') + v;

/** BR Code estático (EMV) com valor. txid até 25 chars; '***' quando não há. */
export function brcode(cfg: { key_value: string; beneficiary: string; city: string }, valor: number, txid = '***') {
  const gui = tlv('00', 'br.gov.bcb.pix') + tlv('01', cfg.key_value.trim());
  const add = tlv('05', ascii(txid, 25) || '***');
  const p = tlv('00', '01') + tlv('26', gui) + tlv('52', '0000') + tlv('53', '986')
    + tlv('54', valor.toFixed(2)) + tlv('58', 'BR')
    + tlv('59', ascii(cfg.beneficiary, 25)) + tlv('60', ascii(cfg.city, 15)) + tlv('62', add) + '6304';
  return p + crc16(p);
}

export async function config(db: Db) {
  const { rows: [c] } = await db.query(`SELECT key_type, key_value, beneficiary, city, active, updated_by, updated_at FROM pix_billing_config WHERE tenant_id = current_tenant()`);
  if (!c) return { configurado: false, regra: null };
  return { configurado: c.active, regra: { tipo: c.key_type, chave: c.key_value, beneficiario: c.beneficiary, cidade: c.city, ativo: c.active, atualizado_por: c.updated_by, atualizado_em: c.updated_at } };
}

export async function definir(db: Db, ctx: Ctx, b: z.infer<typeof configSchema>) {
  await db.query(
    `INSERT INTO pix_billing_config (tenant_id, key_type, key_value, beneficiary, city, active, updated_by, updated_at)
     VALUES (current_tenant(), $1, $2, $3, $4, true, $5, now())
     ON CONFLICT (tenant_id) DO UPDATE SET key_type = EXCLUDED.key_type, key_value = EXCLUDED.key_value,
       beneficiary = EXCLUDED.beneficiary, city = EXCLUDED.city, active = true, updated_by = EXCLUDED.updated_by, updated_at = now()`,
    [b.tipo, b.chave, b.beneficiario, b.cidade, ator(ctx)]);
  await audit(db, ctx, { entity: 'tenant', entityId: ctx.tenantId, action: 'pix_cobranca_config', diff: { tipo: b.tipo, beneficiario: b.beneficiario, cidade: b.cidade } });
  return config(db);
}

export async function desativar(db: Db, ctx: Ctx) {
  const { rowCount } = await db.query(`UPDATE pix_billing_config SET active = false, updated_by = $1, updated_at = now() WHERE tenant_id = current_tenant() AND active`, [ator(ctx)]);
  if (!rowCount) throw new (await import('../lib/errors.js')).AppError(409, 'SEM_PIX_ATIVO', 'Não há PIX de cobrança ativo');
  await audit(db, ctx, { entity: 'tenant', entityId: ctx.tenantId, action: 'pix_cobranca_desativar', diff: {} });
  return config(db);
}

/** Copia-e-cola para um valor, ou null se o hospital não configurou. Usado na cobrança (WhatsApp/carta/portal). */
export async function copiaCola(db: Db, valor: number): Promise<{ pix_copia_cola: string; beneficiario: string } | null> {
  if (!(valor > 0)) return null;
  const { rows: [c] } = await db.query(`SELECT key_value, beneficiary, city FROM pix_billing_config WHERE tenant_id = current_tenant() AND active`);
  if (!c) return null;
  return { pix_copia_cola: brcode(c, Math.round(valor * 100) / 100), beneficiario: c.beneficiary };
}
