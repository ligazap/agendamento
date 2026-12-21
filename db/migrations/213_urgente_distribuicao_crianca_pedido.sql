-- =====================================================================================
-- 213 · Laudo urgente (ADR-272), distribuição de laudos (ADR-273), jejum da criança (ADR-274)
-- e validade do pedido médico (ADR-275)
--  - report_urgencies: exame urgente com o prazo do laudo em horas (só cancelada).
--  - radiologist_competencies e report_assignments: modalidades de cada radiologista e a atribuição dos laudos.
--  - pediatric_fasting_settings: idade máxima e a hora-limite do exame em jejum da criança.
--  - request_validity_settings e appointment_requests: validade do pedido (geral ou por convênio) e o pedido do exame.
--  Só ligasystem_app; sem DELETE.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS report_urgencies (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  appointment_id     uuid NOT NULL,
  reason             text NOT NULL CHECK (reason IN ('internado','pronto_atendimento','suspeita_grave','pre_operatorio','outro')),
  notes              text CHECK (notes IS NULL OR length(btrim(notes)) BETWEEN 3 AND 300),
  deadline_hours     smallint NOT NULL CHECK (deadline_hours BETWEEN 1 AND 72),
  due_at             timestamptz NOT NULL,
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  cancelled_by       text,
  cancelled_at       timestamptz,
  UNIQUE (tenant_id, id),
  CHECK (reason <> 'outro' OR notes IS NOT NULL),
  CHECK (active = (cancelled_at IS NULL)),
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointments(tenant_id, id)
);
CREATE UNIQUE INDEX IF NOT EXISTS report_urgencies_ux ON report_urgencies (tenant_id, appointment_id) WHERE active;

CREATE TABLE IF NOT EXISTS radiologist_competencies (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  professional_id    uuid NOT NULL,
  modality           text NOT NULL CHECK (modality IN ('pet_ct','tomografia','ressonancia','ultrassom','mamografia','outros')),
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  deactivated_by     text,
  deactivated_at     timestamptz,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, professional_id) REFERENCES professionals(tenant_id, id),
  CHECK (active = (deactivated_at IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS radiologist_competencies_ux ON radiologist_competencies (tenant_id, professional_id, modality) WHERE active;
CREATE TABLE IF NOT EXISTS report_assignments (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  appointment_id     uuid NOT NULL,
  professional_id    uuid NOT NULL,
  reason             text CHECK (reason IS NULL OR length(btrim(reason)) BETWEEN 5 AND 300),
  automatic          boolean NOT NULL DEFAULT false,
  assigned_by        text NOT NULL,
  assigned_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointments(tenant_id, id),
  FOREIGN KEY (tenant_id, professional_id) REFERENCES professionals(tenant_id, id)
);
CREATE INDEX IF NOT EXISTS report_assignments_ix ON report_assignments (tenant_id, appointment_id, assigned_at DESC);

CREATE TABLE IF NOT EXISTS pediatric_fasting_settings (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  max_age_years      smallint NOT NULL CHECK (max_age_years BETWEEN 1 AND 17),
  latest_start       time NOT NULL CHECK (latest_start BETWEEN '06:00' AND '14:00'),
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  deactivated_by     text,
  deactivated_at     timestamptz,
  UNIQUE (tenant_id, id),
  CHECK (active = (deactivated_at IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS pediatric_fasting_settings_uma_ativa ON pediatric_fasting_settings (tenant_id) WHERE active;

CREATE TABLE IF NOT EXISTS request_validity_settings (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  insurer_id         uuid,
  validity_days      smallint NOT NULL CHECK (validity_days BETWEEN 7 AND 365),
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  deactivated_by     text,
  deactivated_at     timestamptz,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, insurer_id) REFERENCES insurers(tenant_id, id),
  CHECK (active = (deactivated_at IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS request_validity_settings_ux ON request_validity_settings (tenant_id, coalesce(insurer_id, '00000000-0000-0000-0000-000000000000'::uuid)) WHERE active;
CREATE TABLE IF NOT EXISTS appointment_requests (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  appointment_id     uuid NOT NULL,
  issued_on          date NOT NULL,
  physician          text NOT NULL CHECK (length(btrim(physician)) BETWEEN 3 AND 120),
  recorded_by        text NOT NULL,
  recorded_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointments(tenant_id, id)
);
CREATE INDEX IF NOT EXISTS appointment_requests_ix ON appointment_requests (tenant_id, appointment_id, recorded_at DESC);

-- travas: urgência só cancelada (210); competência e configurações só desativadas (201); atribuição e pedido só inserção (204)
DROP TRIGGER IF EXISTS report_urgencies_guarda ON report_urgencies;
CREATE TRIGGER report_urgencies_guarda BEFORE UPDATE ON report_urgencies FOR EACH ROW EXECUTE FUNCTION periodo_so_cancela();
DROP TRIGGER IF EXISTS radiologist_competencies_guarda ON radiologist_competencies;
CREATE TRIGGER radiologist_competencies_guarda BEFORE UPDATE ON radiologist_competencies FOR EACH ROW EXECUTE FUNCTION regra_so_desativa();
DROP TRIGGER IF EXISTS report_assignments_guarda ON report_assignments;
CREATE TRIGGER report_assignments_guarda BEFORE UPDATE ON report_assignments FOR EACH ROW EXECUTE FUNCTION so_insercao();
DROP TRIGGER IF EXISTS pediatric_fasting_settings_guarda ON pediatric_fasting_settings;
CREATE TRIGGER pediatric_fasting_settings_guarda BEFORE UPDATE ON pediatric_fasting_settings FOR EACH ROW EXECUTE FUNCTION regra_so_desativa();
DROP TRIGGER IF EXISTS request_validity_settings_guarda ON request_validity_settings;
CREATE TRIGGER request_validity_settings_guarda BEFORE UPDATE ON request_validity_settings FOR EACH ROW EXECUTE FUNCTION regra_so_desativa();
DROP TRIGGER IF EXISTS appointment_requests_guarda ON appointment_requests;
CREATE TRIGGER appointment_requests_guarda BEFORE UPDATE ON appointment_requests FOR EACH ROW EXECUTE FUNCTION so_insercao();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['report_urgencies', 'radiologist_competencies', 'report_assignments', 'pediatric_fasting_settings', 'request_validity_settings', 'appointment_requests'] LOOP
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
      FOREACH t IN ARRAY ARRAY['report_urgencies', 'radiologist_competencies', 'report_assignments', 'pediatric_fasting_settings', 'request_validity_settings', 'appointment_requests'] LOOP
        EXECUTE format('REVOKE ALL ON %I FROM %I', t, r);
      END LOOP;
    END IF;
  END LOOP;
END $$;
