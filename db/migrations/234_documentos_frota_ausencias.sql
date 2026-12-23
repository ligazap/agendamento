-- =====================================================================================
-- 234 · Gestão administrativa: documentos regulatórios, frota e ausências da equipe (ADR-420 a ADR-429)
--  - regulatory_documents / regulatory_renewals: alvará, licença sanitária, AVCB, CNES etc., com validade e renovações.
--  - fleet_vehicles / vehicle_trips / vehicle_fuelings: veículos e ambulâncias, saídas e retornos com km, abastecimentos.
--  - staff_absences / absence_limits: férias, folgas e licenças planejadas, com limite de ausentes por setor.
--  Só ligasystem_app; sem DELETE.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS regulatory_documents (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id),
  kind        text NOT NULL CHECK (kind IN ('alvara_funcionamento','licenca_sanitaria','avcb','cnes','licenca_ambiental','registro_conselho','outro')),
  title       text NOT NULL CHECK (length(title) BETWEEN 3 AND 120),
  number      text CHECK (number IS NULL OR length(number) <= 60),
  issuer      text CHECK (issuer IS NULL OR length(issuer) <= 120),
  expires_on  date NOT NULL,
  owner       text NOT NULL CHECK (length(owner) BETWEEN 3 AND 120),
  alert_days  int NOT NULL DEFAULT 60 CHECK (alert_days BETWEEN 15 AND 180),
  active      boolean NOT NULL DEFAULT true,
  updated_by  text NOT NULL,
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS regulatory_renewals (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES tenants(id),
  document_id     uuid NOT NULL REFERENCES regulatory_documents(id),
  old_expires_on  date NOT NULL,
  new_expires_on  date NOT NULL,
  new_number      text CHECK (new_number IS NULL OR length(new_number) <= 60),
  note            text CHECK (note IS NULL OR length(note) <= 500),
  renewed_by      text NOT NULL,
  renewed_at      timestamptz NOT NULL DEFAULT now(),
  CHECK (new_expires_on > old_expires_on)
);

CREATE TABLE IF NOT EXISTS fleet_vehicles (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id             uuid NOT NULL REFERENCES tenants(id),
  plate                 text NOT NULL CHECK (plate ~ '^[A-Z]{3}[0-9][A-Z0-9][0-9]{2}$'),
  model                 text NOT NULL CHECK (length(model) BETWEEN 2 AND 80),
  kind                  text NOT NULL CHECK (kind IN ('ambulancia_basica','ambulancia_uti','administrativo','outro')),
  odometer              int NOT NULL CHECK (odometer BETWEEN 0 AND 3000000),
  license_expires_on    date NOT NULL,
  insurance_expires_on  date NOT NULL,
  service_every_km      int NOT NULL DEFAULT 10000 CHECK (service_every_km BETWEEN 1000 AND 100000),
  last_service_km       int NOT NULL CHECK (last_service_km BETWEEN 0 AND 3000000),
  active                boolean NOT NULL DEFAULT true,
  updated_by            text NOT NULL,
  updated_at            timestamptz NOT NULL DEFAULT now(),
  CHECK (last_service_km <= odometer),
  UNIQUE (tenant_id, plate)
);

CREATE TABLE IF NOT EXISTS vehicle_trips (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenants(id),
  vehicle_id   uuid NOT NULL REFERENCES fleet_vehicles(id),
  driver       text NOT NULL CHECK (length(driver) BETWEEN 3 AND 120),
  destination  text NOT NULL CHECK (length(destination) BETWEEN 2 AND 160),
  purpose      text NOT NULL CHECK (length(purpose) BETWEEN 3 AND 200),
  start_km     int NOT NULL CHECK (start_km >= 0),
  out_at       timestamptz NOT NULL DEFAULT now(),
  out_reg_by   text NOT NULL,
  end_km       int,
  in_at        timestamptz,
  in_reg_by    text,
  CHECK ((in_at IS NULL) = (end_km IS NULL) AND (in_at IS NULL) = (in_reg_by IS NULL)),
  CHECK (end_km IS NULL OR (end_km >= start_km AND end_km - start_km <= 3000))
);
CREATE UNIQUE INDEX IF NOT EXISTS vehicle_trips_uma_aberta_ux ON vehicle_trips (vehicle_id) WHERE in_at IS NULL;

CREATE TABLE IF NOT EXISTS vehicle_fuelings (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id),
  vehicle_id  uuid NOT NULL REFERENCES fleet_vehicles(id),
  km          int NOT NULL CHECK (km >= 0),
  liters      numeric(6,2) NOT NULL CHECK (liters > 0 AND liters <= 300),
  amount      numeric(10,2) CHECK (amount IS NULL OR amount > 0),
  fueled_at   timestamptz NOT NULL DEFAULT now(),
  reg_by      text NOT NULL
);
CREATE INDEX IF NOT EXISTS vehicle_fuelings_veiculo_ix ON vehicle_fuelings (vehicle_id, km DESC);

CREATE TABLE IF NOT EXISTS staff_absences (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenants(id),
  person       text NOT NULL CHECK (length(person) BETWEEN 3 AND 120),
  sector       text NOT NULL CHECK (length(sector) BETWEEN 2 AND 80),
  kind         text NOT NULL CHECK (kind IN ('ferias','folga','licenca','curso','outro')),
  date_from    date NOT NULL,
  date_to      date NOT NULL,
  note         text CHECK (note IS NULL OR length(note) <= 300),
  over_limit   boolean NOT NULL DEFAULT false,
  created_by_id text NOT NULL,
  created_by   text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  status       text NOT NULL DEFAULT 'ativa' CHECK (status IN ('ativa','cancelada')),
  canceled_by  text,
  canceled_at  timestamptz,
  CHECK (date_to >= date_from AND date_to <= date_from + 60),
  CHECK ((status = 'ativa') = (canceled_at IS NULL) AND (canceled_at IS NULL) = (canceled_by IS NULL))
);
CREATE INDEX IF NOT EXISTS staff_absences_periodo_ix ON staff_absences (tenant_id, date_from, date_to) WHERE status = 'ativa';

CREATE TABLE IF NOT EXISTS absence_limits (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id),
  sector      text NOT NULL CHECK (length(sector) BETWEEN 2 AND 80),
  max_absent  int NOT NULL CHECK (max_absent BETWEEN 1 AND 50),
  updated_by  text NOT NULL,
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS absence_limits_setor_ux ON absence_limits (tenant_id, lower(sector));

DO $$
DECLARE t text; r text;
BEGIN
  FOREACH t IN ARRAY ARRAY['regulatory_documents','regulatory_renewals','fleet_vehicles','vehicle_trips','vehicle_fuelings','staff_absences','absence_limits'] LOOP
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
