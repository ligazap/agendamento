-- =====================================================================================
-- 236 · Engajamento da equipe (ADR-440 a ADR-449)
--  - staff_ideas / staff_idea_votes: banco de ideias de melhoria com voto (um por pessoa, não na própria) e avaliação.
--  - staff_recognitions / staff_recognition_claps: mural de reconhecimento entre colegas, com moderação.
--  - climate_surveys / climate_participants / climate_answers: pesquisa de clima anônima. A participação guarda só um
--    hash (sem horário) para impedir resposta dupla; a resposta não tem quem respondeu nem a hora (só o dia).
--  Só ligasystem_app; sem DELETE.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS staff_ideas (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenants(id),
  title         text NOT NULL CHECK (length(title) BETWEEN 5 AND 120),
  description   text NOT NULL CHECK (length(description) BETWEEN 20 AND 3000),
  sector        text NOT NULL CHECK (length(sector) BETWEEN 2 AND 80),
  category      text NOT NULL CHECK (category IN ('seguranca_paciente','experiencia_paciente','eficiencia','custos','bem_estar','outro')),
  author_id     text NOT NULL,
  author        text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  status        text NOT NULL DEFAULT 'nova' CHECK (status IN ('nova','em_avaliacao','aprovada','implantada','recusada')),
  review_note   text CHECK (review_note IS NULL OR length(review_note) BETWEEN 5 AND 1000),
  reviewed_by   text,
  reviewed_at   timestamptz,
  result_note   text CHECK (result_note IS NULL OR length(result_note) BETWEEN 5 AND 1000),
  implemented_at timestamptz,
  CHECK (status IN ('nova','em_avaliacao') OR (review_note IS NOT NULL AND reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL)),
  CHECK ((status = 'implantada') = (implemented_at IS NOT NULL) AND (status = 'implantada') = (result_note IS NOT NULL))
);

CREATE TABLE IF NOT EXISTS staff_idea_votes (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenants(id),
  idea_id    uuid NOT NULL REFERENCES staff_ideas(id),
  voter_id   text NOT NULL,
  voted_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (idea_id, voter_id)
);

CREATE TABLE IF NOT EXISTS staff_recognitions (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES tenants(id),
  to_name        text NOT NULL CHECK (length(to_name) BETWEEN 3 AND 120),
  to_sector      text NOT NULL CHECK (length(to_sector) BETWEEN 2 AND 80),
  value          text NOT NULL CHECK (value IN ('cuidado','trabalho_em_equipe','seguranca','inovacao','acolhimento','dedicacao')),
  message        text NOT NULL CHECK (length(message) BETWEEN 10 AND 500),
  from_id        text NOT NULL,
  from_name      text NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  hidden         boolean NOT NULL DEFAULT false,
  hidden_reason  text,
  hidden_by      text,
  CHECK (hidden = (hidden_reason IS NOT NULL) AND hidden = (hidden_by IS NOT NULL))
);

CREATE TABLE IF NOT EXISTS staff_recognition_claps (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES tenants(id),
  recognition_id  uuid NOT NULL REFERENCES staff_recognitions(id),
  clapper_id      text NOT NULL,
  UNIQUE (recognition_id, clapper_id)
);

CREATE TABLE IF NOT EXISTS climate_surveys (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES tenants(id),
  title          text NOT NULL CHECK (length(title) BETWEEN 5 AND 120),
  opens_on       date NOT NULL,
  closes_on      date NOT NULL,
  min_group      int NOT NULL DEFAULT 5 CHECK (min_group BETWEEN 3 AND 20),
  created_by     text NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  closed_early_at timestamptz,
  CHECK (closes_on >= opens_on AND closes_on <= opens_on + 60)
);

-- Participação: só um hash (pesquisa + pessoa), sem horário, para impedir resposta dupla sem ligar à resposta.
CREATE TABLE IF NOT EXISTS climate_participants (
  tenant_id         uuid NOT NULL REFERENCES tenants(id),
  survey_id         uuid NOT NULL REFERENCES climate_surveys(id),
  participant_hash  text NOT NULL CHECK (participant_hash ~ '^[0-9a-f]{64}$'),
  PRIMARY KEY (survey_id, participant_hash)
);

CREATE TABLE IF NOT EXISTS climate_answers (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenants(id),
  survey_id    uuid NOT NULL REFERENCES climate_surveys(id),
  sector       text CHECK (sector IS NULL OR length(sector) BETWEEN 2 AND 80),
  enps         int NOT NULL CHECK (enps BETWEEN 0 AND 10),
  q1 int NOT NULL CHECK (q1 BETWEEN 1 AND 5), q2 int NOT NULL CHECK (q2 BETWEEN 1 AND 5), q3 int NOT NULL CHECK (q3 BETWEEN 1 AND 5),
  q4 int NOT NULL CHECK (q4 BETWEEN 1 AND 5), q5 int NOT NULL CHECK (q5 BETWEEN 1 AND 5),
  comment      text CHECK (comment IS NULL OR length(comment) BETWEEN 3 AND 1000),
  answered_on  date NOT NULL DEFAULT current_date
);
CREATE INDEX IF NOT EXISTS climate_answers_pesquisa_ix ON climate_answers (survey_id);

-- Resposta de pesquisa não muda depois de enviada.
CREATE OR REPLACE FUNCTION climate_answers_imutavel() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  RAISE EXCEPTION 'resposta da pesquisa de clima não pode ser alterada' USING ERRCODE = 'check_violation';
END $$;
DROP TRIGGER IF EXISTS climate_answers_imutavel ON climate_answers;
CREATE TRIGGER climate_answers_imutavel BEFORE UPDATE ON climate_answers FOR EACH ROW EXECUTE FUNCTION climate_answers_imutavel();

DO $$
DECLARE t text; r text;
BEGIN
  FOREACH t IN ARRAY ARRAY['staff_ideas','staff_idea_votes','staff_recognitions','staff_recognition_claps','climate_surveys','climate_participants','climate_answers'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON %I TO ligasystem_app', t);
    FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('REVOKE ALL ON %I FROM %I', t, r);
      END IF;
    END LOOP;
  END LOOP;
END $$;
