-- =====================================================================================
-- 231 · Mural da equipe, passagem de plantão e ramais internos (ADR-390 a ADR-394)
--  - staff_announcements / staff_announcement_reads: comunicados internos com prioridade, público e ciência.
--  - shift_handoffs: passagem de plantão da recepção, farmácia e faturamento, com pendências e ciência de quem assume.
--  - phone_directory: ramais por setor. Só ligasystem_app; sem DELETE (desativa-se).
-- =====================================================================================
CREATE TABLE IF NOT EXISTS staff_announcements (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES tenants(id),
  title           text NOT NULL CHECK (length(title) BETWEEN 3 AND 120),
  body            text NOT NULL CHECK (length(body) BETWEEN 3 AND 4000),
  priority        text NOT NULL DEFAULT 'info' CHECK (priority IN ('info','importante','urgente')),
  roles           text[] NOT NULL DEFAULT '{}' CHECK (roles <@ ARRAY['recepcao','farmacia','faturamento','admin']::text[]),
  starts_at       timestamptz NOT NULL DEFAULT now(),
  ends_at         timestamptz NOT NULL,
  created_by      text NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  active          boolean NOT NULL DEFAULT true,
  deactivated_by  text,
  deactivated_at  timestamptz,
  CHECK (ends_at > starts_at AND ends_at <= starts_at + interval '90 days'),
  CHECK (active = (deactivated_at IS NULL) AND (deactivated_at IS NULL) = (deactivated_by IS NULL))
);
CREATE INDEX IF NOT EXISTS staff_announcements_vigentes_ix ON staff_announcements (tenant_id, ends_at) WHERE active;

CREATE TABLE IF NOT EXISTS staff_announcement_reads (
  tenant_id        uuid NOT NULL REFERENCES tenants(id),
  announcement_id  uuid NOT NULL REFERENCES staff_announcements(id),
  reader_id        text NOT NULL CHECK (reader_id ~ '^(user|api_key):'),
  reader_name      text NOT NULL,
  reader_role      text NOT NULL,
  read_at          timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (announcement_id, reader_id)
);

CREATE TABLE IF NOT EXISTS shift_handoffs (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenants(id),
  sector        text NOT NULL CHECK (sector IN ('recepcao','farmacia','faturamento')),
  shift         text NOT NULL CHECK (shift IN ('manha','tarde','noite')),
  summary       text NOT NULL CHECK (length(summary) BETWEEN 10 AND 4000),
  pending       jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(pending) = 'array' AND jsonb_array_length(pending) <= 20),
  created_by_id text NOT NULL,
  created_by    text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  ack_by_id     text,
  ack_by        text,
  ack_at        timestamptz,
  ack_note      text CHECK (ack_note IS NULL OR length(ack_note) <= 1000),
  CHECK ((ack_by IS NULL) = (ack_at IS NULL) AND (ack_by IS NULL) = (ack_by_id IS NULL) AND (ack_by_id IS NULL OR ack_by_id <> created_by_id))
);
CREATE INDEX IF NOT EXISTS shift_handoffs_setor_ix ON shift_handoffs (tenant_id, sector, created_at DESC);

CREATE TABLE IF NOT EXISTS phone_directory (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id),
  sector      text NOT NULL CHECK (length(sector) BETWEEN 2 AND 80),
  name        text NOT NULL CHECK (length(name) BETWEEN 2 AND 120),
  extension   text NOT NULL CHECK (extension ~ '^[0-9#*+ ()-]{2,20}$'),
  note        text CHECK (note IS NULL OR length(note) <= 200),
  active      boolean NOT NULL DEFAULT true,
  updated_by  text NOT NULL,
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS phone_directory_setor_ix ON phone_directory (tenant_id, sector) WHERE active;

DO $$
DECLARE t text; r text;
BEGIN
  FOREACH t IN ARRAY ARRAY['staff_announcements','staff_announcement_reads','shift_handoffs','phone_directory'] LOOP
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
