-- 274 · Alergia e interação na prescrição (ADR-675)

-- Grupos de medicamentos (ex.: Penicilinas) e interações, mantidos pela farmácia.
-- Só valem na conferência depois de validados por alguém da farmácia; validados, o conteúdo não muda (inativa e cadastra outro).
CREATE TABLE IF NOT EXISTS drug_groups (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenants(id),
  name          text NOT NULL CHECK (length(btrim(name)) BETWEEN 3 AND 80),
  members       text[] NOT NULL CHECK (cardinality(members) BETWEEN 1 AND 60),
  status        text NOT NULL DEFAULT 'em_revisao' CHECK (status IN ('em_revisao','validada','inativa')),
  created_by    text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  validated_by  text,
  validated_at  timestamptz,
  inactivated_by text,
  inactivated_at timestamptz,
  inactive_reason text CHECK (inactive_reason IS NULL OR length(btrim(inactive_reason)) BETWEEN 3 AND 300),
  UNIQUE (tenant_id, id),
  CHECK (status <> 'validada' OR validated_at IS NOT NULL),
  CHECK ((validated_at IS NULL) = (validated_by IS NULL)),
  CHECK ((status = 'inativa') = (inactivated_at IS NOT NULL AND inactivated_by IS NOT NULL AND inactive_reason IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS drug_groups_nome_uq ON drug_groups (tenant_id, lower(name)) WHERE status <> 'inativa';

CREATE TABLE IF NOT EXISTS drug_interactions (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenants(id),
  drug_a        text NOT NULL CHECK (length(btrim(drug_a)) BETWEEN 3 AND 80),   -- medicamento ou nome de um grupo
  drug_b        text NOT NULL CHECK (length(btrim(drug_b)) BETWEEN 3 AND 80),
  severity      text NOT NULL CHECK (severity IN ('contraindicada','grave','moderada')),
  effect        text NOT NULL CHECK (length(btrim(effect)) BETWEEN 5 AND 300),
  management    text CHECK (management IS NULL OR length(btrim(management)) BETWEEN 5 AND 300),
  status        text NOT NULL DEFAULT 'em_revisao' CHECK (status IN ('em_revisao','validada','inativa')),
  created_by    text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  validated_by  text,
  validated_at  timestamptz,
  inactivated_by text,
  inactivated_at timestamptz,
  inactive_reason text CHECK (inactive_reason IS NULL OR length(btrim(inactive_reason)) BETWEEN 3 AND 300),
  UNIQUE (tenant_id, id),
  CHECK (lower(drug_a) <> lower(drug_b)),
  CHECK (status <> 'validada' OR validated_at IS NOT NULL),
  CHECK ((validated_at IS NULL) = (validated_by IS NULL)),
  CHECK ((status = 'inativa') = (inactivated_at IS NOT NULL AND inactivated_by IS NOT NULL AND inactive_reason IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS drug_interactions_par_uq
  ON drug_interactions (tenant_id, least(lower(drug_a), lower(drug_b)), greatest(lower(drug_a), lower(drug_b))) WHERE status <> 'inativa';

-- Prescrição feita apesar do alerta: o que foi mostrado e a justificativa. Só inserção.
CREATE TABLE IF NOT EXISTS prescription_overrides (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenants(id),
  patient_id    uuid NOT NULL,
  origin        text NOT NULL CHECK (origin IN ('receita','enfermagem','quimio_oral')),
  record_id     uuid NOT NULL,
  alerts        jsonb NOT NULL CHECK (jsonb_typeof(alerts) = 'array' AND jsonb_array_length(alerts) > 0),
  justification text NOT NULL CHECK (length(btrim(justification)) BETWEEN 10 AND 500),
  created_by    text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id)
);
CREATE INDEX IF NOT EXISTS prescription_overrides_data_idx ON prescription_overrides (tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS prescription_overrides_registro_idx ON prescription_overrides (tenant_id, origin, record_id);
CREATE INDEX IF NOT EXISTS prescription_overrides_paciente_idx ON prescription_overrides (tenant_id, patient_id);

-- Regra validada ou inativa: o conteúdo não muda e a inativa não volta.
CREATE OR REPLACE FUNCTION drug_rules_congeladas() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE fora text[] := ARRAY['status','validated_by','validated_at','inactivated_by','inactivated_at','inactive_reason'];
BEGIN
  IF OLD.status = 'inativa' OR (to_jsonb(NEW) - fora) IS DISTINCT FROM (to_jsonb(OLD) - fora)
     OR (OLD.status = 'validada' AND (NEW.status = 'em_revisao' OR NEW.validated_by IS DISTINCT FROM OLD.validated_by OR NEW.validated_at IS DISTINCT FROM OLD.validated_at)) THEN
    RAISE EXCEPTION 'regra de medicamento não pode ser alterada: inative e cadastre outra' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS drug_groups_congelado ON drug_groups;
CREATE TRIGGER drug_groups_congelado BEFORE UPDATE ON drug_groups FOR EACH ROW EXECUTE FUNCTION drug_rules_congeladas();
DROP TRIGGER IF EXISTS drug_interactions_congelada ON drug_interactions;
CREATE TRIGGER drug_interactions_congelada BEFORE UPDATE ON drug_interactions FOR EACH ROW EXECUTE FUNCTION drug_rules_congeladas();

-- RLS, política e grants (sem DELETE; sem anon/authenticated; sem worker); a justificativa é só inserção
DO $$ DECLARE t text; r text;
BEGIN
  FOREACH t IN ARRAY ARRAY['drug_groups','drug_interactions','prescription_overrides'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
    EXECUTE format('REVOKE ALL ON %I FROM ligasystem_app', t);
    EXECUTE format('GRANT SELECT, INSERT%s ON %I TO ligasystem_app', CASE WHEN t = 'prescription_overrides' THEN '' ELSE ', UPDATE' END, t);
    FOREACH r IN ARRAY ARRAY['anon','authenticated'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('REVOKE ALL ON %I FROM %I', t, r);
      END IF;
    END LOOP;
  END LOOP;
END $$;
