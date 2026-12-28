-- 276 · Registro anestésico e recuperação (ADR-677): avaliação pré-anestésica, ficha da anestesia, escala de Aldrete e alta da RPA

CREATE TABLE IF NOT EXISTS preanesthetic_assessments (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES tenants(id),
  surgery_id      uuid NOT NULL,
  anesthetist_id  uuid NOT NULL,
  asa             smallint NOT NULL CHECK (asa BETWEEN 1 AND 6),
  emergency       boolean NOT NULL DEFAULT false,
  weight_kg       numeric(5,1) NOT NULL CHECK (weight_kg BETWEEN 0.5 AND 400),
  height_cm       numeric(5,1) NOT NULL CHECK (height_cm BETWEEN 30 AND 250),
  mallampati      smallint CHECK (mallampati BETWEEN 1 AND 4),
  difficult_airway boolean NOT NULL,
  airway_notes    text CHECK (airway_notes IS NULL OR length(btrim(airway_notes)) BETWEEN 3 AND 500),
  allergies_checked boolean NOT NULL CHECK (allergies_checked),
  history         text CHECK (history IS NULL OR length(btrim(history)) BETWEEN 3 AND 1000),       -- doenças e anestesias anteriores
  medications     text CHECK (medications IS NULL OR length(btrim(medications)) BETWEEN 3 AND 1000),
  exams           text CHECK (exams IS NULL OR length(btrim(exams)) BETWEEN 3 AND 1000),
  technique       text NOT NULL CHECK (technique IN ('geral','raqui','peridural','bloqueio','sedacao','combinada','local')),
  consent         boolean NOT NULL,
  conclusion      text NOT NULL CHECK (conclusion IN ('apto','apto_ressalvas','inapto')),
  conclusion_notes text CHECK (conclusion_notes IS NULL OR length(btrim(conclusion_notes)) BETWEEN 3 AND 500),
  created_by      text NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CHECK (conclusion = 'apto' OR conclusion_notes IS NOT NULL),
  CHECK (NOT difficult_airway OR airway_notes IS NOT NULL),
  FOREIGN KEY (tenant_id, surgery_id) REFERENCES surgeries(tenant_id, id),
  FOREIGN KEY (tenant_id, anesthetist_id) REFERENCES professionals(tenant_id, id)
);
CREATE INDEX IF NOT EXISTS preanesthetic_assessments_cirurgia_idx ON preanesthetic_assessments (tenant_id, surgery_id, created_at DESC);

CREATE TABLE IF NOT EXISTS anesthesia_records (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES tenants(id),
  surgery_id      uuid NOT NULL,
  assessment_id   uuid NOT NULL,
  anesthetist_id  uuid NOT NULL,
  technique       text NOT NULL CHECK (technique IN ('geral','raqui','peridural','bloqueio','sedacao','combinada','local')),
  airway          text NOT NULL CHECK (airway IN ('espontanea','mascara','mascara_laringea','tubo_orotraqueal','tubo_nasotraqueal','traqueostomia')),
  solids_at       timestamptz,   -- última refeição sólida e último líquido claro; nulos na emergência sem informação
  liquids_at      timestamptz,
  fasting_reason  text CHECK (fasting_reason IS NULL OR length(btrim(fasting_reason)) BETWEEN 10 AND 300),
  started_at      timestamptz NOT NULL DEFAULT now(),
  started_by      text NOT NULL,
  ended_at        timestamptz,
  ended_by        text,
  end_notes       text CHECK (end_notes IS NULL OR length(btrim(end_notes)) BETWEEN 3 AND 1000),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, surgery_id),
  CHECK ((ended_at IS NULL) = (ended_by IS NULL)),
  CHECK (ended_at IS NULL OR ended_at >= started_at),
  FOREIGN KEY (tenant_id, surgery_id) REFERENCES surgeries(tenant_id, id),
  FOREIGN KEY (tenant_id, assessment_id) REFERENCES preanesthetic_assessments(tenant_id, id),
  FOREIGN KEY (tenant_id, anesthetist_id) REFERENCES professionals(tenant_id, id)
);

-- Ficha: sinais, drogas, fluidos e eventos com hora. Só inserção; engano se corrige com um evento.
CREATE TABLE IF NOT EXISTS anesthesia_entries (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id),
  record_id   uuid NOT NULL,
  kind        text NOT NULL CHECK (kind IN ('sinais','droga','fluido','evento')),
  at          timestamptz NOT NULL,
  systolic    smallint CHECK (systolic BETWEEN 20 AND 300),
  diastolic   smallint CHECK (diastolic BETWEEN 10 AND 200),
  heart_rate  smallint CHECK (heart_rate BETWEEN 0 AND 300),
  spo2        smallint CHECK (spo2 BETWEEN 0 AND 100),
  etco2       smallint CHECK (etco2 BETWEEN 0 AND 150),
  temperature numeric(3,1) CHECK (temperature BETWEEN 25 AND 45),
  name        text CHECK (name IS NULL OR length(btrim(name)) BETWEEN 2 AND 120),    -- droga ou fluido
  dose        text CHECK (dose IS NULL OR length(btrim(dose)) BETWEEN 1 AND 60),
  route       text CHECK (route IN ('iv','inalatoria','im','sc','peridural','subaracnoidea','perineural','topica','outra')),
  volume_ml   integer CHECK (volume_ml BETWEEN 1 AND 20000),
  direction   text CHECK (direction IN ('entrada','saida')),
  description text CHECK (description IS NULL OR length(btrim(description)) BETWEEN 3 AND 500),
  created_by  text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CHECK (kind <> 'sinais' OR (heart_rate IS NOT NULL AND spo2 IS NOT NULL AND systolic IS NOT NULL AND diastolic IS NOT NULL AND diastolic <= systolic)),
  CHECK (kind <> 'droga' OR (name IS NOT NULL AND dose IS NOT NULL AND route IS NOT NULL)),
  CHECK (kind <> 'fluido' OR (name IS NOT NULL AND volume_ml IS NOT NULL AND direction IS NOT NULL)),
  CHECK (kind <> 'evento' OR description IS NOT NULL),
  FOREIGN KEY (tenant_id, record_id) REFERENCES anesthesia_records(tenant_id, id)
);
CREATE INDEX IF NOT EXISTS anesthesia_entries_ficha_idx ON anesthesia_entries (tenant_id, record_id, at);

