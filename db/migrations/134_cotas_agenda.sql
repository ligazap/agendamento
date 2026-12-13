-- =====================================================================================
-- 134 · Cotas de vagas por convênio (ADR-146)
-- Reserva de parte da agenda de consultas de um profissional para uma categoria de paciente: um convênio, o SUS, o
-- particular ou a primeira consulta. A cota vale por dia (todos os dias ou um dia da semana), opcionalmente só para
-- um procedimento. Fora da categoria, o agendamento só ocupa a vaga se sobrarem livres as vagas ainda reservadas; a
-- sobra é liberada a partir de N dias antes da data. A regra não muda: é desativada e criada de novo.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS schedule_quotas (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  professional_id    uuid NOT NULL,
  procedure_id       uuid,
  weekday            smallint CHECK (weekday IS NULL OR weekday BETWEEN 0 AND 6),
  category           text NOT NULL CHECK (category IN ('convenio','particular','sus','primeira_consulta')),
  insurer_id         uuid,
  slots              integer NOT NULL CHECK (slots BETWEEN 1 AND 50),
  release_days       integer NOT NULL DEFAULT 2 CHECK (release_days BETWEEN 0 AND 30),
  notes              text CHECK (notes IS NULL OR length(notes) <= 300),
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  deactivated_at     timestamptz,
  deactivated_by     text,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, professional_id) REFERENCES professionals(tenant_id, id),
  FOREIGN KEY (tenant_id, procedure_id) REFERENCES procedures(tenant_id, id),
  FOREIGN KEY (tenant_id, insurer_id) REFERENCES insurers(tenant_id, id),
  CHECK ((category = 'convenio') = (insurer_id IS NOT NULL)),
  CHECK (active = (deactivated_at IS NULL) AND (deactivated_at IS NULL) = (deactivated_by IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS schedule_quotas_unica ON schedule_quotas (tenant_id, professional_id, coalesce(procedure_id, '00000000-0000-0000-0000-000000000000'::uuid),
  coalesce(weekday, -1), category, coalesce(insurer_id, '00000000-0000-0000-0000-000000000000'::uuid)) WHERE active;
CREATE INDEX IF NOT EXISTS schedule_quotas_professional_idx ON schedule_quotas (professional_id) WHERE active;
CREATE INDEX IF NOT EXISTS schedule_quotas_procedure_idx ON schedule_quotas (procedure_id) WHERE procedure_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS schedule_quotas_insurer_idx ON schedule_quotas (insurer_id) WHERE insurer_id IS NOT NULL;

CREATE OR REPLACE FUNCTION schedule_quotas_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE mutaveis text[] := ARRAY['active','deactivated_at','deactivated_by'];
BEGIN
  IF (to_jsonb(NEW) - mutaveis) <> (to_jsonb(OLD) - mutaveis) OR NOT OLD.active THEN
    RAISE EXCEPTION 'cota de agenda não pode ser alterada' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS schedule_quotas_guarda ON schedule_quotas;
CREATE TRIGGER schedule_quotas_guarda BEFORE UPDATE ON schedule_quotas FOR EACH ROW EXECUTE FUNCTION schedule_quotas_guarda();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['schedule_quotas'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON schedule_quotas TO ligasystem_app;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON schedule_quotas FROM %I', r);
    END IF;
  END LOOP;
END $$;
