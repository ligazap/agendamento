-- =====================================================================================
-- 121 · Triagem de hepatite B antes da quimioterapia e da imunossupressão (ADR-133)
-- HBsAg, anti-HBc total e anti-HBs (e o HBV-DNA, se feito) com o risco de reativação da terapia (alto: anti-CD20,
-- transplante; moderado: QT padrão e corticoide prolongado; baixo). Categoria: infecção crônica (HBsAg+), resolvida
-- (HBsAg−/anti-HBc+), imune por vacina ou suscetível. Conduta indicada: profilaxia antiviral (HBsAg+, ou anti-HBc+
-- com risco alto), monitoramento (anti-HBc+ com risco moderado ou baixo), vacinação (suscetível). A decisão é
-- registrada uma vez; a triagem não muda (a errada é invalidada). Anti-CD20 sem triagem bloqueia a prescrição de QT.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS hbv_screenings (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  code               text NOT NULL CHECK (code ~ '^HBV-\d{4}-\d{6}$'),
  patient_id         uuid NOT NULL,
  collected_on       date NOT NULL,
  hbsag              boolean NOT NULL,
  anti_hbc           boolean NOT NULL,
  anti_hbs           boolean,
  hbv_dna_iu         numeric(12,0) CHECK (hbv_dna_iu IS NULL OR hbv_dna_iu >= 0),
  therapy_risk       text NOT NULL CHECK (therapy_risk IN ('alto','moderado','baixo')),
  category           text NOT NULL CHECK (category IN ('infeccao_cronica','infeccao_resolvida','imune_vacinal','suscetivel')),
  indication         text NOT NULL CHECK (indication IN ('profilaxia','monitoramento','vacinacao','nenhuma')),
  notes              text CHECK (notes IS NULL OR length(notes) <= 1000),
  recorded_by        text NOT NULL,
  recorded_at        timestamptz NOT NULL DEFAULT now(),
  decision           text CHECK (decision IS NULL OR decision IN ('profilaxia','monitoramento','vacinacao','recusada')),
  antiviral          text CHECK (antiviral IS NULL OR antiviral IN ('entecavir','tenofovir_df','tenofovir_af')),
  decision_reason    text CHECK (decision_reason IS NULL OR length(decision_reason) BETWEEN 5 AND 500),
  decided_by         text,
  decided_at         timestamptz,
  invalidated_at     timestamptz,
  invalidated_by     text,
  invalidate_reason  text CHECK (invalidate_reason IS NULL OR length(invalidate_reason) BETWEEN 5 AND 300),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  CHECK ((decision IS NULL) = (decided_at IS NULL) AND (decided_at IS NULL) = (decided_by IS NULL)),
  CHECK ((decision = 'profilaxia') = (antiviral IS NOT NULL)),
  CHECK (decision IS NULL OR decision = indication OR decision_reason IS NOT NULL),
  CHECK ((invalidated_at IS NULL) = (invalidated_by IS NULL) AND (invalidated_at IS NULL) = (invalidate_reason IS NULL))
);
CREATE INDEX IF NOT EXISTS hbv_screenings_patient_idx ON hbv_screenings (tenant_id, patient_id, collected_on);

-- a triagem só recebe a decisão (uma vez) e a invalidação (uma vez)

CREATE OR REPLACE FUNCTION hbv_screenings_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE mutaveis text[] := ARRAY['decision','antiviral','decision_reason','decided_by','decided_at','invalidated_at','invalidated_by','invalidate_reason'];
BEGIN
  IF (to_jsonb(NEW) - mutaveis) <> (to_jsonb(OLD) - mutaveis) OR OLD.invalidated_at IS NOT NULL OR (OLD.decided_at IS NOT NULL AND (NEW.decision, NEW.antiviral, NEW.decision_reason, NEW.decided_by, NEW.decided_at) IS DISTINCT FROM (OLD.decision, OLD.antiviral, OLD.decision_reason, OLD.decided_by, OLD.decided_at)) THEN
    RAISE EXCEPTION 'triagem de hepatite B não pode ser alterada: invalide e registre de novo' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS hbv_screenings_guarda ON hbv_screenings;
CREATE TRIGGER hbv_screenings_guarda BEFORE UPDATE ON hbv_screenings FOR EACH ROW EXECUTE FUNCTION hbv_screenings_guarda();


DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['hbv_screenings'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON hbv_screenings TO ligasystem_app;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON hbv_screenings FROM %I', r);
    END IF;
  END LOOP;
END $$;
