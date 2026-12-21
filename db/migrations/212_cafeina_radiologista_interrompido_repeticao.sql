-- =====================================================================================
-- 212 · Cafeína antes do estresse (ADR-268), radiologista no contraste (ADR-269), exame interrompido (ADR-270)
-- e repetição de imagem (ADR-271)
--  - procedures.caffeine_free_hours e caffeine_checks: horas sem cafeína e a conferência antes do check-in.
--  - contrast_supervision_settings e radiologist_shifts: modalidades e os plantões do radiologista (só cancelados).
--  - exam_interruptions: exame interrompido e a remarcação (só o fechamento muda, uma vez).
--  - retake_settings e image_retakes: meta da taxa de repetição e as imagens repetidas.
--  Só ligasystem_app; sem DELETE.
-- =====================================================================================
ALTER TABLE procedures ADD COLUMN IF NOT EXISTS caffeine_free_hours smallint CHECK (caffeine_free_hours IS NULL OR caffeine_free_hours BETWEEN 6 AND 72);

CREATE TABLE IF NOT EXISTS caffeine_checks (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  appointment_id     uuid NOT NULL,
  last_intake_at     timestamptz,
  required_hours     smallint NOT NULL CHECK (required_hours BETWEEN 6 AND 72),
  released           boolean NOT NULL,
  recorded_by        text NOT NULL,
  recorded_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointments(tenant_id, id),
  CHECK (released = (last_intake_at IS NULL OR recorded_at - last_intake_at >= make_interval(hours => required_hours)))
);
CREATE INDEX IF NOT EXISTS caffeine_checks_ix ON caffeine_checks (tenant_id, appointment_id, recorded_at DESC);

