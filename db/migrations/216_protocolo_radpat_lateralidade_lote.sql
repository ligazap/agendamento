-- =====================================================================================
-- 216 · Protocolo do exame (ADR-284), correlação radiopatológica (ADR-285), lateralidade do
-- exame (ADR-286) e lote do contraste (ADR-287)
--  - exam_protocol_rules e exam_protocols: modalidades que pedem o protocolo e o protocolo de cada exame.
--  - radpath_cases e radpath_results: BI-RADS 4/5 do laudo e o resultado da biópsia.
--  - laterality_procedures, exam_lateralities e exam_laterality_checks: lado exigido, informado e conferido.
--  - contrast_lot_recalls e contrast_lot_recall_contacts: recolhimento do lote e o contato dos pacientes.
--  Só ligasystem_app; sem DELETE.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS exam_protocol_rules (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  modality           text NOT NULL CHECK (modality IN ('pet_ct','tomografia','ressonancia','ultrassom','mamografia')),
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  deactivated_by     text,
  deactivated_at     timestamptz,
  UNIQUE (tenant_id, id),
  CHECK (active = (deactivated_at IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS exam_protocol_rules_ux ON exam_protocol_rules (tenant_id, modality) WHERE active;

CREATE TABLE IF NOT EXISTS exam_protocols (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  appointment_id     uuid NOT NULL,
  contrast           text NOT NULL CHECK (contrast IN ('sem','com','sem_e_com')),
  protocol           text NOT NULL CHECK (length(btrim(protocol)) BETWEEN 3 AND 300),
  radiologist_id     uuid NOT NULL,
  notes              text CHECK (notes IS NULL OR length(btrim(notes)) BETWEEN 3 AND 300),
  recorded_by        text NOT NULL,
  recorded_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointments(tenant_id, id),
  FOREIGN KEY (tenant_id, radiologist_id) REFERENCES professionals(tenant_id, id)
);
CREATE INDEX IF NOT EXISTS exam_protocols_ix ON exam_protocols (tenant_id, appointment_id, recorded_at DESC);

CREATE TABLE IF NOT EXISTS radpath_cases (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  appointment_id     uuid NOT NULL,
  category           text NOT NULL CHECK (category IN ('birads_4','birads_5')),
  notes              text CHECK (notes IS NULL OR length(btrim(notes)) BETWEEN 3 AND 300),
  recorded_by        text NOT NULL,
  recorded_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, appointment_id),
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointments(tenant_id, id)
);

CREATE TABLE IF NOT EXISTS radpath_results (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  case_id            uuid NOT NULL,
  biopsy_date        date NOT NULL,
  result             text NOT NULL CHECK (result IN ('maligno','alto_risco','benigno','insuficiente')),
  concordant         boolean NOT NULL,
  notes              text CHECK (notes IS NULL OR length(btrim(notes)) BETWEEN 3 AND 500),
  recorded_by        text NOT NULL,
  recorded_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, case_id),
  CHECK (concordant OR notes IS NOT NULL),
  FOREIGN KEY (tenant_id, case_id) REFERENCES radpath_cases(tenant_id, id)
);

CREATE TABLE IF NOT EXISTS laterality_procedures (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  procedure_id       uuid NOT NULL,
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  deactivated_by     text,
  deactivated_at     timestamptz,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, procedure_id) REFERENCES procedures(tenant_id, id),
  CHECK (active = (deactivated_at IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS laterality_procedures_ux ON laterality_procedures (tenant_id, procedure_id) WHERE active;

CREATE TABLE IF NOT EXISTS exam_lateralities (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  appointment_id     uuid NOT NULL,
  side               text NOT NULL CHECK (side IN ('direita','esquerda','bilateral')),
  reason             text CHECK (reason IS NULL OR length(btrim(reason)) BETWEEN 5 AND 300),
  recorded_by        text NOT NULL,
  recorded_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointments(tenant_id, id)
);
CREATE INDEX IF NOT EXISTS exam_lateralities_ix ON exam_lateralities (tenant_id, appointment_id, recorded_at DESC);

CREATE TABLE IF NOT EXISTS exam_laterality_checks (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  appointment_id     uuid NOT NULL,
  laterality_id      uuid NOT NULL,
  confirmed_side     text NOT NULL CHECK (confirmed_side IN ('direita','esquerda','bilateral')),
  matches            boolean NOT NULL,
  notes              text CHECK (notes IS NULL OR length(btrim(notes)) BETWEEN 5 AND 300),
  recorded_by        text NOT NULL,
  recorded_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CHECK (matches OR notes IS NOT NULL),
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointments(tenant_id, id),
  FOREIGN KEY (tenant_id, laterality_id) REFERENCES exam_lateralities(tenant_id, id)
);
CREATE INDEX IF NOT EXISTS exam_laterality_checks_ix ON exam_laterality_checks (tenant_id, appointment_id, recorded_at DESC);

CREATE TABLE IF NOT EXISTS contrast_lot_recalls (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  lot_id             uuid NOT NULL,
  reason             text NOT NULL CHECK (length(btrim(reason)) BETWEEN 5 AND 300),
  recorded_by        text NOT NULL,
  recorded_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, lot_id),
  FOREIGN KEY (tenant_id, lot_id) REFERENCES inventory_lots(tenant_id, id)
);

CREATE TABLE IF NOT EXISTS contrast_lot_recall_contacts (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  recall_id          uuid NOT NULL,
  appointment_id     uuid NOT NULL,
  outcome            text NOT NULL CHECK (outcome IN ('sem_reacao','reacao_leve','reacao_grave','nao_localizado')),
  notes              text CHECK (notes IS NULL OR length(btrim(notes)) BETWEEN 3 AND 300),
  recorded_by        text NOT NULL,
  recorded_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, recall_id, appointment_id),
  CHECK (outcome <> 'reacao_grave' OR notes IS NOT NULL),
  FOREIGN KEY (tenant_id, recall_id) REFERENCES contrast_lot_recalls(tenant_id, id),
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointments(tenant_id, id)
);

DROP TRIGGER IF EXISTS exam_protocol_rules_guarda ON exam_protocol_rules;
CREATE TRIGGER exam_protocol_rules_guarda BEFORE UPDATE ON exam_protocol_rules FOR EACH ROW EXECUTE FUNCTION regra_so_desativa();
DROP TRIGGER IF EXISTS exam_protocols_guarda ON exam_protocols;
CREATE TRIGGER exam_protocols_guarda BEFORE UPDATE ON exam_protocols FOR EACH ROW EXECUTE FUNCTION so_insercao();
DROP TRIGGER IF EXISTS radpath_cases_guarda ON radpath_cases;
CREATE TRIGGER radpath_cases_guarda BEFORE UPDATE ON radpath_cases FOR EACH ROW EXECUTE FUNCTION so_insercao();
DROP TRIGGER IF EXISTS radpath_results_guarda ON radpath_results;
CREATE TRIGGER radpath_results_guarda BEFORE UPDATE ON radpath_results FOR EACH ROW EXECUTE FUNCTION so_insercao();
DROP TRIGGER IF EXISTS laterality_procedures_guarda ON laterality_procedures;
CREATE TRIGGER laterality_procedures_guarda BEFORE UPDATE ON laterality_procedures FOR EACH ROW EXECUTE FUNCTION regra_so_desativa();
DROP TRIGGER IF EXISTS exam_lateralities_guarda ON exam_lateralities;
CREATE TRIGGER exam_lateralities_guarda BEFORE UPDATE ON exam_lateralities FOR EACH ROW EXECUTE FUNCTION so_insercao();
DROP TRIGGER IF EXISTS exam_laterality_checks_guarda ON exam_laterality_checks;
CREATE TRIGGER exam_laterality_checks_guarda BEFORE UPDATE ON exam_laterality_checks FOR EACH ROW EXECUTE FUNCTION so_insercao();
DROP TRIGGER IF EXISTS contrast_lot_recalls_guarda ON contrast_lot_recalls;
CREATE TRIGGER contrast_lot_recalls_guarda BEFORE UPDATE ON contrast_lot_recalls FOR EACH ROW EXECUTE FUNCTION so_insercao();
DROP TRIGGER IF EXISTS contrast_lot_recall_contacts_guarda ON contrast_lot_recall_contacts;
CREATE TRIGGER contrast_lot_recall_contacts_guarda BEFORE UPDATE ON contrast_lot_recall_contacts FOR EACH ROW EXECUTE FUNCTION so_insercao();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['exam_protocol_rules', 'exam_protocols', 'radpath_cases', 'radpath_results', 'laterality_procedures', 'exam_lateralities', 'exam_laterality_checks', 'contrast_lot_recalls', 'contrast_lot_recall_contacts'] LOOP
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
      FOREACH t IN ARRAY ARRAY['exam_protocol_rules', 'exam_protocols', 'radpath_cases', 'radpath_results', 'laterality_procedures', 'exam_lateralities', 'exam_laterality_checks', 'contrast_lot_recalls', 'contrast_lot_recall_contacts'] LOOP
        EXECUTE format('REVOKE ALL ON %I FROM %I', t, r);
      END LOOP;
    END IF;
  END LOOP;
END $$;
