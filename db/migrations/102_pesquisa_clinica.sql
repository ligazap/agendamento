-- =====================================================================================
-- 102 · Pesquisa clínica (ADR-114)
-- Estudo (patrocinador, protocolo, fase, CAAE do CEP, investigador principal, meta, critérios e o calendário de visitas),
-- triagem e inclusão do participante (critérios conferidos e TCLE), visitas geradas na inclusão, eventos adversos com
-- prazo de comunicação ao patrocinador quando graves, retirada e conclusão. O prontuário avisa que o paciente está em estudo.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS clinical_trials (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL REFERENCES tenants(id),
  acronym          text NOT NULL CHECK (length(acronym) BETWEEN 2 AND 30),
  title            text NOT NULL CHECK (length(title) BETWEEN 5 AND 300),
  sponsor          text NOT NULL CHECK (length(sponsor) BETWEEN 2 AND 120),
  protocol_number  text NOT NULL CHECK (length(protocol_number) BETWEEN 2 AND 60),
  phase            text NOT NULL CHECK (phase IN ('I','II','III','IV','observacional')),
  caae             text NOT NULL CHECK (caae ~ '^\d{8}\.\d\.\d{4}\.\d{4}$'),
  cep_approved_on  date NOT NULL,
  pi_id            uuid NOT NULL,
  target           smallint NOT NULL CHECK (target BETWEEN 1 AND 10000),
  inclusion        text[] NOT NULL CHECK (cardinality(inclusion) BETWEEN 1 AND 30),
  exclusion        text[] NOT NULL DEFAULT '{}' CHECK (cardinality(exclusion) <= 30),
  visits           jsonb NOT NULL DEFAULT '[]',
  tcle_version     text NOT NULL CHECK (length(tcle_version) BETWEEN 1 AND 40),
  status           text NOT NULL DEFAULT 'recrutando' CHECK (status IN ('recrutando','suspenso','encerrado')),
  status_note      text CHECK (status_note IS NULL OR length(status_note) BETWEEN 3 AND 500),
  created_by       text NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, acronym),
  FOREIGN KEY (tenant_id, pi_id) REFERENCES professionals(tenant_id, id)
);

