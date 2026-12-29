-- =====================================================================================
-- 287 · Fichas por especialidade (ADR-698)
-- clinical_forms: a ficha que o administrador monta (campos em JSON). Cada mudança de campos sobe a versão.
-- clinical_form_entries: a ficha preenchida e assinada. Guarda a cópia dos campos daquela versão e não se altera:
--   a correção é outra ficha que substitui a anterior, com motivo. A unificação de cadastros pode mudar só o paciente.
-- =====================================================================================
CREATE TABLE clinical_forms (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  code text NOT NULL,
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 2 AND 80),
  specialty_id uuid,
  version int NOT NULL DEFAULT 1 CHECK (version >= 1),
  fields jsonb NOT NULL CHECK (jsonb_typeof(fields) = 'array' AND jsonb_array_length(fields) BETWEEN 1 AND 60),
  active boolean NOT NULL DEFAULT true,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by text,
  updated_at timestamptz,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code),
  FOREIGN KEY (tenant_id, specialty_id) REFERENCES specialties(tenant_id, id)
);
CREATE UNIQUE INDEX clinical_forms_nome_idx ON clinical_forms (tenant_id, lower(name)) WHERE active;
CREATE INDEX clinical_forms_esp_idx ON clinical_forms (tenant_id, specialty_id) WHERE specialty_id IS NOT NULL;

CREATE TABLE clinical_form_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  code text NOT NULL,
  form_id uuid NOT NULL,
  form_name text NOT NULL,
  form_version int NOT NULL,
  fields jsonb NOT NULL,
  answers jsonb NOT NULL CHECK (jsonb_typeof(answers) = 'object'),
  patient_id uuid NOT NULL,
  appointment_id uuid,
  professional_id uuid NOT NULL,
  replaces_id uuid,
  replace_reason text CHECK (length(btrim(replace_reason)) BETWEEN 3 AND 300),
  signed_by text NOT NULL,
  signed_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code),
  CHECK ((replaces_id IS NULL) = (replace_reason IS NULL)),
  FOREIGN KEY (tenant_id, form_id) REFERENCES clinical_forms(tenant_id, id),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointments(tenant_id, id),
  FOREIGN KEY (tenant_id, professional_id) REFERENCES professionals(tenant_id, id),
  FOREIGN KEY (tenant_id, replaces_id) REFERENCES clinical_form_entries(tenant_id, id)
);
-- uma ficha só é substituída uma vez
CREATE UNIQUE INDEX clinical_form_entries_subst_idx ON clinical_form_entries (tenant_id, replaces_id) WHERE replaces_id IS NOT NULL;
CREATE INDEX clinical_form_entries_pac_idx ON clinical_form_entries (tenant_id, patient_id, signed_at DESC);
CREATE INDEX clinical_form_entries_form_idx ON clinical_form_entries (tenant_id, form_id);
CREATE INDEX clinical_form_entries_ag_idx ON clinical_form_entries (tenant_id, appointment_id) WHERE appointment_id IS NOT NULL;
CREATE INDEX clinical_form_entries_prof_idx ON clinical_form_entries (tenant_id, professional_id);

CREATE FUNCTION clinical_form_entries_imutavel() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF (to_jsonb(NEW) - 'patient_id') IS DISTINCT FROM (to_jsonb(OLD) - 'patient_id') THEN
    RAISE EXCEPTION 'ficha assinada não pode ser alterada' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER clinical_form_entries_imutavel BEFORE UPDATE ON clinical_form_entries FOR EACH ROW EXECUTE FUNCTION clinical_form_entries_imutavel();

ALTER TABLE clinical_forms ENABLE ROW LEVEL SECURITY;
ALTER TABLE clinical_form_entries ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON clinical_forms USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant());
CREATE POLICY tenant_isolation ON clinical_form_entries USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant());
GRANT SELECT, INSERT, UPDATE ON clinical_forms, clinical_form_entries TO ligasystem_app;

DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN EXECUTE format('REVOKE ALL ON clinical_forms, clinical_form_entries FROM %I', r); END IF;
  END LOOP;
END $$;
