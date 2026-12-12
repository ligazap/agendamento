-- =====================================================================================
-- 098 · Conciliação medicamentosa (ADR-110)
-- Na transição do cuidado (admissão, início da quimio, pronto atendimento, alta, consulta), o farmacêutico lista os
-- remédios de uso em casa, decide cada um (manter, suspender, ajustar, substituir) e registra as discrepâncias; a não
-- intencional vira intervenção, com a resposta do médico. Concluída ou cancelada, a conciliação não muda.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS med_reconciliations (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES tenants(id),
  code            text NOT NULL,
  patient_id      uuid NOT NULL,
  appointment_id  uuid,
  transition      text NOT NULL CHECK (transition IN ('admissao','inicio_quimio','pronto_atendimento','alta','consulta')),
  sources         text[] NOT NULL CHECK (cardinality(sources) >= 1 AND sources <@ ARRAY['paciente','cuidador','receitas','embalagens','prontuario_externo','farmacia_comunitaria']::text[]),
  pharmacist_id   uuid NOT NULL,
  no_home_meds    boolean NOT NULL DEFAULT false,
  notes           text CHECK (notes IS NULL OR length(notes) BETWEEN 3 AND 2000),
  status          text NOT NULL DEFAULT 'em_andamento' CHECK (status IN ('em_andamento','concluida','cancelada')),
  started_at      timestamptz NOT NULL DEFAULT now(),
  started_by      text NOT NULL,
  concluded_at    timestamptz,
  concluded_by    text,
  cancel_reason   text CHECK (cancel_reason IS NULL OR length(cancel_reason) BETWEEN 5 AND 500),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointments(tenant_id, id),
  FOREIGN KEY (tenant_id, pharmacist_id) REFERENCES professionals(tenant_id, id),
  CHECK (status <> 'concluida' OR concluded_at IS NOT NULL),
  CHECK (status <> 'cancelada' OR cancel_reason IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS med_reconciliations_paciente_idx ON med_reconciliations (tenant_id, patient_id, started_at DESC);
CREATE INDEX IF NOT EXISTS med_reconciliations_abertas_idx ON med_reconciliations (tenant_id, started_at) WHERE status = 'em_andamento';
-- uma conciliação em andamento por paciente
CREATE UNIQUE INDEX IF NOT EXISTS med_reconciliations_andamento_uq ON med_reconciliations (tenant_id, patient_id) WHERE status = 'em_andamento';

CREATE TABLE IF NOT EXISTS med_reconciliation_items (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id         uuid NOT NULL REFERENCES tenants(id),
  reconciliation_id uuid NOT NULL,
  drug              text NOT NULL CHECK (length(drug) BETWEEN 2 AND 120),
  dose              text NOT NULL CHECK (length(dose) BETWEEN 1 AND 60),
  route             text NOT NULL CHECK (route IN ('oral','sublingual','subcutanea','intramuscular','endovenosa','topica','inalatoria','retal','transdermica','oftalmica','outra')),
  frequency         text NOT NULL CHECK (length(frequency) BETWEEN 2 AND 60),
  indication        text CHECK (indication IS NULL OR length(indication) BETWEEN 2 AND 120),
  last_dose_at      timestamptz,
  decision          text CHECK (decision IN ('manter','suspender','suspender_temporariamente','ajustar','substituir')),
  decision_note     text CHECK (decision_note IS NULL OR length(decision_note) BETWEEN 3 AND 500),
  discrepancy       text NOT NULL DEFAULT 'nenhuma' CHECK (discrepancy IN ('nenhuma','omissao','dose','frequencia','via','duplicidade','interacao','alergia','sem_indicacao','outra')),
  intentional       boolean,
  intervention      text CHECK (intervention IS NULL OR length(intervention) BETWEEN 5 AND 1000),
  response          text CHECK (response IN ('pendente','aceita','recusada')),
  response_by       uuid,
  response_note     text CHECK (response_note IS NULL OR length(response_note) BETWEEN 3 AND 500),
  responded_at      timestamptz,
  responded_by      text,
  removed_reason    text CHECK (removed_reason IS NULL OR length(removed_reason) BETWEEN 5 AND 300),
  created_by        text NOT NULL,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_by        text,
  updated_at        timestamptz,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, reconciliation_id) REFERENCES med_reconciliations(tenant_id, id),
  FOREIGN KEY (tenant_id, response_by) REFERENCES professionals(tenant_id, id),
  CHECK ((discrepancy = 'nenhuma') = (intentional IS NULL)),
  CHECK (intentional IS NOT false OR (intervention IS NOT NULL AND response IS NOT NULL)),
  CHECK (response IS NULL OR response = 'pendente' OR (response_by IS NOT NULL AND responded_at IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS med_reconciliation_items_conc_idx ON med_reconciliation_items (tenant_id, reconciliation_id);

CREATE OR REPLACE FUNCTION med_reconciliations_fechada() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF OLD.status <> 'em_andamento' THEN
    RAISE EXCEPTION 'conciliação concluída não pode ser alterada' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.patient_id IS DISTINCT FROM OLD.patient_id OR NEW.code IS DISTINCT FROM OLD.code OR NEW.started_at IS DISTINCT FROM OLD.started_at THEN
    RAISE EXCEPTION 'a conciliação não muda de paciente' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS med_reconciliations_fechada ON med_reconciliations;
CREATE TRIGGER med_reconciliations_fechada BEFORE UPDATE ON med_reconciliations FOR EACH ROW EXECUTE FUNCTION med_reconciliations_fechada();

-- item só entra ou muda com a conciliação em andamento
CREATE OR REPLACE FUNCTION med_reconciliation_items_fechada() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE s text;
BEGIN
  SELECT status INTO s FROM med_reconciliations WHERE id = NEW.reconciliation_id;
  IF s IS DISTINCT FROM 'em_andamento' THEN
    RAISE EXCEPTION 'conciliação concluída não pode ser alterada' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' AND (NEW.reconciliation_id IS DISTINCT FROM OLD.reconciliation_id OR NEW.created_at IS DISTINCT FROM OLD.created_at) THEN
    RAISE EXCEPTION 'o item não muda de conciliação' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS med_reconciliation_items_fechada ON med_reconciliation_items;
CREATE TRIGGER med_reconciliation_items_fechada BEFORE INSERT OR UPDATE ON med_reconciliation_items FOR EACH ROW EXECUTE FUNCTION med_reconciliation_items_fechada();

ALTER TABLE med_reconciliations ENABLE ROW LEVEL SECURITY;
ALTER TABLE med_reconciliation_items ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
  CREATE POLICY tenant_isolation ON med_reconciliations USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant());
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  CREATE POLICY tenant_isolation ON med_reconciliation_items USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant());
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
GRANT SELECT, INSERT, UPDATE ON med_reconciliations, med_reconciliation_items TO ligasystem_app;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON med_reconciliations, med_reconciliation_items FROM %I', r);
    END IF;
  END LOOP;
END $$;
