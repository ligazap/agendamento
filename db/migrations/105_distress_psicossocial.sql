-- =====================================================================================
-- 105 · Distress psicossocial (ADR-117)
-- Termômetro de distress (NCCN, 0 a 10) com a lista de problemas, respondido com a equipe ou pelo portal; o distress
-- significativo (≥ 4, pedido de ajuda ou risco de autolesão) passa pela revisão da equipe: encaminhamento a psicologia,
-- serviço social, nutrição, capelania, psiquiatria, equipe médica ou cuidados paliativos, ou a conduta registrada.
-- A triagem não muda (só a revisão, uma vez); o encaminhamento só fecha (atendido ou recusado), uma vez.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS distress_screenings (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES tenants(id),
  code            text NOT NULL,
  patient_id      uuid NOT NULL,
  score           smallint NOT NULL CHECK (score BETWEEN 0 AND 10),
  problems        text[] NOT NULL DEFAULT '{}' CHECK (problems <@ ARRAY['moradia','financeiro','transporte','trabalho','cuidado_dependentes',
                    'relacao_parceiro','relacao_filhos','familia','preocupacao','tristeza','medo','nervosismo','perda_interesse','solidao',
                    'fe_espiritualidade','dor','fadiga','sono','alimentacao','nausea','memoria','sexualidade']::text[]),
  wants_help      boolean NOT NULL DEFAULT false,
  self_harm       boolean NOT NULL DEFAULT false,
  significant     boolean NOT NULL,
  channel         text NOT NULL CHECK (channel IN ('presencial','portal')),
  professional_id uuid,
  notes           text CHECK (notes IS NULL OR length(notes) BETWEEN 3 AND 1000),
  screened_at     timestamptz NOT NULL DEFAULT now(),
  recorded_by     text NOT NULL,
  reviewed_at     timestamptz,
  reviewed_by     text,
  review_note     text CHECK (review_note IS NULL OR length(review_note) BETWEEN 3 AND 1000),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  FOREIGN KEY (tenant_id, professional_id) REFERENCES professionals(tenant_id, id),
  CHECK (channel = 'portal' OR professional_id IS NOT NULL),
  CHECK (significant = (score >= 4 OR wants_help OR self_harm)),
  CHECK ((reviewed_at IS NULL) = (reviewed_by IS NULL))
);
CREATE INDEX IF NOT EXISTS distress_screenings_paciente_idx ON distress_screenings (tenant_id, patient_id, screened_at DESC);
CREATE INDEX IF NOT EXISTS distress_screenings_revisar_idx ON distress_screenings (tenant_id, screened_at) WHERE significant AND reviewed_at IS NULL;

CREATE TABLE IF NOT EXISTS distress_referrals (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES tenants(id),
  screening_id    uuid NOT NULL,
  patient_id      uuid NOT NULL,
  service         text NOT NULL CHECK (service IN ('psicologia','servico_social','nutricao','capelania','psiquiatria','equipe_medica','cuidados_paliativos')),
  urgent          boolean NOT NULL DEFAULT false,
  reason          text CHECK (reason IS NULL OR length(reason) BETWEEN 3 AND 500),
  status          text NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente','atendido','recusado')),
  created_at      timestamptz NOT NULL DEFAULT now(),
  created_by      text NOT NULL,
  closed_on       date,
  outcome         text CHECK (outcome IS NULL OR length(outcome) BETWEEN 3 AND 1000),
  closed_by       text,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, screening_id) REFERENCES distress_screenings(tenant_id, id),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  CHECK ((status = 'pendente') = (closed_on IS NULL AND outcome IS NULL AND closed_by IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS distress_referrals_pendente_uq ON distress_referrals (tenant_id, patient_id, service) WHERE status = 'pendente';
CREATE INDEX IF NOT EXISTS distress_referrals_triagem_idx ON distress_referrals (tenant_id, screening_id);

-- a triagem não muda; a revisão entra uma vez
CREATE OR REPLACE FUNCTION distress_screenings_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF OLD.reviewed_at IS NOT NULL OR (to_jsonb(NEW) - ARRAY['reviewed_at','reviewed_by','review_note']) <> (to_jsonb(OLD) - ARRAY['reviewed_at','reviewed_by','review_note']) THEN
    RAISE EXCEPTION 'triagem de distress não pode ser alterada' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS distress_screenings_guarda ON distress_screenings;
CREATE TRIGGER distress_screenings_guarda BEFORE UPDATE ON distress_screenings FOR EACH ROW EXECUTE FUNCTION distress_screenings_guarda();

-- o encaminhamento só fecha, uma vez
CREATE OR REPLACE FUNCTION distress_referrals_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF OLD.status <> 'pendente' OR (to_jsonb(NEW) - ARRAY['status','closed_on','outcome','closed_by']) <> (to_jsonb(OLD) - ARRAY['status','closed_on','outcome','closed_by']) THEN
    RAISE EXCEPTION 'encaminhamento fechado não pode ser alterado' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS distress_referrals_guarda ON distress_referrals;
CREATE TRIGGER distress_referrals_guarda BEFORE UPDATE ON distress_referrals FOR EACH ROW EXECUTE FUNCTION distress_referrals_guarda();

ALTER TABLE distress_screenings ENABLE ROW LEVEL SECURITY;
ALTER TABLE distress_referrals ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
  CREATE POLICY tenant_isolation ON distress_screenings USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant());
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  CREATE POLICY tenant_isolation ON distress_referrals USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant());
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
GRANT SELECT, INSERT, UPDATE ON distress_screenings, distress_referrals TO ligasystem_app;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON distress_screenings, distress_referrals FROM %I', r);
    END IF;
  END LOOP;
END $$;
