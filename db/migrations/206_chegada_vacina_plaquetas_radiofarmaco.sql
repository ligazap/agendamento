-- =====================================================================================
-- 206 · Horário de chegada (ADR-244), vacina antes do PET-CT (ADR-245), plaquetas antes da biópsia (ADR-246)
-- e entrega do radiofármaco (ADR-247)
--  - arrival_rules: quantos minutos antes o paciente chega, por procedimento.
--  - pet_vaccine_settings / pet_vaccine_acks: janela da vacina recente e a ciência da equipe (braço da injeção).
--  - platelet_settings / platelet_releases: plaquetas mínimas e a validade do hemograma; a liberação médica.
--  - radiopharm_settings / radiopharm_deliveries: validade de uso da dose e as entregas com o número de doses.
--  Só ligasystem_app; sem DELETE.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS arrival_rules (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  procedure_id       uuid NOT NULL,
  minutes_before     smallint NOT NULL CHECK (minutes_before BETWEEN 5 AND 240),
  reason             text NOT NULL CHECK (length(btrim(reason)) BETWEEN 3 AND 200),
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  deactivated_by     text,
  deactivated_at     timestamptz,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, procedure_id) REFERENCES procedures(tenant_id, id),
  CHECK (active = (deactivated_at IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS arrival_rules_ux ON arrival_rules (tenant_id, procedure_id) WHERE active;

CREATE TABLE IF NOT EXISTS pet_vaccine_settings (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  window_days        smallint NOT NULL CHECK (window_days BETWEEN 3 AND 90),
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  deactivated_by     text,
  deactivated_at     timestamptz,
  UNIQUE (tenant_id, id),
  CHECK (active = (deactivated_at IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS pet_vaccine_settings_uma_ativa ON pet_vaccine_settings (tenant_id) WHERE active;
CREATE TABLE IF NOT EXISTS pet_vaccine_acks (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  appointment_id     uuid NOT NULL,
  patient_id         uuid NOT NULL,
  vaccines           jsonb NOT NULL,                          -- [{vacina, em, local}] no momento da ciência
  injection_arm      text NOT NULL CHECK (injection_arm IN ('esquerdo','direito','outro')),
  notes              text CHECK (notes IS NULL OR length(btrim(notes)) BETWEEN 3 AND 500),
  acknowledged_by    text NOT NULL,
  acknowledged_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id), UNIQUE (tenant_id, appointment_id),
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointments(tenant_id, id),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id)
);

CREATE TABLE IF NOT EXISTS platelet_settings (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  min_count          integer NOT NULL CHECK (min_count BETWEEN 20000 AND 150000),
  max_days           smallint NOT NULL CHECK (max_days BETWEEN 1 AND 30),
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  deactivated_by     text,
  deactivated_at     timestamptz,
  UNIQUE (tenant_id, id),
  CHECK (active = (deactivated_at IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS platelet_settings_uma_ativa ON platelet_settings (tenant_id) WHERE active;
CREATE TABLE IF NOT EXISTS platelet_releases (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  appointment_id     uuid NOT NULL,
  platelet_count     integer,                                 -- o valor no momento (nulo: sem hemograma)
  physician          text NOT NULL CHECK (length(btrim(physician)) BETWEEN 3 AND 120),
  reason             text NOT NULL CHECK (length(btrim(reason)) BETWEEN 5 AND 500),
  released_by        text NOT NULL,
  released_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id), UNIQUE (tenant_id, appointment_id),
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointments(tenant_id, id)
);

CREATE TABLE IF NOT EXISTS radiopharm_settings (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  usable_hours       smallint NOT NULL CHECK (usable_hours BETWEEN 1 AND 12),
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  deactivated_by     text,
  deactivated_at     timestamptz,
  UNIQUE (tenant_id, id),
  CHECK (active = (deactivated_at IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS radiopharm_settings_uma_ativa ON radiopharm_settings (tenant_id) WHERE active;
CREATE TABLE IF NOT EXISTS radiopharm_deliveries (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  arrives_at         timestamptz NOT NULL,
  doses              smallint NOT NULL CHECK (doses BETWEEN 1 AND 100),
  supplier           text CHECK (supplier IS NULL OR length(btrim(supplier)) BETWEEN 2 AND 120),
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  cancelled_by       text,
  cancelled_at       timestamptz,
  UNIQUE (tenant_id, id),
  CHECK (active = (cancelled_at IS NULL))
);
CREATE INDEX IF NOT EXISTS radiopharm_deliveries_ix ON radiopharm_deliveries (tenant_id, arrives_at) WHERE active;

-- regras e configurações: só desativadas (migration 201); ciência e liberação: só inserção (migration 204)
DROP TRIGGER IF EXISTS arrival_rules_guarda ON arrival_rules;
CREATE TRIGGER arrival_rules_guarda BEFORE UPDATE ON arrival_rules FOR EACH ROW EXECUTE FUNCTION regra_so_desativa();
DROP TRIGGER IF EXISTS pet_vaccine_settings_guarda ON pet_vaccine_settings;
CREATE TRIGGER pet_vaccine_settings_guarda BEFORE UPDATE ON pet_vaccine_settings FOR EACH ROW EXECUTE FUNCTION regra_so_desativa();
DROP TRIGGER IF EXISTS platelet_settings_guarda ON platelet_settings;
CREATE TRIGGER platelet_settings_guarda BEFORE UPDATE ON platelet_settings FOR EACH ROW EXECUTE FUNCTION regra_so_desativa();
DROP TRIGGER IF EXISTS radiopharm_settings_guarda ON radiopharm_settings;
CREATE TRIGGER radiopharm_settings_guarda BEFORE UPDATE ON radiopharm_settings FOR EACH ROW EXECUTE FUNCTION regra_so_desativa();
DROP TRIGGER IF EXISTS pet_vaccine_acks_guarda ON pet_vaccine_acks;
CREATE TRIGGER pet_vaccine_acks_guarda BEFORE UPDATE ON pet_vaccine_acks FOR EACH ROW EXECUTE FUNCTION so_insercao();
DROP TRIGGER IF EXISTS platelet_releases_guarda ON platelet_releases;
CREATE TRIGGER platelet_releases_guarda BEFORE UPDATE ON platelet_releases FOR EACH ROW EXECUTE FUNCTION so_insercao();

CREATE OR REPLACE FUNCTION radiopharm_deliveries_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF (to_jsonb(NEW) - ARRAY['active','cancelled_at','cancelled_by']) <> (to_jsonb(OLD) - ARRAY['active','cancelled_at','cancelled_by'])
     OR NOT OLD.active OR NEW.active THEN
    RAISE EXCEPTION 'entrega do radiofármaco: só é cancelada' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS radiopharm_deliveries_guarda ON radiopharm_deliveries;
CREATE TRIGGER radiopharm_deliveries_guarda BEFORE UPDATE ON radiopharm_deliveries FOR EACH ROW EXECUTE FUNCTION radiopharm_deliveries_guarda();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['arrival_rules', 'pet_vaccine_settings', 'pet_vaccine_acks', 'platelet_settings', 'platelet_releases',
                           'radiopharm_settings', 'radiopharm_deliveries'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON arrival_rules, pet_vaccine_settings, pet_vaccine_acks, platelet_settings, platelet_releases,
  radiopharm_settings, radiopharm_deliveries TO ligasystem_app;
DO $$
DECLARE r text; t text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      FOREACH t IN ARRAY ARRAY['arrival_rules', 'pet_vaccine_settings', 'pet_vaccine_acks', 'platelet_settings', 'platelet_releases',
                               'radiopharm_settings', 'radiopharm_deliveries'] LOOP
        EXECUTE format('REVOKE ALL ON %I FROM %I', t, r);
      END LOOP;
    END IF;
  END LOOP;
END $$;
