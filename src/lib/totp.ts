/** Código do aplicativo autenticador (TOTP, RFC 6238: SHA-1, 6 dígitos, 30 s). Só node:crypto. */
import crypto from 'node:crypto';

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567', PASSO = 30;
/** Segredo de 160 bits em base32, como os aplicativos esperam. */
export function novoSegredo(): string {
  const bits = [...crypto.randomBytes(20)].map((b) => b.toString(2).padStart(8, '0')).join('');
  return bits.match(/.{5}/g)!.map((x) => B32[parseInt(x, 2)]).join('');
}
export const passoAtual = (agora = Date.now()) => Math.floor(agora / 1000 / PASSO);
export function codigoDoPasso(segredo: string, passo: number): string {
  const bits = [...segredo].map((c) => B32.indexOf(c).toString(2).padStart(5, '0')).join('');
  const chave = Buffer.from(bits.match(/.{8}/g)!.map((x) => parseInt(x, 2)));
  const n = Buffer.alloc(8); n.writeBigUInt64BE(BigInt(passo));
  const h = crypto.createHmac('sha1', chave).update(n).digest(), o = h[h.length - 1] & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}
/** O passo que o código confere (aceita um para trás e um para a frente: relógio do celular), ou null. Código já usado não vale. */
export function conferir(segredo: string, codigo: string, ultimo: number | null, agora = Date.now()): number | null {
  const p = passoAtual(agora);
  for (const x of [p, p - 1, p + 1])
    if (x > (ultimo ?? 0) && crypto.timingSafeEqual(Buffer.from(codigoDoPasso(segredo, x)), Buffer.from(codigo.padEnd(6, ' ').slice(0, 6)))) return x;
  return null;
}
export const linkAutenticador = (segredo: string, email: string) =>
  `otpauth://totp/${encodeURIComponent(`Croft:${email}`)}?secret=${segredo}&issuer=Croft&algorithm=SHA1&digits=6&period=${PASSO}`;
