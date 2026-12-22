-- =====================================================================================
-- 224 · Contenção mecânica (ADR-316), resíduos de saúde (ADR-317), água da hemodiálise (ADR-318),
-- gases medicinais (ADR-319), grupo gerador (ADR-320) e potabilidade da água (ADR-321)
--  - restraints e restraint_checks: prescrição, reavaliações e a retirada.
--  - waste_weighings e waste_collections: pesagem por grupo e setor e a coleta com o MTR.
--  - dialysis_water_tests: análises da água tratada.  - medical_gas_inspections: inspeção diária da central.
--  - generators e generator_tests: testes do grupo gerador.  - water_reservoirs e reservoir_events: limpeza e análise.
--  Só ligasystem_app; sem DELETE.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS restraints (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  patient_id         uuid NOT NULL,
  reason             text NOT NULL CHECK (reason IN ('agitacao_risco_queda','retirada_dispositivos','agressividade','outro')),
  limbs              text NOT NULL CHECK (length(btrim(limbs)) BETWEEN 3 AND 120),
  prescriber         text NOT NULL CHECK (length(btrim(prescriber)) BETWEEN 3 AND 120),
  started_at         timestamptz NOT NULL DEFAULT now(),
  expires_at         timestamptz NOT NULL,
  created_by         text NOT NULL,
  ended_at           timestamptz,
  ended_by           text,
  end_reason         text CHECK (end_reason IN ('retirada','renovacao','obito_ou_transferencia')),
  UNIQUE (tenant_id, id),
  CHECK (expires_at = started_at + interval '24 hours'),
  CHECK ((ended_at IS NULL) = (ended_by IS NULL) AND (ended_at IS NULL) = (end_reason IS NULL)),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id)
);
CREATE UNIQUE INDEX IF NOT EXISTS restraints_ativa_ux ON restraints (tenant_id, patient_id) WHERE ended_at IS NULL;

CREATE TABLE IF NOT EXISTS restraint_checks (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  restraint_id       uuid NOT NULL,
  skin_ok            boolean NOT NULL,
  perfusion_ok       boolean NOT NULL,
  still_needed       boolean NOT NULL,
  notes              text CHECK (notes IS NULL OR length(btrim(notes)) BETWEEN 3 AND 300),
  recorded_by        text NOT NULL,
  recorded_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CHECK ((skin_ok AND perfusion_ok) OR notes IS NOT NULL),
  FOREIGN KEY (tenant_id, restraint_id) REFERENCES restraints(tenant_id, id)
);
CREATE INDEX IF NOT EXISTS restraint_checks_ix ON restraint_checks (tenant_id, restraint_id, recorded_at DESC);

CREATE TABLE IF NOT EXISTS waste_weighings (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  sector             text NOT NULL CHECK (length(btrim(sector)) BETWEEN 2 AND 60),
  waste_group        text NOT NULL CHECK (waste_group IN ('A','B','D','E')),
  weight_kg          numeric(8,2) NOT NULL CHECK (weight_kg > 0 AND weight_kg <= 5000),
  weighed_on         date NOT NULL,
  recorded_by        text NOT NULL,
  recorded_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);
CREATE INDEX IF NOT EXISTS waste_weighings_ix ON waste_weighings (tenant_id, weighed_on DESC);

CREATE TABLE IF NOT EXISTS waste_collections (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  company            text NOT NULL CHECK (length(btrim(company)) BETWEEN 2 AND 120),
  mtr_number         text NOT NULL CHECK (length(btrim(mtr_number)) BETWEEN 3 AND 40),
  groups             text[] NOT NULL CHECK (cardinality(groups) BETWEEN 1 AND 4 AND groups <@ ARRAY['A','B','D','E']),
  weight_kg          numeric(9,2) NOT NULL CHECK (weight_kg > 0),
  collected_on       date NOT NULL,
  recorded_by        text NOT NULL,
  recorded_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);
