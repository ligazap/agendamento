-- =====================================================================================
-- 221 · Pureza radioquímica (ADR-304), temperatura da geladeira (ADR-305), monitor de mãos e pés
-- (ADR-306) e aquecedor de contraste (ADR-307)
--  - radiochemical_purity_tests: cromatografia do radiofármaco marcado, por lote.
--  - fridges e fridge_readings: refrigeradores e as leituras de temperatura.
--  - hand_foot_checks: monitoração de mãos e pés na saída da sala quente.
--  - contrast_warmers, contrast_warmer_readings e contrast_warmer_bottles: estufa, temperatura e frascos.
--  Só ligasystem_app; sem DELETE.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS radiochemical_purity_tests (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  kit                text NOT NULL CHECK (kit IN ('mdp','mibi','dtpa','maa','dmsa','pertecnetato','enxofre_coloidal','outro')),
  batch              text NOT NULL CHECK (length(btrim(batch)) BETWEEN 2 AND 40),
  method             text NOT NULL CHECK (method IN ('itlc','papel','hplc')),
  purity_pct         numeric(5,2) NOT NULL CHECK (purity_pct BETWEEN 0 AND 100),
  min_pct            numeric(5,2) NOT NULL CHECK (min_pct BETWEEN 50 AND 100),
  result             text NOT NULL CHECK (result IN ('aprovado','reprovado')),
  recorded_by        text NOT NULL,
  recorded_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CHECK ((result = 'aprovado') = (purity_pct >= min_pct))
);
CREATE UNIQUE INDEX IF NOT EXISTS radiochemical_purity_lote_ux ON radiochemical_purity_tests (tenant_id, upper(btrim(batch)));
CREATE INDEX IF NOT EXISTS radiochemical_purity_ix ON radiochemical_purity_tests (tenant_id, recorded_at DESC);

