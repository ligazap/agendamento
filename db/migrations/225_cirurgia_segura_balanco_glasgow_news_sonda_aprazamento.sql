-- =====================================================================================
-- 225 · Cirurgia segura (ADR-322), balanço hídrico (ADR-323), Glasgow (ADR-324), NEWS2 (ADR-325),
-- cateter vesical (ADR-326) e aprazamento e checagem da medicação (ADR-327)
--  - safe_surgery_checks: as 3 fases do checklist da OMS por cirurgia.  - fluid_balance_entries: entradas e saídas.
--  - neuro_assessments: Glasgow e pupilas.  - news_scores: escore de alerta precoce e a próxima aferição.
--  - urinary_catheters e urinary_catheter_checks: sonda vesical e o bundle diário.  - med_orders e med_administrations: aprazamento e checagem.
--  Só ligasystem_app; sem DELETE.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS safe_surgery_checks (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  surgery_id         uuid NOT NULL,
  phase              text NOT NULL CHECK (phase IN ('sign_in','time_out','sign_out')),
  items              text[] NOT NULL CHECK (cardinality(items) BETWEEN 1 AND 20),
  notes              text CHECK (notes IS NULL OR length(btrim(notes)) BETWEEN 3 AND 500),
  done_by            text NOT NULL,
  done_at            timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, surgery_id, phase),
  FOREIGN KEY (tenant_id, surgery_id) REFERENCES surgeries(tenant_id, id)
);

CREATE TABLE IF NOT EXISTS fluid_balance_entries (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  patient_id         uuid NOT NULL,
  direction          text NOT NULL CHECK (direction IN ('entrada','saida')),
  category           text NOT NULL CHECK (category IN ('oral','venosa','enteral','hemoderivado','diurese','dreno','vomito','evacuacao','outra')),
  volume_ml          integer NOT NULL CHECK (volume_ml BETWEEN 1 AND 5000),
  measured_at        timestamptz NOT NULL,
  recorded_by        text NOT NULL,
  recorded_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CHECK ((direction = 'entrada') = (category IN ('oral','venosa','enteral','hemoderivado')) OR category = 'outra'),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id)
);
CREATE INDEX IF NOT EXISTS fluid_balance_entries_ix ON fluid_balance_entries (tenant_id, patient_id, measured_at DESC);

CREATE TABLE IF NOT EXISTS neuro_assessments (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  patient_id         uuid NOT NULL,
  eye                smallint NOT NULL CHECK (eye BETWEEN 1 AND 4),
  verbal             smallint NOT NULL CHECK (verbal BETWEEN 1 AND 5),
  motor              smallint NOT NULL CHECK (motor BETWEEN 1 AND 6),
  total              smallint GENERATED ALWAYS AS (eye + verbal + motor) STORED,
  pupils             text NOT NULL CHECK (pupils IN ('isocoricas','anisocoricas','midriase','miose')),
  pupils_reactive    boolean NOT NULL,
  recorded_by        text NOT NULL,
  recorded_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id)
);
CREATE INDEX IF NOT EXISTS neuro_assessments_ix ON neuro_assessments (tenant_id, patient_id, recorded_at DESC);

CREATE TABLE IF NOT EXISTS news_scores (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  patient_id         uuid NOT NULL,
  resp_rate          smallint NOT NULL CHECK (resp_rate BETWEEN 0 AND 80),
  spo2               smallint NOT NULL CHECK (spo2 BETWEEN 50 AND 100),
  on_oxygen          boolean NOT NULL,
  temperature        numeric(3,1) NOT NULL CHECK (temperature BETWEEN 25 AND 45),
  systolic_bp        smallint NOT NULL CHECK (systolic_bp BETWEEN 30 AND 300),
  heart_rate         smallint NOT NULL CHECK (heart_rate BETWEEN 10 AND 250),
  consciousness      text NOT NULL CHECK (consciousness IN ('A','C','V','P','U')),
  score              smallint NOT NULL CHECK (score BETWEEN 0 AND 20),
  risk               text NOT NULL CHECK (risk IN ('baixo','baixo_medio','medio','alto')),
  next_due_at        timestamptz NOT NULL,
  recorded_by        text NOT NULL,
  recorded_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CHECK (next_due_at > recorded_at AND next_due_at <= recorded_at + interval '12 hours'),
  CHECK (risk <> 'alto' OR score >= 7),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id)
);
CREATE INDEX IF NOT EXISTS news_scores_ix ON news_scores (tenant_id, patient_id, recorded_at DESC);

CREATE TABLE IF NOT EXISTS urinary_catheters (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  patient_id         uuid NOT NULL,
  indication         text NOT NULL CHECK (indication IN ('retencao_urinaria','diurese_paciente_critico','perioperatorio','lesao_perineal','fim_de_vida','outra')),
  inserted_on        date NOT NULL,
  inserted_by        text NOT NULL CHECK (length(btrim(inserted_by)) BETWEEN 3 AND 120),
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  removed_on         date,
  removed_by         text,
  removal_reason     text CHECK (removal_reason IN ('sem_indicacao','troca','infeccao','obstrucao','alta_ou_obito','outro')),
  UNIQUE (tenant_id, id),
  CHECK ((removed_on IS NULL) = (removed_by IS NULL) AND (removed_on IS NULL) = (removal_reason IS NULL)),
  CHECK (removed_on IS NULL OR removed_on >= inserted_on),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id)
);
CREATE UNIQUE INDEX IF NOT EXISTS urinary_catheters_ativa_ux ON urinary_catheters (tenant_id, patient_id) WHERE removed_on IS NULL;

