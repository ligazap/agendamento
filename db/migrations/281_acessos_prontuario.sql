-- =====================================================================================
-- 281 · Quem acessou o prontuário (ADR-692)
-- record_accesses: cada abertura (leitura) do prontuário, da ficha, de um documento ou de um módulo clínico do paciente.
--   Só inserção; a unificação de cadastros (patient_merge) pode mudar apenas o paciente.
-- record_access_settings: justificativa, janela do vínculo e limites dos avisos. Sem linha, valem os padrões.
-- record_access_reviews: o que o administrador concluiu sobre um aviso.
-- users.professional_id: liga o login ao profissional da agenda (o vínculo passa a ser com os pacientes dele).
-- =====================================================================================
ALTER TABLE users ADD COLUMN professional_id uuid;
ALTER TABLE users ADD CONSTRAINT users_professional_fk FOREIGN KEY (tenant_id, professional_id) REFERENCES professionals(tenant_id, id);
CREATE INDEX users_professional_idx ON users (tenant_id, professional_id) WHERE professional_id IS NOT NULL;

CREATE TABLE record_accesses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  patient_id uuid NOT NULL,
  actor_type text NOT NULL CHECK (actor_type IN ('user','api_key')),
  actor_id text NOT NULL,
  actor_name text NOT NULL,
  role text NOT NULL,
  screen text NOT NULL CHECK (screen IN ('prontuario','ficha','linha_do_tempo','documento','modulo')),
  detail text CHECK (detail IS NULL OR length(detail) <= 80),
  bond text NOT NULL CHECK (bond IN ('profissional','agenda','pronto_atendimento','justificado','sem_vinculo')),
  reason_kind text CHECK (reason_kind IN ('atendimento','administrativo','faturamento','auditoria','pedido_paciente','outro')),
  reason text CHECK (reason IS NULL OR length(btrim(reason)) BETWEEN 5 AND 300),
  ip text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CHECK ((bond = 'justificado') = (reason_kind IS NOT NULL) AND (reason_kind IS NULL) = (reason IS NULL)),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id)
);
CREATE INDEX record_accesses_data_idx ON record_accesses (tenant_id, created_at DESC);
CREATE INDEX record_accesses_pac_idx ON record_accesses (tenant_id, patient_id, created_at DESC);
CREATE INDEX record_accesses_ator_idx ON record_accesses (tenant_id, actor_id, created_at DESC);

CREATE FUNCTION record_accesses_imutavel() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF (to_jsonb(NEW) - 'patient_id') IS DISTINCT FROM (to_jsonb(OLD) - 'patient_id') THEN
    RAISE EXCEPTION 'registro de acesso não pode ser alterado' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER record_accesses_imutavel BEFORE UPDATE ON record_accesses FOR EACH ROW EXECUTE FUNCTION record_accesses_imutavel();

CREATE TABLE record_access_settings (
  tenant_id uuid PRIMARY KEY REFERENCES tenants(id),
  require_reason boolean NOT NULL DEFAULT true,
  bond_days int NOT NULL DEFAULT 90 CHECK (bond_days BETWEEN 1 AND 730),
  daily_limit int NOT NULL DEFAULT 50 CHECK (daily_limit BETWEEN 5 AND 1000),
  reason_limit int NOT NULL DEFAULT 5 CHECK (reason_limit BETWEEN 1 AND 200),
  updated_by text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE record_access_reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  alert_key text NOT NULL CHECK (length(alert_key) BETWEEN 10 AND 200),
  outcome text NOT NULL CHECK (outcome IN ('esperado','apurar')),
  note text NOT NULL CHECK (length(btrim(note)) BETWEEN 5 AND 500),
  reviewed_by text NOT NULL,
  reviewed_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, alert_key)
);

ALTER TABLE record_accesses ENABLE ROW LEVEL SECURITY;
ALTER TABLE record_access_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE record_access_reviews ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON record_accesses USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant());
CREATE POLICY tenant_isolation ON record_access_settings USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant());
CREATE POLICY tenant_isolation ON record_access_reviews USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant());
GRANT SELECT, INSERT, UPDATE ON record_accesses, record_access_settings, record_access_reviews TO ligasystem_app;

DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON record_accesses, record_access_settings, record_access_reviews FROM %I', r);
    END IF;
  END LOOP;
END $$;