CREATE TABLE IF NOT EXISTS contrast_supervision_settings (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  modalities         text[] NOT NULL CHECK (cardinality(modalities) BETWEEN 1 AND 2
                       AND modalities <@ ARRAY['tomografia','ressonancia']::text[]),
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  deactivated_by     text,
  deactivated_at     timestamptz,
  UNIQUE (tenant_id, id),
  CHECK (active = (deactivated_at IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS contrast_supervision_settings_uma_ativa ON contrast_supervision_settings (tenant_id) WHERE active;
CREATE TABLE IF NOT EXISTS radiologist_shifts (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  radiologist        text NOT NULL CHECK (length(btrim(radiologist)) BETWEEN 3 AND 120),
  starts_at          timestamptz NOT NULL,
  ends_at            timestamptz NOT NULL,
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  cancelled_by       text,
  cancelled_at       timestamptz,
  UNIQUE (tenant_id, id),
  CHECK (ends_at > starts_at AND ends_at <= starts_at + interval '14 hours'),
  CHECK (active = (cancelled_at IS NULL))
);
CREATE INDEX IF NOT EXISTS radiologist_shifts_inicio_ix ON radiologist_shifts (tenant_id, starts_at) WHERE active;

CREATE TABLE IF NOT EXISTS exam_interruptions (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  appointment_id     uuid NOT NULL,
  patient_id         uuid NOT NULL,
  procedure_id       uuid NOT NULL,
  reason             text NOT NULL CHECK (reason IN ('claustrofobia','movimento','reacao_contraste','mal_estar','falha_equipamento','outro')),
  notes              text CHECK (notes IS NULL OR length(btrim(notes)) BETWEEN 3 AND 500),
  recorded_by        text NOT NULL,
  recorded_at        timestamptz NOT NULL DEFAULT now(),
  closed_status      text CHECK (closed_status IN ('remarcado','dispensado')),
  closed_appointment_id uuid,
  closed_reason      text CHECK (closed_reason IS NULL OR length(btrim(closed_reason)) BETWEEN 5 AND 300),
  closed_by          text,
  closed_at          timestamptz,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, appointment_id),
  CHECK (reason <> 'outro' OR notes IS NOT NULL),
  CHECK ((closed_status IS NULL) = (closed_at IS NULL)),
  CHECK (closed_status IS DISTINCT FROM 'remarcado' OR closed_appointment_id IS NOT NULL),
  CHECK (closed_status IS DISTINCT FROM 'dispensado' OR closed_reason IS NOT NULL),
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointments(tenant_id, id),
  FOREIGN KEY (tenant_id, closed_appointment_id) REFERENCES appointments(tenant_id, id),
  FOREIGN KEY (tenant_id, procedure_id) REFERENCES procedures(tenant_id, id),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id)
);
CREATE INDEX IF NOT EXISTS exam_interruptions_abertas_ix ON exam_interruptions (tenant_id, patient_id, procedure_id) WHERE closed_status IS NULL;

CREATE OR REPLACE FUNCTION interrupcao_so_fecha() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF OLD.closed_status IS NOT NULL
     OR (to_jsonb(NEW) - ARRAY['closed_status','closed_appointment_id','closed_reason','closed_by','closed_at'])
        <> (to_jsonb(OLD) - ARRAY['closed_status','closed_appointment_id','closed_reason','closed_by','closed_at']) THEN
    RAISE EXCEPTION 'exame interrompido: só o fechamento muda, uma vez' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

CREATE TABLE IF NOT EXISTS retake_settings (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  target_percent     numeric(4,1) NOT NULL CHECK (target_percent BETWEEN 1 AND 30),
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  deactivated_by     text,
  deactivated_at     timestamptz,
  UNIQUE (tenant_id, id),
  CHECK (active = (deactivated_at IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS retake_settings_uma_ativa ON retake_settings (tenant_id) WHERE active;
CREATE TABLE IF NOT EXISTS image_retakes (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  appointment_id     uuid NOT NULL,
  reason             text NOT NULL CHECK (reason IN ('posicionamento','movimento','exposicao','artefato','equipamento','outro')),
  images             smallint NOT NULL CHECK (images BETWEEN 1 AND 20),
  technician         text NOT NULL CHECK (length(btrim(technician)) BETWEEN 3 AND 120),
  notes              text CHECK (notes IS NULL OR length(btrim(notes)) BETWEEN 3 AND 300),
  recorded_by        text NOT NULL,
  recorded_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CHECK (reason <> 'outro' OR notes IS NOT NULL),
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointments(tenant_id, id)
);
CREATE INDEX IF NOT EXISTS image_retakes_ix ON image_retakes (tenant_id, recorded_at);

-- travas: conferência e repetição só inserção (204); configurações só desativadas (201); plantão só cancelado (210)
DROP TRIGGER IF EXISTS caffeine_checks_guarda ON caffeine_checks;
CREATE TRIGGER caffeine_checks_guarda BEFORE UPDATE ON caffeine_checks FOR EACH ROW EXECUTE FUNCTION so_insercao();
DROP TRIGGER IF EXISTS contrast_supervision_settings_guarda ON contrast_supervision_settings;
CREATE TRIGGER contrast_supervision_settings_guarda BEFORE UPDATE ON contrast_supervision_settings FOR EACH ROW EXECUTE FUNCTION regra_so_desativa();
DROP TRIGGER IF EXISTS radiologist_shifts_guarda ON radiologist_shifts;
CREATE TRIGGER radiologist_shifts_guarda BEFORE UPDATE ON radiologist_shifts FOR EACH ROW EXECUTE FUNCTION periodo_so_cancela();
DROP TRIGGER IF EXISTS exam_interruptions_guarda ON exam_interruptions;
CREATE TRIGGER exam_interruptions_guarda BEFORE UPDATE ON exam_interruptions FOR EACH ROW EXECUTE FUNCTION interrupcao_so_fecha();
DROP TRIGGER IF EXISTS retake_settings_guarda ON retake_settings;
CREATE TRIGGER retake_settings_guarda BEFORE UPDATE ON retake_settings FOR EACH ROW EXECUTE FUNCTION regra_so_desativa();
DROP TRIGGER IF EXISTS image_retakes_guarda ON image_retakes;
CREATE TRIGGER image_retakes_guarda BEFORE UPDATE ON image_retakes FOR EACH ROW EXECUTE FUNCTION so_insercao();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['caffeine_checks', 'contrast_supervision_settings', 'radiologist_shifts', 'exam_interruptions', 'retake_settings', 'image_retakes'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON %I TO ligasystem_app', t);
  END LOOP;
END $$;
DO $$
DECLARE r text; t text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      FOREACH t IN ARRAY ARRAY['caffeine_checks', 'contrast_supervision_settings', 'radiologist_shifts', 'exam_interruptions', 'retake_settings', 'image_retakes'] LOOP
        EXECUTE format('REVOKE ALL ON %I FROM %I', t, r);
      END LOOP;
    END IF;
  END LOOP;
END $$;
