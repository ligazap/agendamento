-- =====================================================================================
-- 115 · Marcadores tumorais séricos (ADR-127)
-- A curva de CEA, CA 125, CA 15-3, CA 19-9, PSA e AFP de cada paciente junta os resultados do laboratório do hospital e
-- os de laboratório externo (registrados aqui). O sistema alerta elevação (≥ 25% acima do anterior e acima da
-- referência, ou duas altas seguidas) e o tempo de duplicação do PSA; o médico registra a ciência com a conduta, o que
-- tira o alerta até o próximo resultado. O resultado externo não muda (o errado é invalidado); a ciência não muda.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS serum_marker_results (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  patient_id         uuid NOT NULL,
  marker             text NOT NULL CHECK (marker IN ('CEA','CA125','CA153','CA199','PSA','AFP')),
  value              numeric(12,3) NOT NULL CHECK (value >= 0),
  collected_on       date NOT NULL,
  lab                text NOT NULL CHECK (length(lab) BETWEEN 2 AND 120),
  notes              text CHECK (notes IS NULL OR length(notes) <= 500),
  recorded_by        text NOT NULL,
  recorded_at        timestamptz NOT NULL DEFAULT now(),
  invalidated_at     timestamptz,
  invalidated_by     text,
  invalidate_reason  text CHECK (invalidate_reason IS NULL OR length(invalidate_reason) BETWEEN 5 AND 300),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  CHECK ((invalidated_at IS NULL) = (invalidated_by IS NULL) AND (invalidated_at IS NULL) = (invalidate_reason IS NULL))
);
CREATE INDEX IF NOT EXISTS serum_marker_results_patient_idx ON serum_marker_results (tenant_id, patient_id, marker, collected_on);
CREATE INDEX IF NOT EXISTS serum_marker_results_collected_idx ON serum_marker_results (tenant_id, collected_on DESC);

CREATE TABLE IF NOT EXISTS serum_marker_reviews (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenants(id),
  patient_id    uuid NOT NULL,
  marker        text NOT NULL CHECK (marker IN ('CEA','CA125','CA153','CA199','PSA','AFP')),
  value_date    date NOT NULL,
  value         numeric(12,3) NOT NULL,
  alerts        text[] NOT NULL DEFAULT '{}',
  physician_id  uuid NOT NULL,
  conduct       text NOT NULL CHECK (conduct IN ('manter_seguimento','repetir_exame','solicitar_imagem','rever_tratamento','encaminhar')),
  notes         text CHECK (notes IS NULL OR length(notes) <= 1000),
  reviewed_by   text NOT NULL,
  reviewed_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  FOREIGN KEY (tenant_id, physician_id) REFERENCES professionals(tenant_id, id)
);
CREATE INDEX IF NOT EXISTS serum_marker_reviews_patient_idx ON serum_marker_reviews (tenant_id, patient_id, marker, value_date DESC);
CREATE INDEX IF NOT EXISTS serum_marker_reviews_physician_idx ON serum_marker_reviews (physician_id);

-- o resultado externo não muda: só a invalidação, uma vez
CREATE OR REPLACE FUNCTION serum_marker_results_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE mutaveis text[] := ARRAY['invalidated_at','invalidated_by','invalidate_reason'];
BEGIN
  IF (to_jsonb(NEW) - mutaveis) <> (to_jsonb(OLD) - mutaveis) OR OLD.invalidated_at IS NOT NULL THEN
    RAISE EXCEPTION 'resultado de marcador registrado não pode ser alterado: invalide e registre de novo' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS serum_marker_results_guarda ON serum_marker_results;
CREATE TRIGGER serum_marker_results_guarda BEFORE UPDATE ON serum_marker_results FOR EACH ROW EXECUTE FUNCTION serum_marker_results_guarda();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['serum_marker_results', 'serum_marker_reviews'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON serum_marker_results TO ligasystem_app;
GRANT SELECT, INSERT ON serum_marker_reviews TO ligasystem_app;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON serum_marker_results, serum_marker_reviews FROM %I', r);
    END IF;
  END LOOP;
END $$;
