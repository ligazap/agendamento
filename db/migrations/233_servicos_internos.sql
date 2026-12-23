-- =====================================================================================
-- 233 · Serviços internos (ADR-410 a ADR-419)
--  - shared_resources / resource_bookings: salas de reunião, auditório e equipamentos de apoio (projetor, notebook)
--    com reserva sem sobreposição (exclusão por intervalo).
--  - internal_requests: chamados entre setores (TI, copa, serviços gerais, transporte de documentos), com prazo
--    por prioridade, atendimento, conclusão e avaliação de quem pediu.
--  - document_dispatches: malote/protocolo de documentos físicos entre setores, com recebimento.
--  Só ligasystem_app; sem DELETE. Texto livre: a tela pede para não colocar dado clínico.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS shared_resources (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id),
  name        text NOT NULL CHECK (length(name) BETWEEN 2 AND 80),
  kind        text NOT NULL CHECK (kind IN ('sala','equipamento')),
  capacity    int CHECK (capacity IS NULL OR capacity BETWEEN 1 AND 1000),
  note        text CHECK (note IS NULL OR length(note) <= 200),
  active      boolean NOT NULL DEFAULT true,
  updated_by  text NOT NULL,
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS resource_bookings (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenants(id),
  resource_id   uuid NOT NULL REFERENCES shared_resources(id),
  title         text NOT NULL CHECK (length(title) BETWEEN 3 AND 120),
  start_at      timestamptz NOT NULL,
  end_at        timestamptz NOT NULL,
  booked_by_id  text NOT NULL,
  booked_by     text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  status        text NOT NULL DEFAULT 'ativa' CHECK (status IN ('ativa','cancelada')),
  canceled_by   text,
  canceled_at   timestamptz,
  CHECK (end_at > start_at AND end_at <= start_at + interval '12 hours'),
  CHECK ((status = 'ativa') = (canceled_at IS NULL) AND (canceled_at IS NULL) = (canceled_by IS NULL)),
  CONSTRAINT resource_bookings_sem_conflito EXCLUDE USING gist
    (tenant_id WITH =, resource_id WITH =, tstzrange(start_at, end_at) WITH &&) WHERE (status = 'ativa')
);

CREATE TABLE IF NOT EXISTS internal_requests (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES tenants(id),
  category       text NOT NULL CHECK (category IN ('ti','copa','servicos_gerais','transporte_documentos','outro')),
  priority       text NOT NULL CHECK (priority IN ('baixa','media','alta')),
  sector         text NOT NULL CHECK (length(sector) BETWEEN 2 AND 80),
  description    text NOT NULL CHECK (length(description) BETWEEN 10 AND 2000),
  requested_by_id text NOT NULL,
  requested_by   text NOT NULL,
  requested_at   timestamptz NOT NULL DEFAULT now(),
  due_at         timestamptz NOT NULL,
  status         text NOT NULL DEFAULT 'aberto' CHECK (status IN ('aberto','em_atendimento','concluido','cancelado')),
  assigned_to_id text,
  assigned_to    text,
  assigned_at    timestamptz,
  closed_by      text,
  closed_at      timestamptz,
  closing_note   text CHECK (closing_note IS NULL OR length(closing_note) <= 1000),
  rating         int CHECK (rating IS NULL OR rating BETWEEN 1 AND 5),
  rating_note    text CHECK (rating_note IS NULL OR length(rating_note) <= 500),
  CHECK (due_at > requested_at),
  CHECK ((status = 'aberto' AND assigned_at IS NULL AND closed_at IS NULL) OR
         (status = 'em_atendimento' AND assigned_to_id IS NOT NULL AND assigned_to IS NOT NULL AND assigned_at IS NOT NULL AND closed_at IS NULL) OR
         (status IN ('concluido','cancelado') AND closed_by IS NOT NULL AND closed_at IS NOT NULL AND length(closing_note) >= 3)),
  CHECK (rating IS NULL OR status = 'concluido')
);
CREATE INDEX IF NOT EXISTS internal_requests_abertos_ix ON internal_requests (tenant_id, due_at) WHERE status IN ('aberto','em_atendimento');

CREATE TABLE IF NOT EXISTS document_dispatches (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenants(id),
  code          text NOT NULL CHECK (code ~ '^MAL-[0-9]{8}-[0-9A-F]{4}$'),
  origin        text NOT NULL CHECK (length(origin) BETWEEN 2 AND 80),
  destination   text NOT NULL CHECK (length(destination) BETWEEN 2 AND 80),
  description   text NOT NULL CHECK (length(description) BETWEEN 3 AND 300),
  quantity      int NOT NULL DEFAULT 1 CHECK (quantity BETWEEN 1 AND 999),
  sent_by       text NOT NULL,
  sent_at       timestamptz NOT NULL DEFAULT now(),
  received_by   text,
  received_reg_by text,
  received_at   timestamptz,
  CHECK (origin <> destination),
  CHECK ((received_at IS NULL) = (received_by IS NULL) AND (received_at IS NULL) = (received_reg_by IS NULL)),
  UNIQUE (tenant_id, code)
);
CREATE INDEX IF NOT EXISTS document_dispatches_pendentes_ix ON document_dispatches (tenant_id, sent_at) WHERE received_at IS NULL;

DO $$
DECLARE t text; r text;
BEGIN
  FOREACH t IN ARRAY ARRAY['shared_resources','resource_bookings','internal_requests','document_dispatches'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON %I TO ligasystem_app', t);
    FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('REVOKE ALL ON %I FROM %I', t, r);
      END IF;
    END LOOP;
  END LOOP;
END $$;
