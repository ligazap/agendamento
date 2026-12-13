-- =====================================================================================
-- 138 · Atraso do profissional (ADR-150)
-- A recepção registra o atraso do profissional no dia (minutos e motivo). O último registro do dia vale; zero encerra.
-- Os pacientes ainda não atendidos do dia recebem o aviso pelo WhatsApp (evento appointment.delayed) com a nova
-- previsão. O registro não muda (só SELECT e INSERT).
-- =====================================================================================
CREATE TABLE IF NOT EXISTS schedule_delays (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  professional_id    uuid NOT NULL,
  day                date NOT NULL,
  delay_minutes      integer NOT NULL CHECK (delay_minutes BETWEEN 0 AND 240),
  reason             text CHECK (reason IS NULL OR length(reason) BETWEEN 3 AND 200),
  notified           integer NOT NULL DEFAULT 0 CHECK (notified >= 0),
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, professional_id) REFERENCES professionals(tenant_id, id),
  CHECK (delay_minutes = 0 OR reason IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS schedule_delays_day_idx ON schedule_delays (tenant_id, day, professional_id, created_at DESC);
CREATE INDEX IF NOT EXISTS schedule_delays_professional_idx ON schedule_delays (professional_id);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['schedule_delays'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
  END LOOP;
END $$;
GRANT SELECT, INSERT ON schedule_delays TO ligasystem_app;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON schedule_delays FROM %I', r);
    END IF;
  END LOOP;
END $$;
