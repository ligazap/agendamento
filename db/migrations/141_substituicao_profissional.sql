-- =====================================================================================
-- 141 · Substituição de profissional (ADR-154)
-- Os agendamentos de um profissional num período passam para outro da mesma especialidade, no mesmo horário, quando
-- ele tem grade no horário e está livre. A proposta é revista e aplicada pela remarcação da agenda (o paciente é
-- avisado); o que não tem substituto segue para a remarcação em lote.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS professional_substitutions (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  code               text NOT NULL CHECK (code ~ '^SUB-\d{4}-\d{6}$'),
  professional_id    uuid NOT NULL,
  substitute_id      uuid,
  from_date          date NOT NULL,
  to_date            date NOT NULL,
  reason             text NOT NULL CHECK (length(reason) BETWEEN 5 AND 300),
  status             text NOT NULL DEFAULT 'proposta' CHECK (status IN ('proposta','aplicada','cancelada')),
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  finished_at        timestamptz,
  finished_by        text,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code),
  FOREIGN KEY (tenant_id, professional_id) REFERENCES professionals(tenant_id, id),
  FOREIGN KEY (tenant_id, substitute_id) REFERENCES professionals(tenant_id, id),
  CHECK (to_date >= from_date AND to_date - from_date <= 62),
  CHECK (substitute_id IS DISTINCT FROM professional_id),
  CHECK ((status = 'proposta') = (finished_at IS NULL) AND (finished_at IS NULL) = (finished_by IS NULL))
);
CREATE INDEX IF NOT EXISTS professional_substitutions_prof_idx ON professional_substitutions (tenant_id, professional_id, from_date);
CREATE INDEX IF NOT EXISTS professional_substitutions_sub_idx ON professional_substitutions (substitute_id) WHERE substitute_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS professional_substitution_items (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  substitution_id    uuid NOT NULL,
  appointment_id     uuid NOT NULL,
  original_start     timestamptz NOT NULL,
  substitute_id      uuid,
  room_id            uuid,
  status             text NOT NULL CHECK (status IN ('proposto','sem_substituto','aplicado','ignorado','falhou')),
  error              text CHECK (error IS NULL OR length(error) <= 300),
  new_appointment_id uuid,
  UNIQUE (tenant_id, id),
  UNIQUE (substitution_id, appointment_id),
  FOREIGN KEY (tenant_id, substitution_id) REFERENCES professional_substitutions(tenant_id, id),
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointments(tenant_id, id),
  FOREIGN KEY (tenant_id, substitute_id) REFERENCES professionals(tenant_id, id),
  FOREIGN KEY (tenant_id, room_id) REFERENCES rooms(tenant_id, id),
  FOREIGN KEY (tenant_id, new_appointment_id) REFERENCES appointments(tenant_id, id),
  CHECK ((status IN ('proposto','aplicado')) = (substitute_id IS NOT NULL) OR status IN ('ignorado','falhou')),
  CHECK ((status = 'aplicado') = (new_appointment_id IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS professional_substitution_items_appt_idx ON professional_substitution_items (appointment_id);
CREATE INDEX IF NOT EXISTS professional_substitution_items_sub_idx ON professional_substitution_items (substitute_id) WHERE substitute_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS professional_substitution_items_room_idx ON professional_substitution_items (room_id) WHERE room_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS professional_substitution_items_new_idx ON professional_substitution_items (new_appointment_id) WHERE new_appointment_id IS NOT NULL;

-- a substituição só muda a situação, uma vez
CREATE OR REPLACE FUNCTION professional_substitutions_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE mutaveis text[] := ARRAY['status','finished_at','finished_by'];
BEGIN
  IF (to_jsonb(NEW) - mutaveis) <> (to_jsonb(OLD) - mutaveis) OR OLD.status <> 'proposta' THEN
    RAISE EXCEPTION 'substituição não pode ser alterada' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS professional_substitutions_guarda ON professional_substitutions;
CREATE TRIGGER professional_substitutions_guarda BEFORE UPDATE ON professional_substitutions FOR EACH ROW EXECUTE FUNCTION professional_substitutions_guarda();

-- o item só muda a situação a partir de proposto
CREATE OR REPLACE FUNCTION professional_substitution_items_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE mutaveis text[] := ARRAY['status','error','new_appointment_id'];
BEGIN
  IF (to_jsonb(NEW) - mutaveis) <> (to_jsonb(OLD) - mutaveis) OR OLD.status <> 'proposto' THEN
    RAISE EXCEPTION 'item da substituição não pode ser alterado' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS professional_substitution_items_guarda ON professional_substitution_items;
CREATE TRIGGER professional_substitution_items_guarda BEFORE UPDATE ON professional_substitution_items FOR EACH ROW EXECUTE FUNCTION professional_substitution_items_guarda();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['professional_substitutions', 'professional_substitution_items'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON professional_substitutions, professional_substitution_items TO ligasystem_app;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON professional_substitutions, professional_substitution_items FROM %I', r);
    END IF;
  END LOOP;
END $$;
