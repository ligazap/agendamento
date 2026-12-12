-- =====================================================================================
-- 099 · Farmacovigilância (ADR-111)
-- Notificação de suspeita de reação adversa a medicamento (quimioterápico inclusive): o que aconteceu, a gravidade
-- (critérios da OMS e o grau CTCAE), a conduta e o desfecho. A farmácia avalia a causalidade pelo algoritmo de Naranjo,
-- pode registrar a alergia no prontuário e anota o protocolo do envio ao VigiMed (Anvisa). Notificada ou descartada, a
-- ficha não muda (o desfecho ainda pode ser atualizado depois do envio).
-- =====================================================================================
CREATE TABLE IF NOT EXISTS adverse_drug_reactions (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL REFERENCES tenants(id),
  code             text NOT NULL,
  patient_id       uuid NOT NULL,
  appointment_id   uuid,
  drug             text NOT NULL CHECK (length(drug) BETWEEN 2 AND 120),
  drug_class       text NOT NULL CHECK (drug_class IN ('medicamento','quimioterapico','imunobiologico','contraste','outro')),
  batch            text CHECK (batch IS NULL OR length(batch) BETWEEN 1 AND 40),
  manufacturer     text CHECK (manufacturer IS NULL OR length(manufacturer) BETWEEN 2 AND 120),
  dose             text CHECK (dose IS NULL OR length(dose) BETWEEN 1 AND 60),
  route            text CHECK (route IS NULL OR length(route) BETWEEN 2 AND 40),
  indication       text CHECK (indication IS NULL OR length(indication) BETWEEN 2 AND 120),
  drug_started_on  date,
  onset_on         date NOT NULL,
  description      text NOT NULL CHECK (length(description) BETWEEN 10 AND 2000),
  ctcae_grade      smallint CHECK (ctcae_grade BETWEEN 1 AND 5),
  serious_criteria text[] NOT NULL DEFAULT '{}' CHECK (serious_criteria <@ ARRAY['obito','risco_vida','hospitalizacao','incapacidade','anomalia_congenita','clinicamente_relevante']::text[]),
  expected         boolean,
  action_taken     text NOT NULL CHECK (action_taken IN ('nenhuma','dose_reduzida','interrompido','suspenso','nao_se_aplica')),
  outcome          text NOT NULL DEFAULT 'desconhecido' CHECK (outcome IN ('recuperado','recuperando','nao_recuperado','recuperado_com_sequela','obito','desconhecido')),
  outcome_updated_at timestamptz,
  outcome_updated_by text,
  reporter_id      uuid,
  reported_at      timestamptz NOT NULL DEFAULT now(),
  reported_by      text NOT NULL,
  status           text NOT NULL DEFAULT 'aberta' CHECK (status IN ('aberta','avaliada','notificada','descartada')),
  naranjo_answers  text[] CHECK (naranjo_answers IS NULL OR (cardinality(naranjo_answers) = 10 AND naranjo_answers <@ ARRAY['sim','nao','nao_sei']::text[])),
  naranjo_score    smallint CHECK (naranjo_score BETWEEN -4 AND 13),
  causality        text CHECK (causality IN ('definida','provavel','possivel','duvidosa')),
  pharmacist_id    uuid,
  assessment_note  text CHECK (assessment_note IS NULL OR length(assessment_note) BETWEEN 3 AND 2000),
  assessed_at      timestamptz,
  assessed_by      text,
  allergy_id       uuid,
  vigimed_protocol text CHECK (vigimed_protocol IS NULL OR length(vigimed_protocol) BETWEEN 3 AND 60),
  notified_at      timestamptz,
  notified_by      text,
  discard_reason   text CHECK (discard_reason IS NULL OR length(discard_reason) BETWEEN 5 AND 500),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointments(tenant_id, id),
  FOREIGN KEY (tenant_id, reporter_id) REFERENCES professionals(tenant_id, id),
  FOREIGN KEY (tenant_id, pharmacist_id) REFERENCES professionals(tenant_id, id),
  CHECK (drug_started_on IS NULL OR drug_started_on <= onset_on),
  CHECK (outcome <> 'obito' OR 'obito' = ANY (serious_criteria)),
  CHECK (status IN ('aberta','descartada') OR (causality IS NOT NULL AND naranjo_score IS NOT NULL AND pharmacist_id IS NOT NULL AND assessed_at IS NOT NULL)),
  CHECK (status <> 'notificada' OR (vigimed_protocol IS NOT NULL AND notified_at IS NOT NULL)),
  CHECK (status <> 'descartada' OR discard_reason IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS adverse_drug_reactions_paciente_idx ON adverse_drug_reactions (tenant_id, patient_id, onset_on DESC);
CREATE INDEX IF NOT EXISTS adverse_drug_reactions_abertas_idx ON adverse_drug_reactions (tenant_id, reported_at) WHERE status IN ('aberta','avaliada');

-- notificada: só o desfecho muda; descartada: nada muda
CREATE OR REPLACE FUNCTION adverse_drug_reactions_fechada() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF OLD.status = 'descartada' THEN
    RAISE EXCEPTION 'notificação descartada não pode ser alterada' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.status = 'notificada' AND (to_jsonb(NEW) - ARRAY['outcome','outcome_updated_at','outcome_updated_by','serious_criteria'])
                                 <> (to_jsonb(OLD) - ARRAY['outcome','outcome_updated_at','outcome_updated_by','serious_criteria']) THEN
    RAISE EXCEPTION 'notificação enviada ao VigiMed: só o desfecho pode ser atualizado' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.status = 'notificada' AND NOT (OLD.serious_criteria <@ NEW.serious_criteria) THEN
    RAISE EXCEPTION 'notificação enviada ao VigiMed: os critérios de gravidade não podem ser retirados' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.patient_id IS DISTINCT FROM OLD.patient_id OR NEW.code IS DISTINCT FROM OLD.code OR NEW.reported_at IS DISTINCT FROM OLD.reported_at THEN
    RAISE EXCEPTION 'a notificação não muda de paciente' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS adverse_drug_reactions_fechada ON adverse_drug_reactions;
CREATE TRIGGER adverse_drug_reactions_fechada BEFORE UPDATE ON adverse_drug_reactions FOR EACH ROW EXECUTE FUNCTION adverse_drug_reactions_fechada();

ALTER TABLE adverse_drug_reactions ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
  CREATE POLICY tenant_isolation ON adverse_drug_reactions USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant());
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
GRANT SELECT, INSERT, UPDATE ON adverse_drug_reactions TO ligasystem_app;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON adverse_drug_reactions FROM %I', r);
    END IF;
  END LOOP;
END $$;
