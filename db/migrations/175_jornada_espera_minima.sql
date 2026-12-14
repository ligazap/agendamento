-- =====================================================================================
-- 175 · Espera mínima entre as etapas da jornada (ADR-190)
-- Na jornada sequencial, cada etapa pode exigir uma espera mínima depois do fim da anterior (ex.: exame de sangue →
-- consulta 2 h depois, com o resultado). A etapa começa entre a espera mínima e a mínima + a espera máxima da jornada.
-- =====================================================================================
ALTER TABLE care_pathway_steps ADD COLUMN IF NOT EXISTS min_wait_minutes integer NOT NULL DEFAULT 0;
DO $$ BEGIN
  ALTER TABLE care_pathway_steps ADD CONSTRAINT care_pathway_steps_min_wait_ck
    CHECK (min_wait_minutes BETWEEN 0 AND 480 AND (position > 1 OR min_wait_minutes = 0));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
-- a API altera a espera (antes, as etapas só eram inseridas)
GRANT UPDATE (min_wait_minutes) ON care_pathway_steps TO ligasystem_app;
