/**
 * Plano do hospital na API (ADR-502).
 *
 * O plano contratado fica em `tenants.licenses.plano` (migration 242) e chega em toda requisição com a autenticação.
 * Os planos são cumulativos, como em `public/navegacao.js`: clinicas < hospitais < hospitais_cc < hospitais_onco.
 * Cada rota cujo primeiro trecho do caminho está em PREFIXOS exige o plano indicado; fora dele, 402 PLANO_NAO_CONTRATADO
 * (leitura e escrita). Rotas que não estão na tabela continuam liberadas: são do plano Clínicas ou comuns a todas as telas
 * (pacientes, agenda, Meu dia, ramais, assinaturas, LGPD…). A tabela acompanha os módulos de `navegacao.js`.
 */
import type { NextFunction, Request, Response } from 'express';
import { AppError } from '../lib/errors.js';

export const PLANOS = ['clinicas', 'hospitais', 'hospitais_cc', 'hospitais_onco'] as const;
export type Plano = (typeof PLANOS)[number];
export const PLANO_PADRAO: Plano = 'hospitais_onco';
const NOMES: Record<Plano, string> = {
  clinicas: 'Clínicas', hospitais: 'Hospitais', hospitais_cc: 'Hospitais com Centro Cirúrgico', hospitais_onco: 'Hospitais Oncológicos',
};

const grupo = (plano: Plano, modulo: string, prefixos: string) =>
  prefixos.trim().split(/\s+/).map((p) => [p, { plano, modulo }] as const);

/** Primeiro trecho do caminho (depois de /api/v1) → plano mínimo e módulo. */
export const PREFIXOS: ReadonlyMap<string, { plano: Plano; modulo: string }> = new Map([
  // ---- Hospitais
  ...grupo('hospitais', 'Internação e leitos', 'beds bed-reservations readmissions patient-deaths hospital-transfers nursing-staffing'),
  ...grupo('hospitais', 'Anatomia Patológica', 'pathology radpath radpath-cases'),
  ...grupo('hospitais', 'Banco de Sangue', 'blood-bank'),
  ...grupo('hospitais', 'Hemodiálise', 'dialysis dialysis-water'),
  ...grupo('hospitais', 'Transplantes', 'transplants'),
  ...grupo('hospitais', 'Proteção radiológica', `dosimeter-readings dosimetry-settings radiation-ppe pregnant-workers radiation-trainings
    radiation-workers survey-points emergency-drills drill-actions radioactive-waste tc-generators dose-calibrators radiation-spills sealed-sources
    radiochemical-purity hand-foot-checks administered-doses pediatric-doses lu177-cycles radiological-discharges discharge-limits cnen-licenses`),
  ...grupo('hospitais', 'Hotelaria', 'cleaning nutrition linen comfort'),
  ...grupo('hospitais', 'Apoio', `handoffs routine engagement ccih blood-cultures compulsory-notifications safety-events safety-actions quality
    education staff-members sos maintenance medical-gases generators water-reservoirs hvac pest-control extinguishers brigade-trainings fire-drills
    fire-safety waste same internal admin-ops facilities belongings support site-ops building-care utilities occupational-health occupational-exams
    staff-vaccinations biological-exposures`),
  ...grupo('hospitais', 'Suprimentos', 'inventory lot-recalls purchase-orders suppliers procurement contracts'),
  ...grupo('hospitais', 'Paciente Internado', 'daily-rounds vte-prevention sepsis inpatient-glucose'),
  ...grupo('hospitais', 'SUS AIH', 'aih'),
  ...grupo('hospitais', 'Controladoria', 'accounting costs budgets assets investments'),
  // ---- Hospitais com Centro Cirúrgico
  ...grupo('hospitais_cc', 'Centro Cirúrgico e UTI', 'surgeries surgery-prep surgery-materials prehab surgery-performance post-op anesthesia safe-surgery surgical-queue ventilations brain-death cme'),
  // ---- Hospitais Oncológicos
  ...grupo('hospitais_onco', 'Oncologia', `chemo oral-chemo chemo-cycles chemo-calls drug-access dose-intensity vial-sharing compounding chemo-consents toxicity antiemetics gcsf desensitization tumor-lysis
    hbv-screenings khorana qtc irae cardio-oncology infection-prophylaxis bone-agents g8 radiotherapy tumor-boards tumor-board-cases cancer-cases
    biomarkers recist serum-markers genetic-assessments clinical-trials trial-adverse-events trial-participants trial-visits screening navigation
    navigation-barriers palliative pain distress social-work quality-of-life family-care survival fertility survivorship lymphedema med-reconciliations med-reconciliation-items adverse-reactions
    risk-assessments risk-followups vascular-devices`),
]);

/** Plano do hospital; sem cadastro (ou valor desconhecido), o padrão. */
export function planoDe(licenses: Record<string, unknown> | undefined): Plano {
  const p = licenses?.plano;
  return (PLANOS as readonly unknown[]).includes(p) ? (p as Plano) : PLANO_PADRAO;
}

/** O plano `tem` cobre o plano `exige`? */
export const cobre = (tem: Plano, exige: Plano) => PLANOS.indexOf(tem) >= PLANOS.indexOf(exige);

/** Regra que vale para um caminho da API (sem /api/v1), ou null se a rota é livre. */
export function regraDoCaminho(caminho: string) {
  return PREFIXOS.get(caminho.split('/')[1] ?? '') ?? null;
}

/** Middleware: depois de authenticate. Barra as rotas dos módulos fora do plano do hospital. */
export function exigirPlano(req: Request, _res: Response, next: NextFunction) {
  const regra = regraDoCaminho(req.path);
  if (!regra) return next();
  const tem = planoDe(req.ctx?.licenses as Record<string, unknown> | undefined);
  if (cobre(tem, regra.plano)) return next();
  next(new AppError(402, 'PLANO_NAO_CONTRATADO',
    `O módulo ${regra.modulo} não faz parte do plano ${NOMES[tem]} deste hospital (exige ${NOMES[regra.plano]}).`));
}
