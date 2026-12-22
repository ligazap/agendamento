-- =====================================================================================
-- 218 · Desinfecção do transdutor (ADR-292), hélio da ressonância (ADR-293), aventais de chumbo
-- (ADR-294) e rejeito radioativo (ADR-295)
--  - ultrasound_probes, endocavitary_procedures, probe_disinfections e exam_probe_uses.
--  - mri_helium_limits e mri_helium_readings: limites por magneto e as leituras.
--  - radiation_ppe e radiation_ppe_inspections: EPIs de proteção radiológica e a inspeção.
--  - radioactive_waste e radioactive_waste_releases: rejeito em decaimento e a liberação.
--  Só ligasystem_app; sem DELETE.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS ultrasound_probes (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  name               text NOT NULL CHECK (length(btrim(name)) BETWEEN 3 AND 80),
  serial             text NOT NULL CHECK (length(btrim(serial)) BETWEEN 2 AND 40),
  kind               text NOT NULL CHECK (kind IN ('endocavitario','superficie')),
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  deactivated_by     text,
  deactivated_at     timestamptz,
  UNIQUE (tenant_id, id),
  CHECK (active = (deactivated_at IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS ultrasound_probes_serie_ux ON ultrasound_probes (tenant_id, upper(btrim(serial))) WHERE active;

CREATE TABLE IF NOT EXISTS endocavitary_procedures (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  procedure_id       uuid NOT NULL,
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  deactivated_by     text,
  deactivated_at     timestamptz,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, procedure_id) REFERENCES procedures(tenant_id, id),
  CHECK (active = (deactivated_at IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS endocavitary_procedures_ux ON endocavitary_procedures (tenant_id, procedure_id) WHERE active;

CREATE TABLE IF NOT EXISTS probe_disinfections (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  probe_id           uuid NOT NULL,
  method             text NOT NULL CHECK (method IN ('peroxido_hidrogenio','ortoftalaldeido','ultravioleta','acido_peracetico')),
  solution_lot       text CHECK (solution_lot IS NULL OR length(btrim(solution_lot)) BETWEEN 2 AND 40),
  recorded_by        text NOT NULL,
  recorded_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, probe_id) REFERENCES ultrasound_probes(tenant_id, id)
);
CREATE INDEX IF NOT EXISTS probe_disinfections_ix ON probe_disinfections (tenant_id, probe_id, recorded_at DESC);

CREATE TABLE IF NOT EXISTS exam_probe_uses (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  appointment_id     uuid NOT NULL,
  probe_id           uuid NOT NULL,
  disinfection_id    uuid NOT NULL,
  recorded_by        text NOT NULL,
  recorded_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, appointment_id),
  UNIQUE (tenant_id, disinfection_id),
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointments(tenant_id, id),
  FOREIGN KEY (tenant_id, probe_id) REFERENCES ultrasound_probes(tenant_id, id),
  FOREIGN KEY (tenant_id, disinfection_id) REFERENCES probe_disinfections(tenant_id, id)
);
CREATE INDEX IF NOT EXISTS exam_probe_uses_ix ON exam_probe_uses (tenant_id, probe_id, recorded_at DESC);

CREATE TABLE IF NOT EXISTS mri_helium_limits (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  equipment_id       uuid NOT NULL,
  min_level_pct      numeric(5,2) NOT NULL CHECK (min_level_pct > 0 AND min_level_pct < 100),
  max_pressure_psi   numeric(5,2) CHECK (max_pressure_psi IS NULL OR max_pressure_psi > 0),
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  deactivated_by     text,
  deactivated_at     timestamptz,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, equipment_id) REFERENCES equipments(tenant_id, id),
  CHECK (active = (deactivated_at IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS mri_helium_limits_ux ON mri_helium_limits (tenant_id, equipment_id) WHERE active;

CREATE TABLE IF NOT EXISTS mri_helium_readings (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  equipment_id       uuid NOT NULL,
  level_pct          numeric(5,2) NOT NULL CHECK (level_pct >= 0 AND level_pct <= 100),
  pressure_psi       numeric(5,2) CHECK (pressure_psi IS NULL OR pressure_psi >= 0),
  compressor_ok      boolean NOT NULL,
  notes              text CHECK (notes IS NULL OR length(btrim(notes)) BETWEEN 3 AND 300),
  recorded_by        text NOT NULL,
  recorded_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CHECK (compressor_ok OR notes IS NOT NULL),
  FOREIGN KEY (tenant_id, equipment_id) REFERENCES equipments(tenant_id, id)
);
CREATE INDEX IF NOT EXISTS mri_helium_readings_ix ON mri_helium_readings (tenant_id, equipment_id, recorded_at DESC);

CREATE TABLE IF NOT EXISTS radiation_ppe (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  code               text NOT NULL CHECK (length(btrim(code)) BETWEEN 2 AND 30),
  kind               text NOT NULL CHECK (kind IN ('avental','saiote','protetor_tireoide','oculos','luva','protetor_gonadas')),
  lead_equiv_mm      numeric(4,2) NOT NULL CHECK (lead_equiv_mm > 0 AND lead_equiv_mm <= 2),
  location           text CHECK (location IS NULL OR length(btrim(location)) BETWEEN 2 AND 80),
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  deactivated_by     text,
  deactivated_at     timestamptz,
  UNIQUE (tenant_id, id),
  CHECK (active = (deactivated_at IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS radiation_ppe_codigo_ux ON radiation_ppe (tenant_id, upper(btrim(code))) WHERE active;

CREATE TABLE IF NOT EXISTS radiation_ppe_inspections (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  ppe_id             uuid NOT NULL,
  method             text NOT NULL CHECK (method IN ('visual_tatil','fluoroscopia','radiografia')),
  result             text NOT NULL CHECK (result IN ('aprovado','reprovado')),
  notes              text CHECK (notes IS NULL OR length(btrim(notes)) BETWEEN 3 AND 300),
  inspected_on       date NOT NULL,
  recorded_by        text NOT NULL,
  recorded_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CHECK (result = 'aprovado' OR notes IS NOT NULL),
  FOREIGN KEY (tenant_id, ppe_id) REFERENCES radiation_ppe(tenant_id, id)
);
CREATE INDEX IF NOT EXISTS radiation_ppe_inspections_ix ON radiation_ppe_inspections (tenant_id, ppe_id, inspected_on DESC, recorded_at DESC);

CREATE TABLE IF NOT EXISTS radioactive_waste (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  radionuclide       text NOT NULL CHECK (radionuclide IN ('f18','tc99m','ga68','i131','lu177')),
  kind               text NOT NULL CHECK (kind IN ('seringa','frasco','perfurocortante','organico','outro')),
  container          text NOT NULL CHECK (length(btrim(container)) BETWEEN 2 AND 40),
  initial_rate_usvh  numeric(10,3) NOT NULL CHECK (initial_rate_usvh > 0),
  stored_at          timestamptz NOT NULL,
  release_after      timestamptz NOT NULL,
  recorded_by        text NOT NULL,
  recorded_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CHECK (release_after > stored_at)
);
CREATE INDEX IF NOT EXISTS radioactive_waste_ix ON radioactive_waste (tenant_id, release_after);

CREATE TABLE IF NOT EXISTS radioactive_waste_releases (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  waste_id           uuid NOT NULL,
  measured_usvh      numeric(10,3) NOT NULL CHECK (measured_usvh >= 0),
  background_usvh    numeric(10,3) NOT NULL CHECK (background_usvh > 0),
  destination        text NOT NULL CHECK (destination IN ('comum','infectante','perfurocortante','quimico')),
  recorded_by        text NOT NULL,
  recorded_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, waste_id),
  CHECK (measured_usvh <= background_usvh),
  FOREIGN KEY (tenant_id, waste_id) REFERENCES radioactive_waste(tenant_id, id)
);

DROP TRIGGER IF EXISTS ultrasound_probes_guarda ON ultrasound_probes;
CREATE TRIGGER ultrasound_probes_guarda BEFORE UPDATE ON ultrasound_probes FOR EACH ROW EXECUTE FUNCTION regra_so_desativa();
DROP TRIGGER IF EXISTS endocavitary_procedures_guarda ON endocavitary_procedures;
CREATE TRIGGER endocavitary_procedures_guarda BEFORE UPDATE ON endocavitary_procedures FOR EACH ROW EXECUTE FUNCTION regra_so_desativa();
DROP TRIGGER IF EXISTS probe_disinfections_guarda ON probe_disinfections;
CREATE TRIGGER probe_disinfections_guarda BEFORE UPDATE ON probe_disinfections FOR EACH ROW EXECUTE FUNCTION so_insercao();
DROP TRIGGER IF EXISTS exam_probe_uses_guarda ON exam_probe_uses;
CREATE TRIGGER exam_probe_uses_guarda BEFORE UPDATE ON exam_probe_uses FOR EACH ROW EXECUTE FUNCTION so_insercao();
DROP TRIGGER IF EXISTS mri_helium_limits_guarda ON mri_helium_limits;
CREATE TRIGGER mri_helium_limits_guarda BEFORE UPDATE ON mri_helium_limits FOR EACH ROW EXECUTE FUNCTION regra_so_desativa();
DROP TRIGGER IF EXISTS mri_helium_readings_guarda ON mri_helium_readings;
CREATE TRIGGER mri_helium_readings_guarda BEFORE UPDATE ON mri_helium_readings FOR EACH ROW EXECUTE FUNCTION so_insercao();
DROP TRIGGER IF EXISTS radiation_ppe_guarda ON radiation_ppe;
CREATE TRIGGER radiation_ppe_guarda BEFORE UPDATE ON radiation_ppe FOR EACH ROW EXECUTE FUNCTION regra_so_desativa();
DROP TRIGGER IF EXISTS radiation_ppe_inspections_guarda ON radiation_ppe_inspections;
CREATE TRIGGER radiation_ppe_inspections_guarda BEFORE UPDATE ON radiation_ppe_inspections FOR EACH ROW EXECUTE FUNCTION so_insercao();
DROP TRIGGER IF EXISTS radioactive_waste_guarda ON radioactive_waste;
CREATE TRIGGER radioactive_waste_guarda BEFORE UPDATE ON radioactive_waste FOR EACH ROW EXECUTE FUNCTION so_insercao();
DROP TRIGGER IF EXISTS radioactive_waste_releases_guarda ON radioactive_waste_releases;
CREATE TRIGGER radioactive_waste_releases_guarda BEFORE UPDATE ON radioactive_waste_releases FOR EACH ROW EXECUTE FUNCTION so_insercao();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['ultrasound_probes', 'endocavitary_procedures', 'probe_disinfections', 'exam_probe_uses', 'mri_helium_limits', 'mri_helium_readings', 'radiation_ppe', 'radiation_ppe_inspections', 'radioactive_waste', 'radioactive_waste_releases'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON %I TO ligasystem_app', t);
  END LOOP;
END $$;
DO $$
DECLARE r text; t text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      FOREACH t IN ARRAY ARRAY['ultrasound_probes', 'endocavitary_procedures', 'probe_disinfections', 'exam_probe_uses', 'mri_helium_limits', 'mri_helium_readings', 'radiation_ppe', 'radiation_ppe_inspections', 'radioactive_waste', 'radioactive_waste_releases'] LOOP
        EXECUTE format('REVOKE ALL ON %I FROM %I', t, r);
      END LOOP;
    END IF;
  END LOOP;
END $$;
