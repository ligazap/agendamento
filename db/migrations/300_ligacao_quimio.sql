-- Ligação depois da quimioterapia (ADR-715): cada tentativa é uma linha, que não muda. A lista de quem falta ligar sai da agenda.
-- Os sintomas ditos ao telefone viram um relato do diário (symptom_reports), com as mesmas regras de alarme.
CREATE TABLE chemo_calls (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES tenants(id),
  appointment_id  uuid NOT NULL,
  result          text NOT NULL CHECK (result IN ('falou', 'nao_atendeu', 'sem_contato', 'dispensada')),
  spoke_with      text CHECK (spoke_with IN ('paciente', 'cuidador')),
  report_id       uuid,
  guidance        jsonb CHECK (jsonb_typeof(guidance) = 'object'),
  note            text CHECK (length(btrim(note)) BETWEEN 2 AND 1000),
  created_by      text NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointments(tenant_id, id),
  FOREIGN KEY (tenant_id, report_id) REFERENCES symptom_reports(tenant_id, id),
  CHECK ((result = 'falou') = (report_id IS NOT NULL) AND (result = 'falou') = (spoke_with IS NOT NULL) AND (result = 'falou') = (guidance IS NOT NULL)),
  CHECK (result <> 'dispensada' OR note IS NOT NULL)
);
-- uma ligação encerra a pendência daquela aplicação
CREATE UNIQUE INDEX chemo_calls_encerrada_uq ON chemo_calls (tenant_id, appointment_id) WHERE result <> 'nao_atendeu';
CREATE INDEX chemo_calls_atendimento_idx ON chemo_calls (tenant_id, appointment_id, created_at);
CREATE INDEX chemo_calls_relato_idx ON chemo_calls (tenant_id, report_id) WHERE report_id IS NOT NULL;

DO $$
DECLARE t text; r text;
BEGIN
  FOREACH t IN ARRAY ARRAY['chemo_calls'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN EXECUTE format('REVOKE ALL ON %I FROM %I', t, r); END IF;
    END LOOP;
  END LOOP;
END $$;
GRANT SELECT, INSERT ON chemo_calls TO ligasystem_app;
