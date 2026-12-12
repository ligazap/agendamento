-- =====================================================================================
-- 101 · Cateter venoso de longa permanência: port-a-cath, PICC e cateter tunelizado (ADR-113)
-- Implante, uso, manutenção (flush e curativo), complicações e retirada. O intervalo de manutenção vem do tipo
-- (port-a-cath 28 dias sem uso; PICC e tunelizado 7 dias). O registro de uso, manutenção ou complicação não muda.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS vascular_devices (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL REFERENCES tenants(id),
  code             text NOT NULL,
  patient_id       uuid NOT NULL,
  kind             text NOT NULL CHECK (kind IN ('port_a_cath','picc','tunelizado')),
  site             text NOT NULL CHECK (length(site) BETWEEN 3 AND 80),
  lumens           smallint NOT NULL DEFAULT 1 CHECK (lumens BETWEEN 1 AND 3),
  implanted_on     date NOT NULL,
  implanted_by     text NOT NULL CHECK (length(implanted_by) BETWEEN 3 AND 120),
  brand            text CHECK (brand IS NULL OR length(brand) BETWEEN 2 AND 80),
  lot              text CHECK (lot IS NULL OR length(lot) BETWEEN 1 AND 40),
  tip_confirmed    boolean NOT NULL DEFAULT false,
  interval_days    smallint NOT NULL CHECK (interval_days BETWEEN 3 AND 90),
  notes            text CHECK (notes IS NULL OR length(notes) BETWEEN 3 AND 1000),
  status           text NOT NULL DEFAULT 'ativo' CHECK (status IN ('ativo','retirado')),
  removed_on       date,
  removal_reason   text CHECK (removal_reason IN ('fim_tratamento','infeccao','obstrucao','trombose','deslocamento','extravasamento','obito','outro')),
  removal_note     text CHECK (removal_note IS NULL OR length(removal_note) BETWEEN 3 AND 500),
  created_by       text NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  removed_by       text,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  CHECK ((status = 'retirado') = (removed_on IS NOT NULL AND removal_reason IS NOT NULL)),
  CHECK (removed_on IS NULL OR removed_on >= implanted_on)
);
CREATE INDEX IF NOT EXISTS vascular_devices_paciente_idx ON vascular_devices (tenant_id, patient_id);
CREATE UNIQUE INDEX IF NOT EXISTS vascular_devices_port_ativo_uq ON vascular_devices (tenant_id, patient_id) WHERE status = 'ativo' AND kind = 'port_a_cath';

CREATE TABLE IF NOT EXISTS vascular_device_events (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES tenants(id),
  device_id       uuid NOT NULL,
  kind            text NOT NULL CHECK (kind IN ('uso','manutencao','curativo','complicacao')),
  occurred_at     timestamptz NOT NULL DEFAULT now(),
  professional_id uuid NOT NULL,
  reflux          boolean,
  flush           text CHECK (flush IN ('salina','heparina')),
  needle          text CHECK (needle IS NULL OR length(needle) BETWEEN 2 AND 40),
  complication    text CHECK (complication IN ('obstrucao_parcial','obstrucao_total','infeccao_local','infeccao_corrente','trombose','deslocamento','extravasamento','dor_local')),
  conduct         text CHECK (conduct IS NULL OR length(conduct) BETWEEN 3 AND 500),
  notes           text CHECK (notes IS NULL OR length(notes) BETWEEN 3 AND 1000),
  recorded_by     text NOT NULL,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, device_id) REFERENCES vascular_devices(tenant_id, id),
  FOREIGN KEY (tenant_id, professional_id) REFERENCES professionals(tenant_id, id),
  CHECK ((kind = 'complicacao') = (complication IS NOT NULL)),
  CHECK (kind <> 'complicacao' OR conduct IS NOT NULL),
  CHECK (kind NOT IN ('uso','manutencao') OR (reflux IS NOT NULL AND flush IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS vascular_device_events_dev_idx ON vascular_device_events (tenant_id, device_id, occurred_at DESC);

-- retirado não muda; o implante só muda até a retirada (dados do cadastro)
CREATE OR REPLACE FUNCTION vascular_devices_retirado() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF OLD.status = 'retirado' THEN
    RAISE EXCEPTION 'cateter retirado não pode ser alterado' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.patient_id IS DISTINCT FROM OLD.patient_id OR NEW.code IS DISTINCT FROM OLD.code OR NEW.kind IS DISTINCT FROM OLD.kind THEN
    RAISE EXCEPTION 'o cateter não muda de paciente nem de tipo' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS vascular_devices_retirado ON vascular_devices;
CREATE TRIGGER vascular_devices_retirado BEFORE UPDATE ON vascular_devices FOR EACH ROW EXECUTE FUNCTION vascular_devices_retirado();

-- registro só entra com o cateter ativo e não muda
CREATE OR REPLACE FUNCTION vascular_device_events_imutavel() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'registro do cateter não pode ser alterado' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM vascular_devices d WHERE d.id = NEW.device_id AND d.status = 'ativo') THEN
    RAISE EXCEPTION 'cateter retirado' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS vascular_device_events_imutavel ON vascular_device_events;
CREATE TRIGGER vascular_device_events_imutavel BEFORE INSERT OR UPDATE ON vascular_device_events FOR EACH ROW EXECUTE FUNCTION vascular_device_events_imutavel();

ALTER TABLE vascular_devices ENABLE ROW LEVEL SECURITY;
ALTER TABLE vascular_device_events ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
  CREATE POLICY tenant_isolation ON vascular_devices USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant());
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  CREATE POLICY tenant_isolation ON vascular_device_events USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant());
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
GRANT SELECT, INSERT, UPDATE ON vascular_devices TO ligasystem_app;
GRANT SELECT, INSERT ON vascular_device_events TO ligasystem_app;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON vascular_devices, vascular_device_events FROM %I', r);
    END IF;
  END LOOP;
END $$;
