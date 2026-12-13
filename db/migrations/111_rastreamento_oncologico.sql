-- =====================================================================================
-- 111 · Rastreamento oncológico (ADR-123)
-- Programas de rastreio: mama (mulheres de 50 a 69 anos, mamografia a cada 2 anos), colo do útero (mulheres de 25 a 64,
-- citopatológico a cada 3 anos depois de dois anuais negativos) e colorretal (50 a 75, sangue oculto nas fezes anual).
-- A equipe inscreve o paciente no programa; cada exame registra a classificação (BI-RADS, Bethesda, PSOF), que define
-- o desfecho e a próxima data. O alterado exige encaminhamento e depois o desfecho da investigação. A convocação dos
-- atrasados sai pelo LigaZap (evento screening.invitation), respeitando a oposição a mensagens não essenciais.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS screening_participants (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenants(id),
  patient_id    uuid NOT NULL,
  program       text NOT NULL CHECK (program IN ('mama','colo','colorretal')),
  status        text NOT NULL DEFAULT 'ativo' CHECK (status IN ('ativo','encerrado')),
  enrolled_at   timestamptz NOT NULL DEFAULT now(),
  enrolled_by   text NOT NULL,
  closed_at     timestamptz,
  closed_by     text,
  close_reason  text CHECK (close_reason IS NULL OR close_reason IN ('fora_da_faixa','cirurgia_previa','diagnostico_cancer','obito','recusa','transferencia')),
  close_notes   text CHECK (close_notes IS NULL OR length(close_notes) <= 500),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  CHECK ((status = 'encerrado') = (closed_at IS NOT NULL) AND (closed_at IS NULL) = (closed_by IS NULL) AND (closed_at IS NULL) = (close_reason IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS screening_participants_ativo_uq ON screening_participants (tenant_id, patient_id, program) WHERE status = 'ativo';
CREATE INDEX IF NOT EXISTS screening_participants_patient_idx ON screening_participants (patient_id);

CREATE TABLE IF NOT EXISTS screening_exams (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL REFERENCES tenants(id),
  participant_id   uuid NOT NULL,
  patient_id       uuid NOT NULL,
  program          text NOT NULL CHECK (program IN ('mama','colo','colorretal')),
  exam_date        date NOT NULL,
  classification   text NOT NULL CHECK (length(classification) BETWEEN 1 AND 30),
  outcome          text NOT NULL CHECK (outcome IN ('normal','controle','inconclusivo','alterado')),
  next_due         date,
  notes            text CHECK (notes IS NULL OR length(notes) <= 1000),
  recorded_by      text NOT NULL,
  recorded_at      timestamptz NOT NULL DEFAULT now(),
  referred_at      timestamptz,
  referred_to      text CHECK (referred_to IS NULL OR length(referred_to) BETWEEN 3 AND 200),
  referred_by      text,
  resolved_at      timestamptz,
  resolution       text CHECK (resolution IS NULL OR resolution IN ('cancer_confirmado','lesao_precursora','benigno','perda_seguimento')),
  resolution_notes text CHECK (resolution_notes IS NULL OR length(resolution_notes) <= 1000),
  resolved_by      text,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, participant_id) REFERENCES screening_participants(tenant_id, id),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  CHECK ((outcome = 'alterado') = (next_due IS NULL)),
  CHECK ((referred_at IS NULL) = (referred_to IS NULL) AND (referred_at IS NULL) = (referred_by IS NULL)),
  CHECK (referred_at IS NULL OR outcome = 'alterado'),
  CHECK ((resolved_at IS NULL) = (resolution IS NULL) AND (resolved_at IS NULL) = (resolved_by IS NULL)),
  CHECK (resolved_at IS NULL OR referred_at IS NOT NULL OR resolution = 'perda_seguimento')
);
CREATE INDEX IF NOT EXISTS screening_exams_participant_idx ON screening_exams (participant_id, exam_date DESC);
CREATE INDEX IF NOT EXISTS screening_exams_patient_idx ON screening_exams (tenant_id, patient_id);

CREATE TABLE IF NOT EXISTS screening_invitations (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES tenants(id),
  participant_id uuid NOT NULL,
  kind           text NOT NULL CHECK (kind IN ('primeiro','atraso')),
  sent_at        timestamptz NOT NULL DEFAULT now(),
  sent_by        text NOT NULL,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, participant_id) REFERENCES screening_participants(tenant_id, id)
);
CREATE INDEX IF NOT EXISTS screening_invitations_participant_idx ON screening_invitations (participant_id, sent_at DESC);

-- o exame registrado não muda: só o encaminhamento e o desfecho, uma vez cada
CREATE OR REPLACE FUNCTION screening_exams_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE mutaveis text[] := ARRAY['referred_at','referred_to','referred_by','resolved_at','resolution','resolution_notes','resolved_by'];
BEGIN
  IF (to_jsonb(NEW) - mutaveis) <> (to_jsonb(OLD) - mutaveis)
     OR (OLD.referred_at IS NOT NULL AND (NEW.referred_at, NEW.referred_to, NEW.referred_by) IS DISTINCT FROM (OLD.referred_at, OLD.referred_to, OLD.referred_by))
     OR OLD.resolved_at IS NOT NULL THEN
    RAISE EXCEPTION 'exame de rastreamento registrado não pode ser alterado' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS screening_exams_guarda ON screening_exams;
CREATE TRIGGER screening_exams_guarda BEFORE UPDATE ON screening_exams FOR EACH ROW EXECUTE FUNCTION screening_exams_guarda();

-- a inscrição encerrada não reabre
CREATE OR REPLACE FUNCTION screening_participants_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE mutaveis text[] := ARRAY['status','closed_at','closed_by','close_reason','close_notes'];
BEGIN
  IF (to_jsonb(NEW) - mutaveis) <> (to_jsonb(OLD) - mutaveis) OR OLD.status <> 'ativo' THEN
    RAISE EXCEPTION 'inscrição no rastreamento não pode ser alterada' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS screening_participants_guarda ON screening_participants;
CREATE TRIGGER screening_participants_guarda BEFORE UPDATE ON screening_participants FOR EACH ROW EXECUTE FUNCTION screening_participants_guarda();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['screening_participants', 'screening_exams', 'screening_invitations'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON screening_participants, screening_exams TO ligasystem_app;
GRANT SELECT, INSERT ON screening_invitations TO ligasystem_app;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON screening_participants, screening_exams, screening_invitations FROM %I', r);
    END IF;
  END LOOP;
END $$;
