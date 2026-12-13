-- =====================================================================================
-- 106 · Navegação do paciente oncológico (ADR-118)
-- Um caso por paciente da suspeita ao início do tratamento, com o(a) navegador(a), os marcos (suspeita, diagnóstico,
-- estadiamento, plano terapêutico, início do tratamento) e os prazos legais: 30 dias da suspeita ao diagnóstico
-- (Lei 13.896/2019) e 60 dias do diagnóstico ao tratamento (Lei 12.732/2012). Contatos e barreiras num registro só de inclusão.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS navigation_cases (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES tenants(id),
  code            text NOT NULL,
  patient_id      uuid NOT NULL,
  navigator_id    uuid NOT NULL,
  site            text NOT NULL CHECK (length(site) BETWEEN 3 AND 120),
  suspicion_on    date,
  diagnosis_on    date,
  staging_on      date,
  plan_on         date,
  treatment_on    date,
  status          text NOT NULL DEFAULT 'ativo' CHECK (status IN ('ativo','concluido','encerrado')),
  close_reason    text CHECK (close_reason IN ('sem_cancer','obito','transferencia','desistencia','outro')),
  close_note      text CHECK (close_note IS NULL OR length(close_note) BETWEEN 3 AND 500),
  closed_on       date,
  notes           text CHECK (notes IS NULL OR length(notes) BETWEEN 3 AND 1000),
  opened_at       timestamptz NOT NULL DEFAULT now(),
  opened_by       text NOT NULL,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  FOREIGN KEY (tenant_id, navigator_id) REFERENCES professionals(tenant_id, id),
  CHECK (suspicion_on IS NOT NULL OR diagnosis_on IS NOT NULL),
  CHECK (diagnosis_on IS NULL OR suspicion_on IS NULL OR diagnosis_on >= suspicion_on),
  CHECK (staging_on IS NULL OR (diagnosis_on IS NOT NULL AND staging_on >= diagnosis_on)),
  CHECK (plan_on IS NULL OR (diagnosis_on IS NOT NULL AND plan_on >= diagnosis_on)),
  CHECK (treatment_on IS NULL OR (plan_on IS NOT NULL AND treatment_on >= plan_on)),
  CHECK ((status = 'concluido') = (treatment_on IS NOT NULL)),
  CHECK ((status = 'encerrado') = (close_reason IS NOT NULL)),
  CHECK ((status = 'ativo') = (closed_on IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS navigation_cases_ativo_uq ON navigation_cases (tenant_id, patient_id) WHERE status = 'ativo';

CREATE TABLE IF NOT EXISTS navigation_events (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES tenants(id),
  case_id         uuid NOT NULL,
  kind            text NOT NULL CHECK (kind IN ('contato','barreira','resolucao','marco')),
  channel         text CHECK (channel IN ('telefone','whatsapp','presencial')),
  barrier         text CHECK (barrier IN ('transporte','financeira','agendamento','exame','convenio','documentacao','comunicacao','emocional','familiar','outra')),
  barrier_id      uuid,
  milestone       text CHECK (milestone IN ('diagnostico','estadiamento','plano','tratamento')),
  milestone_on    date,
  summary         text NOT NULL CHECK (length(summary) BETWEEN 3 AND 1000),
  next_contact_on date,
  recorded_at     timestamptz NOT NULL DEFAULT now(),
  recorded_by     text NOT NULL,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, case_id) REFERENCES navigation_cases(tenant_id, id),
  FOREIGN KEY (tenant_id, barrier_id) REFERENCES navigation_events(tenant_id, id),
  CHECK ((kind = 'contato') = (channel IS NOT NULL)),
  CHECK ((kind = 'barreira') = (barrier IS NOT NULL)),
  CHECK ((kind = 'resolucao') = (barrier_id IS NOT NULL)),
  CHECK ((kind = 'marco') = (milestone IS NOT NULL AND milestone_on IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS navigation_events_caso_idx ON navigation_events (tenant_id, case_id, recorded_at);
CREATE UNIQUE INDEX IF NOT EXISTS navigation_events_resolucao_uq ON navigation_events (tenant_id, barrier_id) WHERE kind = 'resolucao';

-- caso fechado não muda; marcos não voltam nem mudam; o caso não muda de paciente
CREATE OR REPLACE FUNCTION navigation_cases_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF OLD.status <> 'ativo' THEN
    RAISE EXCEPTION 'caso de navegação fechado não pode ser alterado' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.patient_id IS DISTINCT FROM OLD.patient_id OR NEW.code IS DISTINCT FROM OLD.code OR NEW.suspicion_on IS DISTINCT FROM OLD.suspicion_on
     OR (OLD.diagnosis_on IS NOT NULL AND NEW.diagnosis_on IS DISTINCT FROM OLD.diagnosis_on)
     OR (OLD.staging_on IS NOT NULL AND NEW.staging_on IS DISTINCT FROM OLD.staging_on)
     OR (OLD.plan_on IS NOT NULL AND NEW.plan_on IS DISTINCT FROM OLD.plan_on) THEN
    RAISE EXCEPTION 'marco registrado não muda' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS navigation_cases_guarda ON navigation_cases;
CREATE TRIGGER navigation_cases_guarda BEFORE UPDATE ON navigation_cases FOR EACH ROW EXECUTE FUNCTION navigation_cases_guarda();

CREATE OR REPLACE FUNCTION navigation_events_imutavel() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'registro da navegação não pode ser alterado' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM navigation_cases c WHERE c.id = NEW.case_id AND c.status = 'ativo') AND NEW.kind <> 'marco' THEN
    RAISE EXCEPTION 'caso de navegação fechado' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS navigation_events_imutavel ON navigation_events;
CREATE TRIGGER navigation_events_imutavel BEFORE INSERT OR UPDATE ON navigation_events FOR EACH ROW EXECUTE FUNCTION navigation_events_imutavel();

ALTER TABLE navigation_cases ENABLE ROW LEVEL SECURITY;
ALTER TABLE navigation_events ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
  CREATE POLICY tenant_isolation ON navigation_cases USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant());
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  CREATE POLICY tenant_isolation ON navigation_events USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant());
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
GRANT SELECT, INSERT, UPDATE ON navigation_cases TO ligasystem_app;
GRANT SELECT, INSERT ON navigation_events TO ligasystem_app;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON navigation_cases, navigation_events FROM %I', r);
    END IF;
  END LOOP;
END $$;
