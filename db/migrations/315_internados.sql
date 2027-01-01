-- Visita diária (ADR-734), prevenção de trombose (ADR-735) e sepse no paciente internado (ADR-736).
-- Quem está internado e os sinais vêm dos leitos e das telas que já existem: aqui fica só o que a equipe decide.

-- Uma visita por paciente e dia. Não muda depois de gravada; as metas são fechadas uma a uma.
CREATE TABLE daily_rounds (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  patient_id         uuid NOT NULL,
  reservation_id     uuid NOT NULL,
  round_date         date NOT NULL,
  team               text[] NOT NULL CHECK (cardinality(team) >= 1 AND team <@ ARRAY['medico', 'enfermagem', 'farmacia', 'fisioterapia', 'nutricao', 'psicologia', 'servico_social']),
  summary            text NOT NULL CHECK (length(btrim(summary)) BETWEEN 3 AND 2000),
  expected_discharge date,
  issues             text[] NOT NULL DEFAULT '{}',   -- o que o sistema apontava na hora da visita
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, patient_id, round_date),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  FOREIGN KEY (tenant_id, reservation_id) REFERENCES bed_reservations(tenant_id, id),
  CHECK (expected_discharge IS NULL OR expected_discharge >= round_date)
);
CREATE INDEX daily_rounds_reserva_idx ON daily_rounds (tenant_id, reservation_id);

CREATE TABLE daily_round_goals (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id),
  round_id    uuid NOT NULL,
  patient_id  uuid NOT NULL,
  goal        text NOT NULL CHECK (length(btrim(goal)) BETWEEN 3 AND 200),
  owner       text NOT NULL CHECK (owner IN ('medico', 'enfermagem', 'farmacia', 'fisioterapia', 'nutricao', 'psicologia', 'servico_social')),
  created_by  text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  met         boolean,
  reason      text CHECK (length(btrim(reason)) BETWEEN 3 AND 300),
  closed_by   text,
  closed_at   timestamptz,
  FOREIGN KEY (tenant_id, round_id) REFERENCES daily_rounds(tenant_id, id),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  CHECK ((met IS NULL) = (closed_at IS NULL) AND (met IS NULL) = (closed_by IS NULL)),
  CHECK ((met IS FALSE) = (reason IS NOT NULL))
);
CREATE INDEX daily_round_goals_visita_idx ON daily_round_goals (tenant_id, round_id);
CREATE INDEX daily_round_goals_abertas_idx ON daily_round_goals (tenant_id, patient_id) WHERE closed_at IS NULL;

-- Risco de trombose e de sangramento, com a decisão do médico. Vale a última avaliação.
CREATE TABLE vte_assessments (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES tenants(id),
  patient_id      uuid NOT NULL,
  reservation_id  uuid NOT NULL,
  scale           text NOT NULL CHECK (scale IN ('padua', 'caprini')),
  factors         text[] NOT NULL DEFAULT '{}',
  score           smallint NOT NULL CHECK (score BETWEEN 0 AND 60),
  risk            text NOT NULL CHECK (risk IN ('baixo', 'moderado', 'alto')),
  bleeding        text[] NOT NULL DEFAULT '{}',
  decision        text NOT NULL CHECK (decision IN ('farmacologica', 'mecanica', 'combinada', 'ja_anticoagulado', 'nenhuma')),
  reason          text CHECK (length(btrim(reason)) BETWEEN 5 AND 500),
  professional_id uuid NOT NULL,
  created_by      text NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  FOREIGN KEY (tenant_id, reservation_id) REFERENCES bed_reservations(tenant_id, id),
  FOREIGN KEY (tenant_id, professional_id) REFERENCES professionals(tenant_id, id),
  CHECK (NOT (risk <> 'baixo' AND decision = 'nenhuma' AND reason IS NULL)),
  CHECK (NOT (cardinality(bleeding) > 0 AND decision IN ('farmacologica', 'combinada') AND reason IS NULL))
);
CREATE INDEX vte_assessments_paciente_idx ON vte_assessments (tenant_id, patient_id, created_at DESC);
CREATE INDEX vte_assessments_reserva_idx ON vte_assessments (tenant_id, reservation_id);
CREATE INDEX vte_assessments_medico_idx ON vte_assessments (tenant_id, professional_id);

