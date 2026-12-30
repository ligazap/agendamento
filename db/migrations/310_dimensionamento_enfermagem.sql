-- Dimensionamento da enfermagem (ADR-726): classificação diária dos internados (escala de Fugulin) e a equipe que ela pede.
CREATE TABLE nursing_classifications (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES tenants(id),
  patient_id     uuid NOT NULL,
  appointment_id uuid NOT NULL,
  unit           text NOT NULL,
  bed            text NOT NULL,
  classified_on  date NOT NULL,
  -- mental, oxigenação, sinais, motilidade, deambulação, alimentação, corpo, eliminação, terapêutica
  scores         smallint[] NOT NULL CHECK (cardinality(scores) = 9 AND 1 <= ALL (scores) AND 4 >= ALL (scores) AND array_position(scores, NULL) IS NULL),
  total          smallint NOT NULL CHECK (total BETWEEN 9 AND 36),
  category       text NOT NULL CHECK (category IN ('minimo', 'intermediario', 'alta_dependencia', 'semi_intensivo', 'intensivo')),
  nurse          text NOT NULL CHECK (length(btrim(nurse)) BETWEEN 3 AND 160),
  created_by     text NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointments(tenant_id, id)
);
CREATE INDEX nursing_classifications_atual_idx ON nursing_classifications (tenant_id, appointment_id, classified_on DESC, created_at DESC);
CREATE INDEX nursing_classifications_dia_idx ON nursing_classifications (tenant_id, classified_on, unit);

CREATE TABLE nursing_staffing_settings (
  tenant_id    uuid PRIMARY KEY REFERENCES tenants(id),
  -- na ordem das cinco categorias
  hours        numeric(4,1)[] NOT NULL CHECK (cardinality(hours) = 5 AND 0.5 <= ALL (hours) AND 24 >= ALL (hours) AND array_position(hours, NULL) IS NULL),
  nurse_pct    smallint[] NOT NULL CHECK (cardinality(nurse_pct) = 5 AND 1 <= ALL (nurse_pct) AND 100 >= ALL (nurse_pct) AND array_position(nurse_pct, NULL) IS NULL),
  week_hours   smallint NOT NULL CHECK (week_hours BETWEEN 12 AND 44),
  safety_pct   smallint NOT NULL CHECK (safety_pct BETWEEN 0 AND 50),
  updated_by   text NOT NULL,
  updated_at   timestamptz NOT NULL DEFAULT now()
);

-- qual setor da escala de plantão cuida de cada unidade de internação
CREATE TABLE nursing_unit_sectors (
  tenant_id  uuid NOT NULL REFERENCES tenants(id),
  unit       text NOT NULL CHECK (length(btrim(unit)) BETWEEN 1 AND 120),
  sector_id  uuid,
  updated_by text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, unit),
  FOREIGN KEY (tenant_id, sector_id) REFERENCES duty_sectors(tenant_id, id)
);

DO $$
DECLARE t text; r text;
BEGIN
  FOREACH t IN ARRAY ARRAY['nursing_classifications', 'nursing_staffing_settings', 'nursing_unit_sectors'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN EXECUTE format('REVOKE ALL ON %I FROM %I', t, r); END IF;
    END LOOP;
  END LOOP;
END $$;
GRANT SELECT, INSERT ON nursing_classifications TO ligasystem_app;
GRANT SELECT, INSERT, UPDATE ON nursing_staffing_settings, nursing_unit_sectors TO ligasystem_app;