CREATE TABLE IF NOT EXISTS fridges (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  name               text NOT NULL CHECK (length(btrim(name)) BETWEEN 3 AND 80),
  content            text NOT NULL CHECK (content IN ('medicamentos','contraste','vacinas','reagentes')),
  min_c              numeric(4,1) NOT NULL,
  max_c              numeric(4,1) NOT NULL,
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  deactivated_by     text,
  deactivated_at     timestamptz,
  UNIQUE (tenant_id, id),
  CHECK (min_c >= -30 AND max_c <= 30 AND min_c < max_c),
  CHECK (active = (deactivated_at IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS fridges_nome_ux ON fridges (tenant_id, lower(btrim(name))) WHERE active;

CREATE TABLE IF NOT EXISTS fridge_readings (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  fridge_id          uuid NOT NULL,
  temp_c             numeric(4,1) NOT NULL CHECK (temp_c BETWEEN -50 AND 60),
  in_range           boolean NOT NULL,
  action             text CHECK (action IS NULL OR length(btrim(action)) BETWEEN 3 AND 300),
  recorded_by        text NOT NULL,
  recorded_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CHECK (in_range OR action IS NOT NULL),
  FOREIGN KEY (tenant_id, fridge_id) REFERENCES fridges(tenant_id, id)
);
CREATE INDEX IF NOT EXISTS fridge_readings_ix ON fridge_readings (tenant_id, fridge_id, recorded_at DESC);

CREATE TABLE IF NOT EXISTS hand_foot_checks (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  worker_name        text NOT NULL CHECK (length(btrim(worker_name)) BETWEEN 3 AND 120),
  background_cps     numeric(10,1) NOT NULL CHECK (background_cps > 0),
  hands_cps          numeric(10,1) NOT NULL CHECK (hands_cps >= 0),
  feet_cps           numeric(10,1) NOT NULL CHECK (feet_cps >= 0),
  contaminated       boolean NOT NULL,
  decontamination    text CHECK (decontamination IS NULL OR length(btrim(decontamination)) BETWEEN 3 AND 300),
  recorded_by        text NOT NULL,
  recorded_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CHECK (contaminated = (greatest(hands_cps, feet_cps) > 2 * background_cps))
);
CREATE INDEX IF NOT EXISTS hand_foot_checks_ix ON hand_foot_checks (tenant_id, lower(btrim(worker_name)), recorded_at DESC);

CREATE TABLE IF NOT EXISTS contrast_warmers (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  name               text NOT NULL CHECK (length(btrim(name)) BETWEEN 3 AND 80),
  max_days           integer NOT NULL CHECK (max_days BETWEEN 1 AND 90),
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  deactivated_by     text,
  deactivated_at     timestamptz,
  UNIQUE (tenant_id, id),
  CHECK (active = (deactivated_at IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS contrast_warmers_nome_ux ON contrast_warmers (tenant_id, lower(btrim(name))) WHERE active;

CREATE TABLE IF NOT EXISTS contrast_warmer_readings (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  warmer_id          uuid NOT NULL,
  temp_c             numeric(4,1) NOT NULL CHECK (temp_c BETWEEN 0 AND 80),
  in_range           boolean NOT NULL,
  action             text CHECK (action IS NULL OR length(btrim(action)) BETWEEN 3 AND 300),
  recorded_by        text NOT NULL,
  recorded_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CHECK (in_range = (temp_c BETWEEN 35 AND 40)),
  CHECK (in_range OR action IS NOT NULL),
  FOREIGN KEY (tenant_id, warmer_id) REFERENCES contrast_warmers(tenant_id, id)
);
CREATE INDEX IF NOT EXISTS contrast_warmer_readings_ix ON contrast_warmer_readings (tenant_id, warmer_id, recorded_at DESC);

CREATE TABLE IF NOT EXISTS contrast_warmer_bottles (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  warmer_id          uuid NOT NULL,
  product            text NOT NULL CHECK (length(btrim(product)) BETWEEN 2 AND 80),
  batch              text NOT NULL CHECK (length(btrim(batch)) BETWEEN 2 AND 40),
  quantity           integer NOT NULL CHECK (quantity BETWEEN 1 AND 200),
  placed_by          text NOT NULL,
  placed_at          timestamptz NOT NULL DEFAULT now(),
  removed_reason     text CHECK (removed_reason IN ('uso','descarte_prazo','descarte_outro')),
  removed_by         text,
  removed_at         timestamptz,
  UNIQUE (tenant_id, id),
  CHECK ((removed_at IS NULL) = (removed_reason IS NULL) AND (removed_at IS NULL) = (removed_by IS NULL)),
  FOREIGN KEY (tenant_id, warmer_id) REFERENCES contrast_warmers(tenant_id, id)
);
CREATE INDEX IF NOT EXISTS contrast_warmer_bottles_ix ON contrast_warmer_bottles (tenant_id, warmer_id) WHERE removed_at IS NULL;

-- Frasco: só a retirada (uma vez); o resto não muda.
CREATE OR REPLACE FUNCTION frasco_so_retira() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF OLD.removed_at IS NOT NULL OR NEW.removed_at IS NULL
     OR (NEW.id, NEW.tenant_id, NEW.warmer_id, NEW.product, NEW.batch, NEW.quantity, NEW.placed_by, NEW.placed_at)
        IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.warmer_id, OLD.product, OLD.batch, OLD.quantity, OLD.placed_by, OLD.placed_at) THEN
    RAISE EXCEPTION 'O frasco só pode ser retirado, uma vez' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS radiochemical_purity_tests_guarda ON radiochemical_purity_tests;
CREATE TRIGGER radiochemical_purity_tests_guarda BEFORE UPDATE ON radiochemical_purity_tests FOR EACH ROW EXECUTE FUNCTION so_insercao();
DROP TRIGGER IF EXISTS fridges_guarda ON fridges;
CREATE TRIGGER fridges_guarda BEFORE UPDATE ON fridges FOR EACH ROW EXECUTE FUNCTION regra_so_desativa();
DROP TRIGGER IF EXISTS fridge_readings_guarda ON fridge_readings;
CREATE TRIGGER fridge_readings_guarda BEFORE UPDATE ON fridge_readings FOR EACH ROW EXECUTE FUNCTION so_insercao();
DROP TRIGGER IF EXISTS hand_foot_checks_guarda ON hand_foot_checks;
CREATE TRIGGER hand_foot_checks_guarda BEFORE UPDATE ON hand_foot_checks FOR EACH ROW EXECUTE FUNCTION so_insercao();
DROP TRIGGER IF EXISTS contrast_warmers_guarda ON contrast_warmers;
CREATE TRIGGER contrast_warmers_guarda BEFORE UPDATE ON contrast_warmers FOR EACH ROW EXECUTE FUNCTION regra_so_desativa();
DROP TRIGGER IF EXISTS contrast_warmer_readings_guarda ON contrast_warmer_readings;
CREATE TRIGGER contrast_warmer_readings_guarda BEFORE UPDATE ON contrast_warmer_readings FOR EACH ROW EXECUTE FUNCTION so_insercao();
DROP TRIGGER IF EXISTS contrast_warmer_bottles_guarda ON contrast_warmer_bottles;
CREATE TRIGGER contrast_warmer_bottles_guarda BEFORE UPDATE ON contrast_warmer_bottles FOR EACH ROW EXECUTE FUNCTION frasco_so_retira();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['radiochemical_purity_tests', 'fridges', 'fridge_readings', 'hand_foot_checks', 'contrast_warmers', 'contrast_warmer_readings', 'contrast_warmer_bottles'] LOOP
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
      FOREACH t IN ARRAY ARRAY['radiochemical_purity_tests', 'fridges', 'fridge_readings', 'hand_foot_checks', 'contrast_warmers', 'contrast_warmer_readings', 'contrast_warmer_bottles'] LOOP
        EXECUTE format('REVOKE ALL ON %I FROM %I', t, r);
      END LOOP;
    END IF;
  END LOOP;
END $$;
