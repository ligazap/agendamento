-- =====================================================================================
-- 247 · Recepção, fila e cadastro (ADR-557 a 566)
--  - call_panels.voice: a TV fala a senha chamada (ADR-557).
--  - queue_tickets.walk_in e printed_count: chegada sem agendamento (ADR-558) e 2ª via da senha impressa (ADR-560).
--  - queue_wait_limits: minutos de espera a partir dos quais a senha vira "espera longa", padrão e por sala (ADR-559).
--  - patients_data: documento estrangeiro e nacionalidade (ADR-561), origem do paciente (ADR-562) e a data de adesão
--    ao plano (ADR-563).
--  - insurer_waiting_periods: carências por convênio, plano e tipo de atendimento (ADR-563).
--  - professional_delays: atraso do médico no dia (ADR-564).
--  - first_visit_kits: orientações da primeira consulta, geral e por especialidade (ADR-565).
--  - patient_messages.kind ganha 'atraso' e 'kit'.
--  - checkin_kiosks.survey e kiosk_feedback: avaliação da recepção no totem, anônima (ADR-566).
--  Só ligasystem_app; sem DELETE.
-- =====================================================================================
ALTER TABLE call_panels ADD COLUMN IF NOT EXISTS voice boolean NOT NULL DEFAULT false;
ALTER TABLE queue_tickets ADD COLUMN IF NOT EXISTS walk_in boolean NOT NULL DEFAULT false;
ALTER TABLE queue_tickets ADD COLUMN IF NOT EXISTS printed_count integer NOT NULL DEFAULT 0;
ALTER TABLE checkin_kiosks ADD COLUMN IF NOT EXISTS survey boolean NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS queue_wait_limits (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenants(id),
  room_id      uuid,
  minutes      integer CHECK (minutes IS NULL OR minutes BETWEEN 5 AND 240),   -- nulo na sala = usa o padrão
  CHECK (room_id IS NOT NULL OR minutes IS NOT NULL),
  updated_by   text NOT NULL,
  updated_at   timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, room_id) REFERENCES rooms (tenant_id, id)
);
CREATE UNIQUE INDEX IF NOT EXISTS queue_wait_limits_ux ON queue_wait_limits (tenant_id, coalesce(room_id, '00000000-0000-0000-0000-000000000000'::uuid));

ALTER TABLE patients_data ADD COLUMN IF NOT EXISTS foreign_doc_type text,
  ADD COLUMN IF NOT EXISTS foreign_doc_number text,
  ADD COLUMN IF NOT EXISTS nationality text,
  ADD COLUMN IF NOT EXISTS origin text,
  ADD COLUMN IF NOT EXISTS origin_detail text,
  ADD COLUMN IF NOT EXISTS card_since date;
DO $$ BEGIN
  ALTER TABLE patients_data DROP CONSTRAINT IF EXISTS patients_data_foreign_doc_chk;
  ALTER TABLE patients_data ADD CONSTRAINT patients_data_foreign_doc_chk CHECK (
    (foreign_doc_type IS NULL) = (foreign_doc_number IS NULL)
    AND (foreign_doc_type IS NULL OR foreign_doc_type IN ('passaporte','crnm','outro'))
    AND (foreign_doc_number IS NULL OR foreign_doc_number ~ '^[A-Z0-9./-]{3,30}$')
    AND (nationality IS NULL OR length(btrim(nationality)) BETWEEN 2 AND 60));
  ALTER TABLE patients_data DROP CONSTRAINT IF EXISTS patients_data_origin_chk;
  ALTER TABLE patients_data ADD CONSTRAINT patients_data_origin_chk CHECK (
    (origin IS NULL OR origin IN ('indicacao_medica','convenio','paciente_familia','site','redes_sociais','google','whatsapp','outro_hospital','evento','outro'))
    AND (origin_detail IS NULL OR length(btrim(origin_detail)) BETWEEN 2 AND 120));