-- Suspeita de sepse: ou abre o protocolo, ou é afastada com o motivo. Só pode ser completada com o encerramento.
CREATE TABLE sepsis_cases (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES tenants(id),
  code            text NOT NULL,
  patient_id      uuid NOT NULL,
  reservation_id  uuid NOT NULL,
  kind            text NOT NULL CHECK (kind IN ('protocolo', 'afastada')),
  news_id         uuid,
  news_score      smallint,
  zero_at         timestamptz NOT NULL,
  focus           text CHECK (focus IN ('pulmao', 'urina', 'abdome', 'cateter', 'pele', 'ferida', 'sistema_nervoso', 'boca', 'indefinido')),
  neutropenic     boolean NOT NULL DEFAULT false,
  hypotension     boolean NOT NULL DEFAULT false,
  weight_kg       numeric(5,1) CHECK (weight_kg BETWEEN 2 AND 350),
  reason          text CHECK (length(btrim(reason)) BETWEEN 5 AND 500),
  created_by      text NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  confirmed       boolean,
  outcome         text CHECK (outcome IN ('melhora', 'uti', 'obito', 'transferencia', 'outro_diagnostico')),
  closing_note    text CHECK (length(btrim(closing_note)) BETWEEN 3 AND 1000),
  professional_id uuid,
  closed_by       text,
  closed_at       timestamptz,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  FOREIGN KEY (tenant_id, reservation_id) REFERENCES bed_reservations(tenant_id, id),
  FOREIGN KEY (tenant_id, news_id) REFERENCES news_scores(tenant_id, id),
  FOREIGN KEY (tenant_id, professional_id) REFERENCES professionals(tenant_id, id),
  CHECK ((kind = 'protocolo') = (focus IS NOT NULL) AND (kind = 'afastada') = (reason IS NOT NULL)),
  CHECK (kind = 'protocolo' OR closed_at IS NULL),
  CHECK ((closed_at IS NULL) = (confirmed IS NULL) AND (closed_at IS NULL) = (outcome IS NULL) AND (closed_at IS NULL) = (closed_by IS NULL) AND (closed_at IS NULL) = (professional_id IS NULL)),
  CHECK (closing_note IS NULL OR closed_at IS NOT NULL)
);
CREATE UNIQUE INDEX sepsis_cases_aberto_uq ON sepsis_cases (tenant_id, patient_id) WHERE kind = 'protocolo' AND closed_at IS NULL;
CREATE INDEX sepsis_cases_paciente_idx ON sepsis_cases (tenant_id, patient_id, created_at DESC);
CREATE INDEX sepsis_cases_reserva_idx ON sepsis_cases (tenant_id, reservation_id);
CREATE INDEX sepsis_cases_news_idx ON sepsis_cases (tenant_id, news_id) WHERE news_id IS NOT NULL;
CREATE INDEX sepsis_cases_medico_idx ON sepsis_cases (tenant_id, professional_id) WHERE professional_id IS NOT NULL;

-- Etapas do protocolo. Vale o último registro de cada uma: corrigir é registrar de novo.
CREATE TABLE sepsis_steps (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id),
  case_id     uuid NOT NULL,
  step        text NOT NULL CHECK (step IN ('lactato', 'hemocultura', 'antibiotico', 'volume', 'lactato2', 'vasopressor')),
  done_at     timestamptz,
  value       numeric(7,1) CHECK (value >= 0),
  detail      text CHECK (length(btrim(detail)) BETWEEN 2 AND 200),
  reason      text CHECK (length(btrim(reason)) BETWEEN 5 AND 300),
  created_by  text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (tenant_id, case_id) REFERENCES sepsis_cases(tenant_id, id),
  CHECK ((done_at IS NULL) = (reason IS NOT NULL)),
  CHECK (done_at IS NULL OR step NOT IN ('lactato', 'lactato2', 'volume', 'hemocultura') OR value IS NOT NULL),
  CHECK (done_at IS NULL OR step NOT IN ('antibiotico', 'vasopressor') OR detail IS NOT NULL)
);
CREATE INDEX sepsis_steps_caso_idx ON sepsis_steps (tenant_id, case_id, step, created_at DESC);

DO $$
DECLARE t text; r text;
BEGIN
  FOREACH t IN ARRAY ARRAY['daily_rounds', 'vte_assessments', 'sepsis_steps'] LOOP
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION so_insercao()', t || '_guarda', t);
    EXECUTE format('GRANT SELECT, INSERT ON %I TO ligasystem_app', t);
  END LOOP;
  FOREACH t IN ARRAY ARRAY['daily_round_goals', 'sepsis_cases'] LOOP
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION so_completa()', t || '_guarda', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON %I TO ligasystem_app', t);
  END LOOP;
  FOREACH t IN ARRAY ARRAY['daily_rounds', 'daily_round_goals', 'vte_assessments', 'sepsis_cases', 'sepsis_steps'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN EXECUTE format('REVOKE ALL ON %I FROM %I', t, r); END IF;
    END LOOP;
  END LOOP;
END $$;
