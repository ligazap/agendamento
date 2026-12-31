-- Acompanhamento depois da cirurgia (ADR-731), motivos de atraso e suspensão no centro cirúrgico (ADR-732) e análise das reinternações (ADR-733).
-- As listas saem da agenda e do histórico dos leitos: aqui fica só o que a equipe registra.

-- Cada tentativa de contato é uma linha. Do que foi gravado só muda a conduta do sinal de alarme, uma vez.
CREATE TABLE postop_calls (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id         uuid NOT NULL REFERENCES tenants(id),
  surgery_id        uuid NOT NULL,
  milestone         text NOT NULL CHECK (milestone IN ('casa', 'd10', 'd30', 'd90')),
  result            text NOT NULL CHECK (result IN ('falou', 'nao_atendeu', 'sem_contato', 'dispensada')),
  spoke_with        text CHECK (spoke_with IN ('paciente', 'cuidador')),
  answers           jsonb CHECK (jsonb_typeof(answers) = 'object'),
  severity          text CHECK (severity IN ('sem_alarme', 'moderado', 'urgente')),
  alarm_reasons     text[] NOT NULL DEFAULT '{}',
  infection_suspect boolean NOT NULL DEFAULT false,
  due_at            timestamptz,
  readmitted_elsewhere boolean NOT NULL DEFAULT false,   -- contou que ficou internado em outro hospital
  note              text CHECK (length(btrim(note)) BETWEEN 2 AND 1000),
  created_by        text NOT NULL,
  created_at        timestamptz NOT NULL DEFAULT now(),
  handled_at        timestamptz,
  handled_by        text,
  outcome           text CHECK (outcome IN ('orientado', 'consulta_antecipada', 'pronto_atendimento', 'internacao', 'sem_contato')),
  outcome_note      text CHECK (length(btrim(outcome_note)) BETWEEN 3 AND 1000),
  infection_case_id uuid,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, surgery_id) REFERENCES surgeries(tenant_id, id),
  FOREIGN KEY (tenant_id, infection_case_id) REFERENCES infection_cases(tenant_id, id),
  CHECK ((result = 'falou') = (answers IS NOT NULL) AND (result = 'falou') = (severity IS NOT NULL) AND (result = 'falou') = (spoke_with IS NOT NULL)),
  CHECK (result <> 'dispensada' OR note IS NOT NULL),
  CHECK ((coalesce(severity, 'sem_alarme') = 'sem_alarme') = (due_at IS NULL)),
  CHECK ((handled_at IS NULL) = (handled_by IS NULL) AND (handled_at IS NULL) = (outcome IS NULL) AND (handled_at IS NULL) = (outcome_note IS NULL)),
  CHECK (handled_at IS NULL OR due_at IS NOT NULL),
  CHECK (infection_case_id IS NULL OR handled_at IS NOT NULL)
);
CREATE UNIQUE INDEX postop_calls_encerrada_uq ON postop_calls (tenant_id, surgery_id, milestone) WHERE result <> 'nao_atendeu';
CREATE INDEX postop_calls_cirurgia_idx ON postop_calls (tenant_id, surgery_id, created_at);
CREATE INDEX postop_calls_alarme_idx ON postop_calls (tenant_id, due_at) WHERE due_at IS NOT NULL AND handled_at IS NULL;
CREATE INDEX postop_calls_infeccao_idx ON postop_calls (tenant_id, infection_case_id) WHERE infection_case_id IS NOT NULL;

CREATE FUNCTION postop_calls_congelada() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE livres text[] := ARRAY['handled_at', 'handled_by', 'outcome', 'outcome_note', 'infection_case_id'];
BEGIN
  IF OLD.handled_at IS NOT NULL OR (to_jsonb(NEW) - livres) IS DISTINCT FROM (to_jsonb(OLD) - livres) THEN
    RAISE EXCEPTION 'o contato registrado não pode ser alterado' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER postop_calls_congelada BEFORE UPDATE ON postop_calls FOR EACH ROW EXECUTE FUNCTION postop_calls_congelada();

-- Por que a cirurgia atrasou ou foi suspensa. Vale o último registro de cada tipo.
CREATE TABLE surgery_delays (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id),
  surgery_id  uuid NOT NULL,
  kind        text NOT NULL CHECK (kind IN ('atraso', 'suspensao')),
  reason      text NOT NULL CHECK (reason IN ('nao_veio', 'condicao', 'jejum', 'exames', 'equipe', 'anestesia', 'sala', 'material', 'leito', 'convenio', 'emergencia', 'desistiu', 'outro')),
  note        text CHECK (length(btrim(note)) BETWEEN 3 AND 500),
  created_by  text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (tenant_id, surgery_id) REFERENCES surgeries(tenant_id, id),
  CHECK (reason <> 'outro' OR note IS NOT NULL)
);
CREATE INDEX surgery_delays_cirurgia_idx ON surgery_delays (tenant_id, surgery_id, kind, created_at DESC);

-- Análise da volta ao hospital em até 30 dias. Vale a última de cada internação.
ALTER TABLE bed_reservations ADD CONSTRAINT bed_reservations_tenant_id_id_key UNIQUE (tenant_id, id);
CREATE TABLE readmission_reviews (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES tenants(id),
  reservation_id  uuid NOT NULL,   -- a internação nova
  previous_id     uuid NOT NULL,   -- a que terminou antes
  kind            text NOT NULL CHECK (kind IN ('planejada', 'relacionada', 'sem_relacao')),
  cause           text CHECK (cause IN ('infeccao', 'complicacao_cirurgica', 'toxicidade', 'progressao', 'alta_cedo', 'sem_seguimento', 'remedio', 'outra')),
  avoidable       text CHECK (avoidable IN ('sim', 'nao', 'incerto')),
  note            text CHECK (length(btrim(note)) BETWEEN 3 AND 1000),
  created_by      text NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (tenant_id, reservation_id) REFERENCES bed_reservations(tenant_id, id),
  FOREIGN KEY (tenant_id, previous_id) REFERENCES bed_reservations(tenant_id, id),
  CHECK (reservation_id <> previous_id),
  CHECK ((kind = 'relacionada') = (cause IS NOT NULL) AND (kind = 'relacionada') = (avoidable IS NOT NULL)),
  CHECK (cause IS DISTINCT FROM 'outra' OR note IS NOT NULL)
);
CREATE INDEX readmission_reviews_internacao_idx ON readmission_reviews (tenant_id, reservation_id, created_at DESC);
CREATE INDEX readmission_reviews_anterior_idx ON readmission_reviews (tenant_id, previous_id);

DO $$
DECLARE t text; r text;
BEGIN
  FOREACH t IN ARRAY ARRAY['surgery_delays', 'readmission_reviews'] LOOP
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION so_insercao()', t || '_guarda', t);
    EXECUTE format('GRANT SELECT, INSERT ON %I TO ligasystem_app', t);
  END LOOP;
  GRANT SELECT, INSERT, UPDATE ON postop_calls TO ligasystem_app;
  FOREACH t IN ARRAY ARRAY['postop_calls', 'surgery_delays', 'readmission_reviews'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN EXECUTE format('REVOKE ALL ON %I FROM %I', t, r); END IF;
    END LOOP;
  END LOOP;
END $$;
