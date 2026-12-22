-- =====================================================================================
-- 228 · PMOC (ADR-340), controle de pragas (ADR-341), extintores e brigada (ADR-342), plano de alta (ADR-343) e
-- transporte interno (ADR-344)
--  - hvac_units e hvac_services.  - pest_services e pest_sightings.  - fire_extinguishers, extinguisher_services,
--    brigade_trainings e fire_drills.  - discharge_plans e discharge_plan_items.  - internal_transports.
--  Só ligasystem_app; sem DELETE.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS hvac_units (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  code               text NOT NULL CHECK (length(btrim(code)) BETWEEN 2 AND 30),
  location           text NOT NULL CHECK (length(btrim(location)) BETWEEN 2 AND 120),
  kind               text NOT NULL CHECK (kind IN ('split','central','fan_coil','self','janela')),
  capacity_btu       integer NOT NULL CHECK (capacity_btu BETWEEN 5000 AND 2000000),
  critical_area      boolean NOT NULL,
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  deactivated_by     text,
  deactivated_at     timestamptz,
  UNIQUE (tenant_id, id),
  CHECK (active = (deactivated_at IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS hvac_units_code_ux ON hvac_units (tenant_id, upper(btrim(code))) WHERE active;

CREATE TABLE IF NOT EXISTS hvac_services (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  unit_id            uuid NOT NULL,
  kind               text NOT NULL CHECK (kind IN ('limpeza_filtro','preventiva','analise_ar','corretiva')),
  done_on            date NOT NULL,
  technician         text NOT NULL CHECK (length(btrim(technician)) BETWEEN 3 AND 120),
  co2_ppm            integer CHECK (co2_ppm IS NULL OR co2_ppm BETWEEN 200 AND 10000),
  fungi_ufc          integer CHECK (fungi_ufc IS NULL OR fungi_ufc BETWEEN 0 AND 100000),
  conforming         boolean NOT NULL,
  notes              text CHECK (notes IS NULL OR length(btrim(notes)) BETWEEN 3 AND 500),
  recorded_by        text NOT NULL,
  recorded_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CHECK ((kind = 'analise_ar') = (co2_ppm IS NOT NULL AND fungi_ufc IS NOT NULL)),
  CHECK (kind <> 'analise_ar' OR conforming = (co2_ppm <= 1000 AND fungi_ufc <= 750)),
  CHECK (conforming OR notes IS NOT NULL),
  CHECK (kind <> 'corretiva' OR notes IS NOT NULL),
  FOREIGN KEY (tenant_id, unit_id) REFERENCES hvac_units(tenant_id, id)
);
CREATE INDEX IF NOT EXISTS hvac_services_ix ON hvac_services (tenant_id, unit_id, kind, done_on DESC);

CREATE TABLE IF NOT EXISTS pest_services (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  company            text NOT NULL CHECK (length(btrim(company)) BETWEEN 3 AND 120),
  sanitary_license   text NOT NULL CHECK (length(btrim(sanitary_license)) BETWEEN 3 AND 40),
  done_on            date NOT NULL,
  valid_until        date NOT NULL,
  areas              text[] NOT NULL CHECK (cardinality(areas) >= 1),
  products           text NOT NULL CHECK (length(btrim(products)) BETWEEN 3 AND 300),
  recorded_by        text NOT NULL,
  recorded_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CHECK (valid_until > done_on AND valid_until <= done_on + 180)
);
CREATE INDEX IF NOT EXISTS pest_services_ix ON pest_services (tenant_id, done_on DESC);

CREATE TABLE IF NOT EXISTS pest_sightings (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  area               text NOT NULL CHECK (length(btrim(area)) BETWEEN 2 AND 80),
  pest               text NOT NULL CHECK (pest IN ('barata','roedor','formiga','mosca','mosquito','pombo','escorpiao','outro')),
  seen_at            timestamptz NOT NULL,
  description        text CHECK (description IS NULL OR length(btrim(description)) BETWEEN 3 AND 300),
  reported_by        text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  resolved_at        timestamptz,
  resolved_by        text,
  resolution         text CHECK (resolution IS NULL OR length(btrim(resolution)) BETWEEN 3 AND 300),
  UNIQUE (tenant_id, id),
  CHECK ((resolved_at IS NULL) = (resolved_by IS NULL) AND (resolved_at IS NULL) = (resolution IS NULL)),
  CHECK (resolved_at IS NULL OR resolved_at >= seen_at)
);
CREATE INDEX IF NOT EXISTS pest_sightings_ix ON pest_sightings (tenant_id, seen_at DESC);

CREATE TABLE IF NOT EXISTS fire_extinguishers (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  code               text NOT NULL CHECK (length(btrim(code)) BETWEEN 2 AND 30),
  location           text NOT NULL CHECK (length(btrim(location)) BETWEEN 2 AND 120),
  agent              text NOT NULL CHECK (agent IN ('agua','pqs_bc','pqs_abc','co2','espuma')),
  capacity_kg        numeric(4,1) NOT NULL CHECK (capacity_kg BETWEEN 1 AND 100),
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  deactivated_by     text,
  deactivated_at     timestamptz,
  UNIQUE (tenant_id, id),
  CHECK (active = (deactivated_at IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS fire_extinguishers_code_ux ON fire_extinguishers (tenant_id, upper(btrim(code))) WHERE active;

CREATE TABLE IF NOT EXISTS extinguisher_services (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  extinguisher_id    uuid NOT NULL,
  kind               text NOT NULL CHECK (kind IN ('inspecao','recarga','teste_hidrostatico')),
  done_on            date NOT NULL,
  conforming         boolean NOT NULL,
  notes              text CHECK (notes IS NULL OR length(btrim(notes)) BETWEEN 3 AND 300),
  recorded_by        text NOT NULL,
  recorded_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CHECK (conforming OR notes IS NOT NULL),
  FOREIGN KEY (tenant_id, extinguisher_id) REFERENCES fire_extinguishers(tenant_id, id)
);
CREATE INDEX IF NOT EXISTS extinguisher_services_ix ON extinguisher_services (tenant_id, extinguisher_id, kind, done_on DESC);

CREATE TABLE IF NOT EXISTS brigade_trainings (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  staff_id           uuid NOT NULL,
  trained_on         date NOT NULL,
  hours              numeric(4,1) NOT NULL CHECK (hours BETWEEN 4 AND 40),
  level              text NOT NULL CHECK (level IN ('basico','intermediario','avancado')),
  valid_until        date NOT NULL,
  recorded_by        text NOT NULL,
  recorded_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CHECK (valid_until = trained_on + 365),
  FOREIGN KEY (tenant_id, staff_id) REFERENCES staff_members(tenant_id, id)
);
CREATE INDEX IF NOT EXISTS brigade_trainings_ix ON brigade_trainings (tenant_id, staff_id, trained_on DESC);

CREATE TABLE IF NOT EXISTS fire_drills (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  held_on            date NOT NULL,
  scenario           text NOT NULL CHECK (length(btrim(scenario)) BETWEEN 3 AND 200),
  participants       integer NOT NULL CHECK (participants BETWEEN 1 AND 5000),
  evacuation_minutes numeric(5,1) NOT NULL CHECK (evacuation_minutes > 0 AND evacuation_minutes <= 240),
  findings           text CHECK (findings IS NULL OR length(btrim(findings)) BETWEEN 3 AND 500),
  recorded_by        text NOT NULL,
  recorded_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);

CREATE TABLE IF NOT EXISTS discharge_plans (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  patient_id         uuid NOT NULL,
  admitted_on        date NOT NULL,
  expected_on        date NOT NULL,
  needs              text[] NOT NULL CHECK (cardinality(needs) >= 1),
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  discharged_at      timestamptz,
  discharged_by      text,
  pending_reason     text CHECK (pending_reason IS NULL OR length(btrim(pending_reason)) BETWEEN 3 AND 300),
  UNIQUE (tenant_id, id),
  CHECK (expected_on >= admitted_on),
  CHECK ((discharged_at IS NULL) = (discharged_by IS NULL)),
  CHECK (discharged_at IS NOT NULL OR pending_reason IS NULL),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id)
);
CREATE UNIQUE INDEX IF NOT EXISTS discharge_plans_aberto_ux ON discharge_plans (tenant_id, patient_id) WHERE discharged_at IS NULL;

CREATE TABLE IF NOT EXISTS discharge_plan_items (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  plan_id            uuid NOT NULL,
  item               text NOT NULL CHECK (item IN ('orientacao_medicamentos','receitas','retorno_agendado','exames_pendentes','home_care','transporte','oxigenio_domiciliar','curativos','educacao_cuidador','assistencia_social')),
  notes              text CHECK (notes IS NULL OR length(btrim(notes)) BETWEEN 2 AND 300),
  done_by            text NOT NULL,
  done_at            timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, plan_id, item),
  FOREIGN KEY (tenant_id, plan_id) REFERENCES discharge_plans(tenant_id, id)
);

CREATE TABLE IF NOT EXISTS internal_transports (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  patient_id         uuid NOT NULL,
  origin             text NOT NULL CHECK (length(btrim(origin)) BETWEEN 2 AND 80),
  destination        text NOT NULL CHECK (length(btrim(destination)) BETWEEN 2 AND 80),
  reason             text NOT NULL CHECK (reason IN ('exame','cirurgia','transferencia_leito','uti','alta','outro')),
  priority           text NOT NULL CHECK (priority IN ('rotina','urgente')),
  risk               text NOT NULL CHECK (risk IN ('baixo','medio','alto')),
  mode               text NOT NULL CHECK (mode IN ('deambulando','cadeira','maca','leito')),
  escort             text CHECK (escort IS NULL OR escort IN ('tecnico','enfermeiro','medico')),
  requested_by       text NOT NULL,
  requested_at       timestamptz NOT NULL DEFAULT now(),
  porter             text CHECK (porter IS NULL OR length(btrim(porter)) BETWEEN 3 AND 120),
  started_at         timestamptz,
  arrived_at         timestamptz,
  cancelled_at       timestamptz,
  cancel_reason      text CHECK (cancel_reason IS NULL OR length(btrim(cancel_reason)) BETWEEN 3 AND 300),
  UNIQUE (tenant_id, id),
  CHECK (origin <> destination),
  CHECK (risk <> 'alto' OR escort IN ('enfermeiro','medico')),
  CHECK (risk = 'baixo' OR escort IS NOT NULL),
  CHECK ((porter IS NULL) = (started_at IS NULL)),
  CHECK (arrived_at IS NULL OR (started_at IS NOT NULL AND arrived_at >= started_at)),
  CHECK (started_at IS NULL OR started_at >= requested_at),
  CHECK ((cancelled_at IS NULL) = (cancel_reason IS NULL) AND NOT (cancelled_at IS NOT NULL AND arrived_at IS NOT NULL)),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id)
);
CREATE INDEX IF NOT EXISTS internal_transports_ix ON internal_transports (tenant_id, requested_at DESC);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['hvac_services', 'pest_services', 'extinguisher_services', 'brigade_trainings', 'fire_drills', 'discharge_plan_items'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON %I', t || '_guarda', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION so_insercao()', t || '_guarda', t);
  END LOOP;
  FOREACH t IN ARRAY ARRAY['hvac_units', 'fire_extinguishers'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON %I', t || '_guarda', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION regra_so_desativa()', t || '_guarda', t);
  END LOOP;
  FOREACH t IN ARRAY ARRAY['pest_sightings', 'discharge_plans', 'internal_transports'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON %I', t || '_guarda', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION so_completa()', t || '_guarda', t);
  END LOOP;
END $$;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['hvac_units', 'hvac_services', 'pest_services', 'pest_sightings', 'fire_extinguishers', 'extinguisher_services', 'brigade_trainings', 'fire_drills',
                           'discharge_plans', 'discharge_plan_items', 'internal_transports'] LOOP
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
      FOREACH t IN ARRAY ARRAY['hvac_units', 'hvac_services', 'pest_services', 'pest_sightings', 'fire_extinguishers', 'extinguisher_services', 'brigade_trainings', 'fire_drills',
                               'discharge_plans', 'discharge_plan_items', 'internal_transports'] LOOP
        EXECUTE format('REVOKE ALL ON %I FROM %I', t, r);
      END LOOP;
    END IF;
  END LOOP;
END $$;
