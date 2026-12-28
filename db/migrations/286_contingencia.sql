-- =====================================================================================
-- 286 · Plano para queda de internet (ADR-697)
-- contingency_packages: quem gerou o pacote do dia (agenda, contatos, alergias e fichas em branco) e quando.
-- contingency_entries: o que foi feito no papel e lançado depois. Com agendamento, guarda o resultado lançado; sem agendamento,
--   é um lembrete até alguém resolver. O lançamento não se altera; só a pendência é resolvida, uma vez.
-- =====================================================================================
CREATE TABLE contingency_packages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  day date NOT NULL,
  patients int NOT NULL CHECK (patients >= 0),
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX contingency_packages_dia_idx ON contingency_packages (tenant_id, day, created_at DESC);

CREATE TABLE contingency_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  day date NOT NULL,
  appointment_id uuid,
  outcome text NOT NULL CHECK (outcome IN ('realizado','faltou','sem_agendamento')),
  at_time time,
  patient_name text CHECK (length(btrim(patient_name)) BETWEEN 3 AND 120),
  note text CHECK (length(btrim(note)) BETWEEN 3 AND 500),
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz,
  resolved_by text,
  resolution text CHECK (length(btrim(resolution)) BETWEEN 3 AND 300),
  CHECK ((outcome = 'sem_agendamento') = (appointment_id IS NULL) AND (outcome = 'sem_agendamento') = (patient_name IS NOT NULL)),
  CHECK (outcome <> 'sem_agendamento' OR note IS NOT NULL),
  CHECK ((resolved_at IS NULL) = (resolved_by IS NULL) AND (resolved_at IS NULL) = (resolution IS NULL)),
  CHECK (resolved_at IS NULL OR outcome = 'sem_agendamento'),
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointments(tenant_id, id)
);
CREATE INDEX contingency_entries_dia_idx ON contingency_entries (tenant_id, day);
CREATE INDEX contingency_entries_ag_idx ON contingency_entries (tenant_id, appointment_id) WHERE appointment_id IS NOT NULL;
CREATE INDEX contingency_entries_pend_idx ON contingency_entries (tenant_id) WHERE outcome = 'sem_agendamento' AND resolved_at IS NULL;

CREATE FUNCTION contingency_entries_imutavel() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE livres text[] := ARRAY['resolved_at','resolved_by','resolution'];
BEGIN
  IF OLD.resolved_at IS NOT NULL OR (to_jsonb(NEW) - livres) IS DISTINCT FROM (to_jsonb(OLD) - livres) THEN
    RAISE EXCEPTION 'lançamento da contingência não pode ser alterado' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER contingency_entries_imutavel BEFORE UPDATE ON contingency_entries FOR EACH ROW EXECUTE FUNCTION contingency_entries_imutavel();

ALTER TABLE contingency_packages ENABLE ROW LEVEL SECURITY;
ALTER TABLE contingency_entries ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON contingency_packages USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant());
CREATE POLICY tenant_isolation ON contingency_entries USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant());
GRANT SELECT, INSERT, UPDATE ON contingency_packages, contingency_entries TO ligasystem_app;

DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN EXECUTE format('REVOKE ALL ON contingency_packages, contingency_entries FROM %I', r); END IF;
  END LOOP;
END $$;
