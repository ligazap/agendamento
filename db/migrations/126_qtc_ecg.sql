-- =====================================================================================
-- 126 · ECG com QTc antes de drogas que prolongam o QT (ADR-138)
-- ECG com frequência e QT medidos; o sistema calcula o QTc de Fridericia (QT / raiz cúbica do RR) e a variação sobre o
-- primeiro ECG válido do paciente (base). Classificação: normal, limítrofe, prolongado (≥ 470 ms no homem, ≥ 480 ms na
-- mulher) e crítico (> 500 ms ou aumento > 60 ms). Potássio e magnésio entram (do laboratório, se não informados) e as
-- outras drogas que prolongam o QT ficam listadas. QTc crítico bloqueia a droga de risco na prescrição de QT até a
-- liberação médica com motivo (uma vez).
-- =====================================================================================
CREATE TABLE IF NOT EXISTS qtc_ecgs (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  code               text NOT NULL CHECK (code ~ '^QTC-\d{4}-\d{6}$'),
  patient_id         uuid NOT NULL,
  ecg_on             date NOT NULL,
  sex                text NOT NULL CHECK (sex IN ('F','M')),
  heart_rate         integer NOT NULL CHECK (heart_rate BETWEEN 30 AND 220),
  qt_ms              integer NOT NULL CHECK (qt_ms BETWEEN 200 AND 700),
  qtc_ms             integer NOT NULL CHECK (qtc_ms BETWEEN 200 AND 900),
  baseline_qtc_ms    integer,
  delta_ms           integer,
  potassium          numeric(3,1) CHECK (potassium IS NULL OR potassium BETWEEN 1 AND 10),
  magnesium          numeric(3,1) CHECK (magnesium IS NULL OR magnesium BETWEEN 0.2 AND 10),
  qt_drugs           text[] NOT NULL DEFAULT '{}',
  classification     text NOT NULL CHECK (classification IN ('normal','limitrofe','prolongado','critico')),
  notes              text CHECK (notes IS NULL OR length(notes) <= 1000),
  recorded_by        text NOT NULL,
  recorded_at        timestamptz NOT NULL DEFAULT now(),
  released_at        timestamptz,
  released_by        text,
  release_reason     text CHECK (release_reason IS NULL OR length(release_reason) BETWEEN 5 AND 500),
  invalidated_at     timestamptz,
  invalidated_by     text,
  invalidate_reason  text CHECK (invalidate_reason IS NULL OR length(invalidate_reason) BETWEEN 5 AND 300),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  CHECK ((baseline_qtc_ms IS NULL) = (delta_ms IS NULL)),
  CHECK ((released_at IS NULL) = (released_by IS NULL) AND (released_at IS NULL) = (release_reason IS NULL)),
  CHECK (released_at IS NULL OR classification = 'critico'),
  CHECK ((invalidated_at IS NULL) = (invalidated_by IS NULL) AND (invalidated_at IS NULL) = (invalidate_reason IS NULL))
);
CREATE INDEX IF NOT EXISTS qtc_ecgs_patient_idx ON qtc_ecgs (tenant_id, patient_id, ecg_on);

CREATE OR REPLACE FUNCTION qtc_ecgs_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE mutaveis text[] := ARRAY['released_at','released_by','release_reason','invalidated_at','invalidated_by','invalidate_reason'];
BEGIN
  IF (to_jsonb(NEW) - mutaveis) <> (to_jsonb(OLD) - mutaveis) OR OLD.invalidated_at IS NOT NULL OR (OLD.released_at IS NOT NULL AND (NEW.released_at, NEW.released_by, NEW.release_reason) IS DISTINCT FROM (OLD.released_at, OLD.released_by, OLD.release_reason)) THEN
    RAISE EXCEPTION 'ECG não pode ser alterado: invalide e registre de novo' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS qtc_ecgs_guarda ON qtc_ecgs;
CREATE TRIGGER qtc_ecgs_guarda BEFORE UPDATE ON qtc_ecgs FOR EACH ROW EXECUTE FUNCTION qtc_ecgs_guarda();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['qtc_ecgs'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON qtc_ecgs TO ligasystem_app;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON qtc_ecgs FROM %I', r);
    END IF;
  END LOOP;
END $$;
