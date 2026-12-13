-- =====================================================================================
-- 133 · Fila cirúrgica (ADR-145)
-- Lista de espera de cirurgias com a prioridade clínica (urgência, oncológica, prioritária, eletiva) e o prazo-alvo,
-- as pendências pré-operatórias (exames, risco cirúrgico, autorização do convênio, consentimento) e o agendamento
-- no mapa cirúrgico a partir da fila. Só agenda com as pendências resolvidas. Retirar da fila exige motivo.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS surgical_queue (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  code               text NOT NULL CHECK (code ~ '^FCR-\d{4}-\d{6}$'),
  patient_id         uuid NOT NULL,
  procedure_id       uuid NOT NULL,
  professional_id    uuid,
  priority           text NOT NULL CHECK (priority IN ('urgencia','oncologica','prioritaria','eletiva')),
  target_days        integer NOT NULL CHECK (target_days BETWEEN 1 AND 365),
  indicated_on       date NOT NULL,
  cid                text CHECK (cid IS NULL OR cid ~ '^[A-Z]\d{2}(\.?\d{1,2})?$'),
  laterality         text CHECK (laterality IS NULL OR laterality IN ('direita','esquerda','bilateral','nao_se_aplica')),
  notes              text CHECK (notes IS NULL OR length(notes) <= 500),
  checklist          jsonb NOT NULL DEFAULT '{}'::jsonb,
  status             text NOT NULL DEFAULT 'aguardando' CHECK (status IN ('aguardando','agendado','removido')),
  appointment_id     uuid,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  removed_at         timestamptz,
  removed_by         text,
  remove_reason      text CHECK (remove_reason IS NULL OR length(remove_reason) BETWEEN 5 AND 300),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  FOREIGN KEY (tenant_id, procedure_id) REFERENCES procedures(tenant_id, id),
  FOREIGN KEY (tenant_id, professional_id) REFERENCES professionals(tenant_id, id),
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointments(tenant_id, id),
  CHECK ((status = 'removido') = (removed_at IS NOT NULL) AND (removed_at IS NULL) = (removed_by IS NULL) AND (removed_at IS NULL) = (remove_reason IS NULL)),
  CHECK (status <> 'agendado' OR appointment_id IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS surgical_queue_status_idx ON surgical_queue (tenant_id, status, priority);
CREATE INDEX IF NOT EXISTS surgical_queue_patient_idx ON surgical_queue (tenant_id, patient_id);
CREATE INDEX IF NOT EXISTS surgical_queue_appointment_idx ON surgical_queue (appointment_id) WHERE appointment_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS surgical_queue_procedure_idx ON surgical_queue (procedure_id);
CREATE INDEX IF NOT EXISTS surgical_queue_professional_idx ON surgical_queue (professional_id) WHERE professional_id IS NOT NULL;

CREATE OR REPLACE FUNCTION surgical_queue_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE mutaveis text[] := ARRAY['priority','target_days','professional_id','checklist','status','appointment_id','removed_at','removed_by','remove_reason'];
BEGIN
  IF (to_jsonb(NEW) - mutaveis) <> (to_jsonb(OLD) - mutaveis) OR OLD.status = 'removido' THEN
    RAISE EXCEPTION 'item da fila cirúrgica não pode ser alterado' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS surgical_queue_guarda ON surgical_queue;
CREATE TRIGGER surgical_queue_guarda BEFORE UPDATE ON surgical_queue FOR EACH ROW EXECUTE FUNCTION surgical_queue_guarda();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['surgical_queue'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON surgical_queue TO ligasystem_app;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON surgical_queue FROM %I', r);
    END IF;
  END LOOP;
END $$;
