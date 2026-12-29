-- Dose planejada e dose realizada (ADR-717): a conta sai das prescrições, das administrações e da agenda. Aqui fica só o motivo
-- do atraso, da redução ou da aplicação não feita. Só acrescenta: vale o último motivo de cada tipo.
CREATE TABLE chemo_dose_reasons (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES tenants(id),
  appointment_id  uuid NOT NULL,
  kind            text NOT NULL CHECK (kind IN ('atraso', 'reducao', 'omissao')),
  reason          text NOT NULL CHECK (reason IN ('toxicidade', 'exames', 'infeccao', 'estado_geral', 'paciente', 'falta_remedio', 'autorizacao', 'agenda', 'outro')),
  note            text CHECK (length(btrim(note)) BETWEEN 2 AND 500),
  created_by      text NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointments(tenant_id, id),
  CHECK (reason <> 'outro' OR note IS NOT NULL)
);
CREATE INDEX chemo_dose_reasons_atendimento_idx ON chemo_dose_reasons (tenant_id, appointment_id, kind, created_at DESC);

DO $$
DECLARE t text; r text;
BEGIN
  FOREACH t IN ARRAY ARRAY['chemo_dose_reasons'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN EXECUTE format('REVOKE ALL ON %I FROM %I', t, r); END IF;
    END LOOP;
  END LOOP;
END $$;
GRANT SELECT, INSERT ON chemo_dose_reasons TO ligasystem_app;