CREATE TABLE IF NOT EXISTS trial_participants (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL REFERENCES tenants(id),
  trial_id         uuid NOT NULL,
  patient_id       uuid NOT NULL,
  status           text NOT NULL CHECK (status IN ('inelegivel','incluido','retirado','concluido')),
  screened_at      timestamptz NOT NULL DEFAULT now(),
  screened_by      text NOT NULL,
  criteria         jsonb NOT NULL,
  ineligible_reason text CHECK (ineligible_reason IS NULL OR length(ineligible_reason) BETWEEN 3 AND 500),
  subject_number   text,
  arm              text CHECK (arm IS NULL OR length(arm) BETWEEN 1 AND 60),
  tcle_version     text,
  consented_on     date,
  consent_by       uuid,
  included_on      date,
  ended_on         date,
  end_reason       text CHECK (end_reason IS NULL OR length(end_reason) BETWEEN 3 AND 500),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, trial_id) REFERENCES clinical_trials(tenant_id, id),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  FOREIGN KEY (tenant_id, consent_by) REFERENCES professionals(tenant_id, id),
  CHECK (status = 'inelegivel' OR (subject_number IS NOT NULL AND tcle_version IS NOT NULL AND consented_on IS NOT NULL AND consent_by IS NOT NULL AND included_on IS NOT NULL)),
  CHECK (status <> 'inelegivel' OR ineligible_reason IS NOT NULL),
  CHECK (consented_on IS NULL OR consented_on <= included_on),
  CHECK ((status IN ('retirado','concluido')) = (ended_on IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS trial_participants_sujeito_uq ON trial_participants (tenant_id, trial_id, subject_number) WHERE subject_number IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS trial_participants_ativo_uq ON trial_participants (tenant_id, patient_id) WHERE status = 'incluido';
CREATE INDEX IF NOT EXISTS trial_participants_estudo_idx ON trial_participants (tenant_id, trial_id, status);

CREATE TABLE IF NOT EXISTS trial_visits (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL REFERENCES tenants(id),
  participant_id   uuid NOT NULL,
  seq              smallint NOT NULL,
  name             text NOT NULL CHECK (length(name) BETWEEN 2 AND 60),
  due_on           date NOT NULL,
  window_days      smallint NOT NULL CHECK (window_days BETWEEN 0 AND 60),
  status           text NOT NULL DEFAULT 'prevista' CHECK (status IN ('prevista','realizada','perdida','cancelada')),
  done_on          date,
  note             text CHECK (note IS NULL OR length(note) BETWEEN 3 AND 500),
  updated_by       text,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, participant_id, seq),
  FOREIGN KEY (tenant_id, participant_id) REFERENCES trial_participants(tenant_id, id),
  CHECK ((status = 'realizada') = (done_on IS NOT NULL)),
  CHECK (status NOT IN ('perdida','cancelada') OR note IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS trial_visits_prevista_idx ON trial_visits (tenant_id, due_on) WHERE status = 'prevista';

CREATE TABLE IF NOT EXISTS trial_adverse_events (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL REFERENCES tenants(id),
  participant_id   uuid NOT NULL,
  term             text NOT NULL CHECK (length(term) BETWEEN 2 AND 120),
  onset_on         date NOT NULL,
  grade            smallint NOT NULL CHECK (grade BETWEEN 1 AND 5),
  serious          boolean NOT NULL,
  relatedness      text NOT NULL CHECK (relatedness IN ('nao_relacionado','improvavel','possivel','provavel','definido')),
  action           text CHECK (action IS NULL OR length(action) BETWEEN 3 AND 500),
  recorded_at      timestamptz NOT NULL DEFAULT now(),
  recorded_by      text NOT NULL,
  sponsor_reported_at timestamptz,
  sponsor_reference text CHECK (sponsor_reference IS NULL OR length(sponsor_reference) BETWEEN 2 AND 60),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, participant_id) REFERENCES trial_participants(tenant_id, id),
  CHECK (grade < 4 OR serious),
  CHECK ((sponsor_reported_at IS NULL) = (sponsor_reference IS NULL))
);
CREATE INDEX IF NOT EXISTS trial_adverse_events_part_idx ON trial_adverse_events (tenant_id, participant_id);

-- participante encerrado não muda; a triagem (critérios) não muda depois de gravada
CREATE OR REPLACE FUNCTION trial_participants_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF OLD.status <> 'incluido' THEN
    RAISE EXCEPTION 'participação encerrada não pode ser alterada' USING ERRCODE = 'check_violation';
  END IF;
  IF (to_jsonb(NEW) - ARRAY['status','ended_on','end_reason','arm']) <> (to_jsonb(OLD) - ARRAY['status','ended_on','end_reason','arm']) THEN
    RAISE EXCEPTION 'triagem, consentimento e inclusão não mudam' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trial_participants_guarda ON trial_participants;
CREATE TRIGGER trial_participants_guarda BEFORE UPDATE ON trial_participants FOR EACH ROW EXECUTE FUNCTION trial_participants_guarda();

-- visita registrada não muda
CREATE OR REPLACE FUNCTION trial_visits_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF OLD.status <> 'prevista' THEN
    RAISE EXCEPTION 'visita já registrada não pode ser alterada' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.participant_id IS DISTINCT FROM OLD.participant_id OR NEW.seq IS DISTINCT FROM OLD.seq OR NEW.due_on IS DISTINCT FROM OLD.due_on THEN
    RAISE EXCEPTION 'a visita prevista não muda de data' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trial_visits_guarda ON trial_visits;
CREATE TRIGGER trial_visits_guarda BEFORE UPDATE ON trial_visits FOR EACH ROW EXECUTE FUNCTION trial_visits_guarda();

-- evento adverso: só a comunicação ao patrocinador, uma vez
CREATE OR REPLACE FUNCTION trial_adverse_events_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF OLD.sponsor_reported_at IS NOT NULL OR (to_jsonb(NEW) - ARRAY['sponsor_reported_at','sponsor_reference']) <> (to_jsonb(OLD) - ARRAY['sponsor_reported_at','sponsor_reference']) THEN
    RAISE EXCEPTION 'evento adverso não pode ser alterado' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trial_adverse_events_guarda ON trial_adverse_events;
CREATE TRIGGER trial_adverse_events_guarda BEFORE UPDATE ON trial_adverse_events FOR EACH ROW EXECUTE FUNCTION trial_adverse_events_guarda();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['clinical_trials','trial_participants','trial_visits','trial_adverse_events'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    BEGIN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    EXCEPTION WHEN duplicate_object THEN NULL; END;
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON %I TO ligasystem_app', t);
  END LOOP;
END $$;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON clinical_trials, trial_participants, trial_visits, trial_adverse_events FROM %I', r);
    END IF;
  END LOOP;
END $$;