END $$;
CREATE UNIQUE INDEX IF NOT EXISTS patients_data_foreign_doc_ux ON patients_data (tenant_id, foreign_doc_type, foreign_doc_number)
  WHERE foreign_doc_number IS NOT NULL AND merged_into IS NULL;
CREATE INDEX IF NOT EXISTS patients_data_origin_idx ON patients_data (tenant_id, origin) WHERE origin IS NOT NULL;

CREATE TABLE IF NOT EXISTS insurer_waiting_periods (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES tenants(id),
  insurer_id     uuid NOT NULL,
  plan_id        uuid,
  category       text NOT NULL CHECK (category IN ('todos','consulta','exame','cirurgia','medicacao')),
  days           integer NOT NULL CHECK (days BETWEEN 1 AND 730),
  note           text CHECK (note IS NULL OR length(btrim(note)) BETWEEN 2 AND 200),
  active         boolean NOT NULL DEFAULT true,
  created_by     text NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  deactivated_by text,
  deactivated_at timestamptz,
  FOREIGN KEY (tenant_id, insurer_id) REFERENCES insurers (tenant_id, id),
  FOREIGN KEY (tenant_id, plan_id) REFERENCES insurance_plans (tenant_id, id),
  CHECK ((deactivated_at IS NULL) = (deactivated_by IS NULL) AND (active = (deactivated_at IS NULL)))
);
CREATE UNIQUE INDEX IF NOT EXISTS insurer_waiting_periods_ux ON insurer_waiting_periods
  (tenant_id, insurer_id, coalesce(plan_id, '00000000-0000-0000-0000-000000000000'::uuid), category) WHERE active;

CREATE TABLE IF NOT EXISTS professional_delays (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES tenants(id),
  professional_id uuid NOT NULL,
  day             date NOT NULL,
  minutes         integer NOT NULL CHECK (minutes BETWEEN 5 AND 300),
  reason          text CHECK (reason IS NULL OR length(btrim(reason)) BETWEEN 3 AND 200),
  created_by      text NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  cleared_by      text,
  cleared_at      timestamptz,
  FOREIGN KEY (tenant_id, professional_id) REFERENCES professionals (tenant_id, id),
  CHECK ((cleared_at IS NULL) = (cleared_by IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS professional_delays_ux ON professional_delays (tenant_id, professional_id, day) WHERE cleared_at IS NULL;
CREATE INDEX IF NOT EXISTS professional_delays_day_idx ON professional_delays (tenant_id, day);

CREATE TABLE IF NOT EXISTS first_visit_kits (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenants(id),
  specialty_id  uuid,
  body          text NOT NULL CHECK (length(btrim(body)) BETWEEN 10 AND 2000),
  active        boolean NOT NULL DEFAULT true,
  updated_by    text NOT NULL,
  updated_at    timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, specialty_id) REFERENCES specialties (tenant_id, id)
);
CREATE UNIQUE INDEX IF NOT EXISTS first_visit_kits_ux ON first_visit_kits (tenant_id, coalesce(specialty_id, '00000000-0000-0000-0000-000000000000'::uuid));

DO $$ BEGIN
  ALTER TABLE patient_messages DROP CONSTRAINT IF EXISTS patient_messages_kind_check;
  ALTER TABLE patient_messages ADD CONSTRAINT patient_messages_kind_check CHECK (kind IN ('carteirinha','aniversario','atraso','kit','outro'));
END $$;

CREATE TABLE IF NOT EXISTS kiosk_feedback (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id),
  kiosk_id    uuid NOT NULL REFERENCES checkin_kiosks(id),
  score       integer NOT NULL CHECK (score BETWEEN 1 AND 5),
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS kiosk_feedback_idx ON kiosk_feedback (tenant_id, created_at DESC);

DO $$
DECLARE t text; r text;
BEGIN
  FOREACH t IN ARRAY ARRAY['queue_wait_limits','insurer_waiting_periods','professional_delays','first_visit_kits','kiosk_feedback'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON %I TO ligasystem_app', t);
    FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN EXECUTE format('REVOKE ALL ON %I FROM %I', t, r); END IF;
    END LOOP;
  END LOOP;
END $$;