CREATE TABLE IF NOT EXISTS urinary_catheter_checks (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  catheter_id        uuid NOT NULL,
  still_indicated    boolean NOT NULL,
  closed_system      boolean NOT NULL,
  bag_below_bladder  boolean NOT NULL,
  meatus_hygiene     boolean NOT NULL,
  fixation_ok        boolean NOT NULL,
  compliant          boolean NOT NULL,
  notes              text CHECK (notes IS NULL OR length(btrim(notes)) BETWEEN 3 AND 300),
  recorded_by        text NOT NULL,
  recorded_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CHECK (compliant = (closed_system AND bag_below_bladder AND meatus_hygiene AND fixation_ok)),
  CHECK (compliant OR notes IS NOT NULL),
  FOREIGN KEY (tenant_id, catheter_id) REFERENCES urinary_catheters(tenant_id, id)
);
CREATE INDEX IF NOT EXISTS urinary_catheter_checks_ix ON urinary_catheter_checks (tenant_id, catheter_id, recorded_at DESC);

-- Sonda vesical: só a retirada (uma vez); o resto não muda.
CREATE OR REPLACE FUNCTION sonda_so_retira() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF OLD.removed_on IS NOT NULL OR NEW.removed_on IS NULL
     OR (NEW.id, NEW.tenant_id, NEW.patient_id, NEW.indication, NEW.inserted_on, NEW.inserted_by, NEW.created_by, NEW.created_at)
        IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.patient_id, OLD.indication, OLD.inserted_on, OLD.inserted_by, OLD.created_by, OLD.created_at) THEN
    RAISE EXCEPTION 'A sonda só pode ser retirada, uma vez' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS urinary_catheters_guarda ON urinary_catheters;
CREATE TRIGGER urinary_catheters_guarda BEFORE UPDATE ON urinary_catheters FOR EACH ROW EXECUTE FUNCTION sonda_so_retira();

CREATE TABLE IF NOT EXISTS med_orders (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  patient_id         uuid NOT NULL,
  drug               text NOT NULL CHECK (length(btrim(drug)) BETWEEN 2 AND 120),
  dose               text NOT NULL CHECK (length(btrim(dose)) BETWEEN 1 AND 60),
  route              text NOT NULL CHECK (route IN ('oral','iv','im','sc','sonda','inalatoria','topica','outra')),
  interval_hours     smallint NOT NULL CHECK (interval_hours IN (1,2,3,4,6,8,12,24)),
  first_at           timestamptz NOT NULL,
  ends_at            timestamptz NOT NULL,
  high_alert         boolean NOT NULL DEFAULT false,
  prescriber         text NOT NULL CHECK (length(btrim(prescriber)) BETWEEN 3 AND 120),
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  deactivated_by     text,
  deactivated_at     timestamptz,
  UNIQUE (tenant_id, id),
  CHECK (ends_at > first_at AND ends_at <= first_at + interval '30 days'),
  CHECK (active = (deactivated_at IS NULL)),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id)
);
CREATE INDEX IF NOT EXISTS med_orders_ix ON med_orders (tenant_id, patient_id) WHERE active;

CREATE TABLE IF NOT EXISTS med_administrations (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  order_id           uuid NOT NULL,
  scheduled_at       timestamptz NOT NULL,
  given              boolean NOT NULL,
  reason             text CHECK (reason IS NULL OR length(btrim(reason)) BETWEEN 3 AND 300),
  second_checker     text CHECK (second_checker IS NULL OR length(btrim(second_checker)) BETWEEN 3 AND 120),
  recorded_by        text NOT NULL,
  recorded_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, order_id, scheduled_at),
  CHECK (given OR reason IS NOT NULL),
  FOREIGN KEY (tenant_id, order_id) REFERENCES med_orders(tenant_id, id)
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['safe_surgery_checks', 'fluid_balance_entries', 'neuro_assessments', 'news_scores', 'urinary_catheter_checks', 'med_administrations'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON %I', t || '_guarda', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION so_insercao()', t || '_guarda', t);
  END LOOP;
  FOREACH t IN ARRAY ARRAY['med_orders'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON %I', t || '_guarda', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION regra_so_desativa()', t || '_guarda', t);
  END LOOP;
END $$;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['safe_surgery_checks', 'fluid_balance_entries', 'neuro_assessments', 'news_scores', 'urinary_catheters', 'urinary_catheter_checks', 'med_orders', 'med_administrations'] LOOP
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
      FOREACH t IN ARRAY ARRAY['safe_surgery_checks', 'fluid_balance_entries', 'neuro_assessments', 'news_scores', 'urinary_catheters', 'urinary_catheter_checks', 'med_orders', 'med_administrations'] LOOP
        EXECUTE format('REVOKE ALL ON %I FROM %I', t, r);
      END LOOP;
    END IF;
  END LOOP;
END $$;
