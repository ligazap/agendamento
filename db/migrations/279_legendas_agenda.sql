-- =====================================================================================
-- 279 · Legendas da agenda (ADR-683)
-- appointment_labels: legendas do hospital (nome e cor de uma paleta fechada), criadas pelo admin; só são desativadas.
-- appointment_label_marks: a legenda posta num agendamento; uma ativa por agendamento, a troca encerra a anterior (fica o histórico).
-- =====================================================================================
CREATE TABLE appointment_labels (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  name text NOT NULL CHECK (length(name) BETWEEN 2 AND 30),
  color text NOT NULL CHECK (color IN ('azul','verde','amarelo','laranja','vermelho','roxo','rosa','ciano','cinza')),
  active boolean NOT NULL DEFAULT true,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);
CREATE UNIQUE INDEX appointment_labels_name_uq ON appointment_labels (tenant_id, lower(name)) WHERE active;

CREATE TABLE appointment_label_marks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  appointment_id uuid NOT NULL,
  label_id uuid NOT NULL,
  set_by text NOT NULL,
  set_at timestamptz NOT NULL DEFAULT now(),
  removed_by text,
  removed_at timestamptz,
  UNIQUE (tenant_id, id),
  CHECK ((removed_at IS NULL) = (removed_by IS NULL)),
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointments(tenant_id, id),
  FOREIGN KEY (tenant_id, label_id) REFERENCES appointment_labels(tenant_id, id)
);
CREATE UNIQUE INDEX appointment_label_marks_ativa_uq ON appointment_label_marks (appointment_id) WHERE removed_at IS NULL;
CREATE INDEX appointment_label_marks_label_idx ON appointment_label_marks (tenant_id, label_id);

DO $$
DECLARE t text; r text;
BEGIN
  FOREACH t IN ARRAY ARRAY['appointment_labels', 'appointment_label_marks'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON %I TO ligasystem_app', t);
    FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN EXECUTE format('REVOKE ALL ON %I FROM %I', t, r); END IF;
    END LOOP;
  END LOOP;
END $$;
