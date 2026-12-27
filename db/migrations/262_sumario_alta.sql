-- =====================================================================================
-- 262 · Sumário de alta verificável (ADR-650)
-- Documento emitido ao fim de um atendimento/internação, em nome do médico do atendimento (nome e conselho
-- congelados), com motivo, diagnósticos, resumo da evolução, procedimentos, medicações na alta, orientações e
-- retorno. O CID só com a autorização expressa do paciente. O texto é congelado (hash, gatilho) e tem código de
-- verificação, conferido em /verificar com o período e o médico, sem os diagnósticos, as medicações nem o texto.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS discharge_summaries (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id             uuid NOT NULL REFERENCES tenants(id),
  code                  text NOT NULL CHECK (code ~ '^SUM-\d{4}-\d{6}$'),
  patient_id            uuid NOT NULL,
  appointment_id        uuid NOT NULL,
  professional_id       uuid NOT NULL,
  professional_name     text NOT NULL,
  professional_council  text NOT NULL,
  admission_date        date,
  discharge_date        date NOT NULL,
  reason                text NOT NULL CHECK (length(reason) BETWEEN 10 AND 2000),
  diagnoses             text NOT NULL CHECK (length(diagnoses) BETWEEN 3 AND 2000),
  procedures            text CHECK (procedures IS NULL OR length(procedures) BETWEEN 3 AND 2000),
  hospital_course       text NOT NULL CHECK (length(hospital_course) BETWEEN 20 AND 4000),
  discharge_meds        text CHECK (discharge_meds IS NULL OR length(discharge_meds) BETWEEN 3 AND 3000),
  recommendations       text NOT NULL CHECK (length(recommendations) BETWEEN 10 AND 3000),
  followup              text CHECK (followup IS NULL OR length(followup) BETWEEN 3 AND 1000),
  cid                   text CHECK (cid IS NULL OR cid ~ '^[A-Z]\d{2}(\.\d{1,2})?$'),
  cid_authorized        boolean NOT NULL DEFAULT false,
  content               text NOT NULL CHECK (length(content) BETWEEN 40 AND 12000),
  content_sha256        text NOT NULL CHECK (content_sha256 ~ '^[a-f0-9]{64}$'),
  verification_code     text NOT NULL CHECK (verification_code ~ '^[A-HJ-NP-Z2-9]{10}$'),
  issued_by             text NOT NULL,
  issued_at             timestamptz NOT NULL DEFAULT now(),
  cancelled_at          timestamptz,
  cancelled_by          text,
  cancel_reason         text,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code),
  UNIQUE (verification_code),
  CHECK (admission_date IS NULL OR admission_date <= discharge_date),
  CHECK (cid IS NULL OR cid_authorized),
  CHECK ((cancelled_at IS NULL) = (cancelled_by IS NULL) AND (cancelled_at IS NULL) = (cancel_reason IS NULL)),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointments(tenant_id, id),
  FOREIGN KEY (tenant_id, professional_id) REFERENCES professionals(tenant_id, id)
);
CREATE INDEX IF NOT EXISTS discharge_summaries_paciente_idx ON discharge_summaries (tenant_id, patient_id, issued_at DESC);
CREATE INDEX IF NOT EXISTS discharge_summaries_data_idx ON discharge_summaries (tenant_id, issued_at DESC);
-- um sumário de alta válido por atendimento (para mudar, cancela e emite outro)
CREATE UNIQUE INDEX IF NOT EXISTS discharge_summaries_um_ativo_uq ON discharge_summaries (tenant_id, appointment_id) WHERE cancelled_at IS NULL;

-- o que foi emitido não muda: só o cancelamento (uma vez)
CREATE OR REPLACE FUNCTION discharge_summaries_imutavel() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF (NEW.code, NEW.patient_id, NEW.appointment_id, NEW.professional_id, NEW.professional_name, NEW.professional_council,
      NEW.admission_date, NEW.discharge_date, NEW.reason, NEW.diagnoses, NEW.procedures, NEW.hospital_course, NEW.discharge_meds,
      NEW.recommendations, NEW.followup, NEW.cid, NEW.cid_authorized, NEW.content, NEW.content_sha256, NEW.verification_code,
      NEW.issued_by, NEW.issued_at)
     IS DISTINCT FROM
     (OLD.code, OLD.patient_id, OLD.appointment_id, OLD.professional_id, OLD.professional_name, OLD.professional_council,
      OLD.admission_date, OLD.discharge_date, OLD.reason, OLD.diagnoses, OLD.procedures, OLD.hospital_course, OLD.discharge_meds,
      OLD.recommendations, OLD.followup, OLD.cid, OLD.cid_authorized, OLD.content, OLD.content_sha256, OLD.verification_code,
      OLD.issued_by, OLD.issued_at) THEN
    RAISE EXCEPTION 'sumário de alta emitido não pode ser alterado' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.cancelled_at IS NOT NULL THEN
    RAISE EXCEPTION 'sumário de alta já cancelado' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS discharge_summaries_imutavel ON discharge_summaries;
CREATE TRIGGER discharge_summaries_imutavel BEFORE UPDATE ON discharge_summaries FOR EACH ROW EXECUTE FUNCTION discharge_summaries_imutavel();

-- conferência pública, sem login: do código ao sumário e ao hospital
CREATE OR REPLACE FUNCTION discharge_summary_lookup(p_code text)
RETURNS TABLE (discharge_summary_id uuid, tenant_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT d.id, d.tenant_id FROM discharge_summaries d JOIN tenants t ON t.id = d.tenant_id AND t.active WHERE d.verification_code = p_code
$$;
REVOKE ALL ON FUNCTION discharge_summary_lookup(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION discharge_summary_lookup(text) TO ligasystem_app;

ALTER TABLE discharge_summaries ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
  CREATE POLICY tenant_isolation ON discharge_summaries USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant());
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
GRANT SELECT, INSERT, UPDATE ON discharge_summaries TO ligasystem_app;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON discharge_summaries FROM %I', r);
      EXECUTE format('REVOKE ALL ON FUNCTION discharge_summary_lookup(text) FROM %I', r);
    END IF;
  END LOOP;
END $$;