-- Escala de Aldrete e Kroulik: cinco itens de 0 a 2
CREATE TABLE IF NOT EXISTS pacu_scores (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenants(id),
  surgery_id    uuid NOT NULL,
  activity      smallint NOT NULL CHECK (activity BETWEEN 0 AND 2),
  respiration   smallint NOT NULL CHECK (respiration BETWEEN 0 AND 2),
  circulation   smallint NOT NULL CHECK (circulation BETWEEN 0 AND 2),
  consciousness smallint NOT NULL CHECK (consciousness BETWEEN 0 AND 2),
  oxygenation   smallint NOT NULL CHECK (oxygenation BETWEEN 0 AND 2),
  total         smallint GENERATED ALWAYS AS (activity + respiration + circulation + consciousness + oxygenation) STORED,
  pain          smallint NOT NULL CHECK (pain BETWEEN 0 AND 10),
  nausea        boolean NOT NULL,
  notes         text CHECK (notes IS NULL OR length(btrim(notes)) BETWEEN 3 AND 500),
  recorded_by   text NOT NULL,
  recorded_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, surgery_id) REFERENCES surgeries(tenant_id, id)
);
CREATE INDEX IF NOT EXISTS pacu_scores_cirurgia_idx ON pacu_scores (tenant_id, surgery_id, recorded_at DESC);

CREATE TABLE IF NOT EXISTS pacu_discharges (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES tenants(id),
  surgery_id     uuid NOT NULL,
  anesthetist_id uuid NOT NULL,
  destination    text NOT NULL CHECK (destination IN ('enfermaria','uti','domicilio')),
  score_id       uuid,           -- o Aldrete que sustentou a alta; a UTI pode receber sem ele
  companion      text CHECK (companion IS NULL OR length(btrim(companion)) BETWEEN 3 AND 120),
  justification  text CHECK (justification IS NULL OR length(btrim(justification)) BETWEEN 10 AND 500),
  created_by     text NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, surgery_id),
  CHECK (destination = 'uti' OR score_id IS NOT NULL),
  CHECK (destination <> 'domicilio' OR companion IS NOT NULL),
  FOREIGN KEY (tenant_id, surgery_id) REFERENCES surgeries(tenant_id, id),
  FOREIGN KEY (tenant_id, anesthetist_id) REFERENCES professionals(tenant_id, id),
  FOREIGN KEY (tenant_id, score_id) REFERENCES pacu_scores(tenant_id, id)
);

-- A ficha só recebe o encerramento, uma vez
CREATE OR REPLACE FUNCTION anesthesia_records_congelada() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE livres text[] := ARRAY['ended_at','ended_by','end_notes'];
BEGIN
  IF OLD.ended_at IS NOT NULL OR (to_jsonb(NEW) - livres) IS DISTINCT FROM (to_jsonb(OLD) - livres) THEN
    RAISE EXCEPTION 'ficha anestésica não pode ser alterada' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS anesthesia_records_congelada ON anesthesia_records;
CREATE TRIGGER anesthesia_records_congelada BEFORE UPDATE ON anesthesia_records FOR EACH ROW EXECUTE FUNCTION anesthesia_records_congelada();

-- Ficha encerrada não recebe lançamento
CREATE OR REPLACE FUNCTION anesthesia_entries_aberta() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM anesthesia_records r WHERE r.id = NEW.record_id AND r.ended_at IS NOT NULL) THEN
    RAISE EXCEPTION 'ficha anestésica encerrada' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS anesthesia_entries_aberta ON anesthesia_entries;
CREATE TRIGGER anesthesia_entries_aberta BEFORE INSERT ON anesthesia_entries FOR EACH ROW EXECUTE FUNCTION anesthesia_entries_aberta();

-- RLS, política e grants: só a ficha tem UPDATE (encerramento); sem DELETE, anon, authenticated ou worker
DO $$ DECLARE t text; r text;
BEGIN
  FOREACH t IN ARRAY ARRAY['preanesthetic_assessments','anesthesia_records','anesthesia_entries','pacu_scores','pacu_discharges'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
    EXECUTE format('REVOKE ALL ON %I FROM ligasystem_app', t);
    EXECUTE format('GRANT SELECT, INSERT%s ON %I TO ligasystem_app', CASE WHEN t = 'anesthesia_records' THEN ', UPDATE' ELSE '' END, t);
    FOREACH r IN ARRAY ARRAY['anon','authenticated'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('REVOKE ALL ON %I FROM %I', t, r);
      END IF;
    END LOOP;
  END LOOP;
END $$;
