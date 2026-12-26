-- ADR-628: cota de retorno. Acrescenta a categoria 'retorno' às cotas de agenda (schedule_quotas),
-- ao lado de 'primeira_consulta' (ADR-146): reservar parte da agenda do profissional para retornos.
-- Só troca o CHECK da coluna category; não mexe em RLS, grants nem políticas da tabela.
ALTER TABLE schedule_quotas DROP CONSTRAINT IF EXISTS schedule_quotas_category_check;
ALTER TABLE schedule_quotas ADD CONSTRAINT schedule_quotas_category_check
  CHECK (category IN ('convenio', 'particular', 'sus', 'primeira_consulta', 'retorno'));
