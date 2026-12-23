-- =====================================================================================
-- 237 · Facilidades da equipe (ADR-450 a ADR-459)
--  - parking_spots / parking_permits: vagas do estacionamento e autorização de veículo da equipe (placa, vaga fixa
--    opcional, validade); consulta da placa na portaria.
--  - lockers / locker_assignments: armários dos vestiários, um titular por armário e um armário por pessoa; devolução
--    com conferência da chave (sem chave, o armário fica bloqueado até a troca do segredo).
--  - staff_badges: crachá funcional CRA-NNNNNN com validade; perda ou roubo bloqueia e gera 2ª via; devolução.
--  Só ligasystem_app; sem DELETE.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS parking_spots (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id),
  code        text NOT NULL CHECK (code ~ '^[A-Z0-9-]{1,10}$'),
  kind        text NOT NULL CHECK (kind IN ('equipe','pcd','idoso','gestante','ambulancia','carga','diretoria')),
  active      boolean NOT NULL DEFAULT true,
  updated_by  text NOT NULL,
  UNIQUE (tenant_id, code)
);

CREATE TABLE IF NOT EXISTS parking_permits (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenants(id),
  plate        text NOT NULL CHECK (plate ~ '^[A-Z]{3}[0-9][A-Z0-9][0-9]{2}$'),
  person       text NOT NULL CHECK (length(person) BETWEEN 3 AND 120),
  sector       text NOT NULL CHECK (length(sector) BETWEEN 2 AND 80),
  vehicle      text CHECK (vehicle IS NULL OR length(vehicle) <= 80),
  spot_id      uuid REFERENCES parking_spots(id),
  valid_until  date NOT NULL,
  status       text NOT NULL DEFAULT 'ativa' CHECK (status IN ('ativa','revogada')),
  created_by   text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  revoked_by   text,
  revoked_at   timestamptz,
  revoke_reason text,
  CHECK ((status = 'revogada') = (revoked_at IS NOT NULL) AND (revoked_at IS NULL) = (revoke_reason IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS parking_permits_placa_ux ON parking_permits (tenant_id, plate) WHERE status = 'ativa';
CREATE UNIQUE INDEX IF NOT EXISTS parking_permits_vaga_ux ON parking_permits (spot_id) WHERE status = 'ativa' AND spot_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS lockers (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenants(id),
  code          text NOT NULL CHECK (code ~ '^[A-Z0-9-]{1,10}$'),
  location      text NOT NULL CHECK (length(location) BETWEEN 2 AND 80),
  blocked       boolean NOT NULL DEFAULT false,
  block_reason  text,
  updated_by    text NOT NULL,
  CHECK (blocked = (block_reason IS NOT NULL)),
  UNIQUE (tenant_id, code)
);

CREATE TABLE IF NOT EXISTS locker_assignments (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenants(id),
  locker_id     uuid NOT NULL REFERENCES lockers(id),
  person        text NOT NULL CHECK (length(person) BETWEEN 3 AND 120),
  sector        text NOT NULL CHECK (length(sector) BETWEEN 2 AND 80),
  assigned_by   text NOT NULL,
  assigned_at   timestamptz NOT NULL DEFAULT now(),
  returned_at   timestamptz,
  returned_reg_by text,
  key_returned  boolean,
  return_note   text CHECK (return_note IS NULL OR length(return_note) <= 300),
  CHECK ((returned_at IS NULL) = (key_returned IS NULL) AND (returned_at IS NULL) = (returned_reg_by IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS locker_assignments_armario_ux ON locker_assignments (locker_id) WHERE returned_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS locker_assignments_pessoa_ux ON locker_assignments (tenant_id, lower(person)) WHERE returned_at IS NULL;

CREATE TABLE IF NOT EXISTS staff_badges (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenants(id),
  code          text NOT NULL CHECK (code ~ '^CRA-[0-9]{6}$'),
  person        text NOT NULL CHECK (length(person) BETWEEN 3 AND 120),
  sector        text NOT NULL CHECK (length(sector) BETWEEN 2 AND 80),
  job_title     text NOT NULL CHECK (length(job_title) BETWEEN 2 AND 80),
  valid_until   date NOT NULL,
  status        text NOT NULL DEFAULT 'ativo' CHECK (status IN ('ativo','bloqueado','devolvido')),
  status_reason text,
  replaces_id   uuid REFERENCES staff_badges(id),
  issued_by     text NOT NULL,
  issued_at     timestamptz NOT NULL DEFAULT now(),
  changed_by    text,
  changed_at    timestamptz,
  CHECK ((status = 'ativo') = (changed_at IS NULL) AND (status = 'ativo') = (status_reason IS NULL)),
  UNIQUE (tenant_id, code)
);
CREATE UNIQUE INDEX IF NOT EXISTS staff_badges_pessoa_ux ON staff_badges (tenant_id, lower(person)) WHERE status = 'ativo';

DO $$
DECLARE t text; r text;
BEGIN
  FOREACH t IN ARRAY ARRAY['parking_spots','parking_permits','lockers','locker_assignments','staff_badges'] LOOP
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