CREATE UNIQUE INDEX IF NOT EXISTS waste_collections_mtr_ux ON waste_collections (tenant_id, upper(btrim(mtr_number)));

CREATE TABLE IF NOT EXISTS dialysis_water_tests (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  kind               text NOT NULL CHECK (kind IN ('bacterias','endotoxina','cloro_total')),
  point              text NOT NULL CHECK (point IN ('pos_osmose','loop','maquina')),
  value              numeric(10,3) NOT NULL CHECK (value >= 0),
  limit_value        numeric(10,3) NOT NULL CHECK (limit_value > 0),
  action_value       numeric(10,3),
  result             text NOT NULL CHECK (result IN ('conforme','alerta','reprovado')),
  action             text CHECK (action IS NULL OR length(btrim(action)) BETWEEN 3 AND 300),
  collected_on       date NOT NULL,
  recorded_by        text NOT NULL,
  recorded_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CHECK ((result = 'reprovado') = (value > limit_value)),
  CHECK (result = 'conforme' OR action IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS dialysis_water_tests_ix ON dialysis_water_tests (tenant_id, kind, collected_on DESC);

CREATE TABLE IF NOT EXISTS medical_gas_inspections (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  o2_tank_pct        numeric(5,1) NOT NULL CHECK (o2_tank_pct BETWEEN 0 AND 100),
  reserve_cylinders  smallint NOT NULL CHECK (reserve_cylinders BETWEEN 0 AND 500),
  pressure_ok        boolean NOT NULL,
  alarms_ok          boolean NOT NULL,
  refill_requested   boolean NOT NULL,
  notes              text CHECK (notes IS NULL OR length(btrim(notes)) BETWEEN 3 AND 300),
  recorded_by        text NOT NULL,
  recorded_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CHECK (o2_tank_pct >= 30 OR refill_requested),
  CHECK ((pressure_ok AND alarms_ok) OR notes IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS medical_gas_inspections_ix ON medical_gas_inspections (tenant_id, recorded_at DESC);

CREATE TABLE IF NOT EXISTS generators (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  name               text NOT NULL CHECK (length(btrim(name)) BETWEEN 3 AND 80),
  power_kva          numeric(7,1) NOT NULL CHECK (power_kva > 0),
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  deactivated_by     text,
  deactivated_at     timestamptz,
  UNIQUE (tenant_id, id),
  CHECK (active = (deactivated_at IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS generators_nome_ux ON generators (tenant_id, lower(btrim(name))) WHERE active;

CREATE TABLE IF NOT EXISTS generator_tests (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  generator_id       uuid NOT NULL,
  kind               text NOT NULL CHECK (kind IN ('sem_carga','com_carga')),
  duration_min       smallint NOT NULL CHECK (duration_min BETWEEN 5 AND 240),
  transfer_seconds   numeric(5,1) CHECK (transfer_seconds IS NULL OR transfer_seconds >= 0),
  fuel_pct           numeric(5,1) NOT NULL CHECK (fuel_pct BETWEEN 0 AND 100),
  ok                 boolean NOT NULL,
  notes              text CHECK (notes IS NULL OR length(btrim(notes)) BETWEEN 3 AND 300),
  tested_on          date NOT NULL,
  recorded_by        text NOT NULL,
  recorded_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CHECK ((kind = 'com_carga') = (transfer_seconds IS NOT NULL)),
  CHECK (kind = 'sem_carga' OR ok = (transfer_seconds <= 10) OR NOT ok),
  CHECK (ok OR notes IS NOT NULL),
  FOREIGN KEY (tenant_id, generator_id) REFERENCES generators(tenant_id, id)
);
CREATE INDEX IF NOT EXISTS generator_tests_ix ON generator_tests (tenant_id, generator_id, kind, tested_on DESC);

CREATE TABLE IF NOT EXISTS water_reservoirs (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  name               text NOT NULL CHECK (length(btrim(name)) BETWEEN 3 AND 80),
  capacity_l         integer NOT NULL CHECK (capacity_l BETWEEN 100 AND 10000000),
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  deactivated_by     text,
  deactivated_at     timestamptz,
  UNIQUE (tenant_id, id),
  CHECK (active = (deactivated_at IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS water_reservoirs_nome_ux ON water_reservoirs (tenant_id, lower(btrim(name))) WHERE active;

CREATE TABLE IF NOT EXISTS reservoir_events (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  reservoir_id       uuid NOT NULL,
  kind               text NOT NULL CHECK (kind IN ('limpeza','analise')),
  done_on            date NOT NULL,
  company            text CHECK (company IS NULL OR length(btrim(company)) BETWEEN 2 AND 120),
  free_chlorine      numeric(5,2) CHECK (free_chlorine IS NULL OR free_chlorine >= 0),
  coliforms_present  boolean,
  ok                 boolean NOT NULL,
  notes              text CHECK (notes IS NULL OR length(btrim(notes)) BETWEEN 3 AND 300),
  recorded_by        text NOT NULL,
  recorded_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CHECK (kind <> 'limpeza' OR (company IS NOT NULL AND ok AND free_chlorine IS NULL AND coliforms_present IS NULL)),
  CHECK (kind <> 'analise' OR (free_chlorine IS NOT NULL AND coliforms_present IS NOT NULL
         AND ok = (free_chlorine BETWEEN 0.2 AND 2 AND NOT coliforms_present))),
  CHECK (ok OR notes IS NOT NULL),
  FOREIGN KEY (tenant_id, reservoir_id) REFERENCES water_reservoirs(tenant_id, id)
);
CREATE INDEX IF NOT EXISTS reservoir_events_ix ON reservoir_events (tenant_id, reservoir_id, kind, done_on DESC);

-- Contenção: só o encerramento (uma vez); o resto não muda.
CREATE OR REPLACE FUNCTION contencao_so_encerra() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF OLD.ended_at IS NOT NULL OR NEW.ended_at IS NULL
     OR (NEW.id, NEW.tenant_id, NEW.patient_id, NEW.reason, NEW.limbs, NEW.prescriber, NEW.started_at, NEW.expires_at, NEW.created_by)
        IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.patient_id, OLD.reason, OLD.limbs, OLD.prescriber, OLD.started_at, OLD.expires_at, OLD.created_by) THEN
    RAISE EXCEPTION 'A contenção só pode ser encerrada, uma vez' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS restraints_guarda ON restraints;
CREATE TRIGGER restraints_guarda BEFORE UPDATE ON restraints FOR EACH ROW EXECUTE FUNCTION contencao_so_encerra();
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['restraint_checks', 'waste_weighings', 'waste_collections', 'dialysis_water_tests', 'medical_gas_inspections', 'generator_tests', 'reservoir_events'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON %I', t || '_guarda', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION so_insercao()', t || '_guarda', t);
  END LOOP;
  FOREACH t IN ARRAY ARRAY['generators', 'water_reservoirs'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON %I', t || '_guarda', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION regra_so_desativa()', t || '_guarda', t);
  END LOOP;
END $$;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['restraints', 'restraint_checks', 'waste_weighings', 'waste_collections', 'dialysis_water_tests', 'medical_gas_inspections', 'generators', 'generator_tests',
                           'water_reservoirs', 'reservoir_events'] LOOP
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
      FOREACH t IN ARRAY ARRAY['restraints', 'restraint_checks', 'waste_weighings', 'waste_collections', 'dialysis_water_tests', 'medical_gas_inspections', 'generators', 'generator_tests',
                               'water_reservoirs', 'reservoir_events'] LOOP
        EXECUTE format('REVOKE ALL ON %I FROM %I', t, r);
      END LOOP;
    END IF;
  END LOOP;
END $$;
