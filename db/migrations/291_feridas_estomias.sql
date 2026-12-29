-- =====================================================================================
-- 291 · Feridas e estomias (ADR-702)
-- wounds: a lesão ou o estoma, do registro ao encerramento.
-- wound_assessments: cada avaliação ou troca de curativo. Não se altera: a errada é anulada com motivo e continua à vista.
-- wound_photos: a foto (até 400 KB), separada para a lista não carregar imagem.
-- =====================================================================================
CREATE TABLE wounds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  code text NOT NULL,
  patient_id uuid NOT NULL,
  category text NOT NULL CHECK (category IN ('ferida','estomia')),
  kind text NOT NULL,
  site text NOT NULL CHECK (length(btrim(site)) BETWEEN 2 AND 120),
  origin text NOT NULL CHECK (origin IN ('hospital','fora')),
  opened_on date NOT NULL,
  change_days smallint NOT NULL CHECK (change_days BETWEEN 1 AND 60),
  notes text CHECK (length(notes) <= 1000),
  safety_event_id uuid,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  closed_on date,
  close_reason text CHECK (close_reason IN ('cicatrizada','revertida','alta','obito','engano','outro')),
  close_note text CHECK (length(close_note) <= 500),
  closed_by text,
  closed_at timestamptz,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code),
  CHECK ((closed_at IS NULL) = (closed_on IS NULL) AND (closed_at IS NULL) = (close_reason IS NULL) AND (closed_at IS NULL) = (closed_by IS NULL)),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  FOREIGN KEY (tenant_id, safety_event_id) REFERENCES safety_events(tenant_id, id)
);
CREATE INDEX wounds_pac_idx ON wounds (tenant_id, patient_id);
CREATE INDEX wounds_abertas_idx ON wounds (tenant_id) WHERE closed_at IS NULL;
CREATE INDEX wounds_evento_idx ON wounds (tenant_id, safety_event_id) WHERE safety_event_id IS NOT NULL;

CREATE TABLE wound_assessments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  wound_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('avaliacao','troca')),
  length_cm numeric(5,1) CHECK (length_cm BETWEEN 0 AND 100),
  width_cm numeric(5,1) CHECK (width_cm BETWEEN 0 AND 100),
  depth_cm numeric(5,1) CHECK (depth_cm BETWEEN 0 AND 50),
  area_cm2 numeric(8,2) GENERATED ALWAYS AS (length_cm * width_cm) STORED,
  push_score smallint CHECK (push_score BETWEEN 0 AND 17),
  data jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(data) = 'object'),
  dressing text NOT NULL CHECK (length(btrim(dressing)) BETWEEN 2 AND 300),
  materials jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(materials) = 'array'),
  next_change_on date NOT NULL,
  notes text CHECK (length(notes) <= 1000),
  professional_id uuid NOT NULL,
  recorded_by text NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  voided_at timestamptz,
  voided_by text,
  void_reason text CHECK (length(btrim(void_reason)) BETWEEN 5 AND 300),
  UNIQUE (tenant_id, id),
  CHECK ((voided_at IS NULL) = (voided_by IS NULL) AND (voided_at IS NULL) = (void_reason IS NULL)),
  FOREIGN KEY (tenant_id, wound_id) REFERENCES wounds(tenant_id, id),
  FOREIGN KEY (tenant_id, professional_id) REFERENCES professionals(tenant_id, id)
);
CREATE INDEX wound_assessments_idx ON wound_assessments (tenant_id, wound_id, recorded_at DESC);
CREATE INDEX wound_assessments_prof_idx ON wound_assessments (tenant_id, professional_id);

CREATE TABLE wound_photos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  assessment_id uuid NOT NULL,
  mime text NOT NULL CHECK (mime IN ('image/jpeg','image/png','image/webp')),
  content bytea NOT NULL CHECK (length(content) BETWEEN 100 AND 409600),
  sha256 text NOT NULL,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, assessment_id),
  FOREIGN KEY (tenant_id, assessment_id) REFERENCES wound_assessments(tenant_id, id)
);

CREATE FUNCTION wounds_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE fim text[] := ARRAY['closed_on','close_reason','close_note','closed_by','closed_at'];
BEGIN
  IF (to_jsonb(NEW) - fim - ARRAY['patient_id','change_days']) IS DISTINCT FROM (to_jsonb(OLD) - fim - ARRAY['patient_id','change_days'])
     OR (OLD.closed_at IS NOT NULL AND (to_jsonb(NEW) - 'patient_id') IS DISTINCT FROM (to_jsonb(OLD) - 'patient_id')) THEN
    RAISE EXCEPTION 'registro da lesão não pode ser alterado' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER wounds_guarda BEFORE UPDATE ON wounds FOR EACH ROW EXECUTE FUNCTION wounds_guarda();

CREATE FUNCTION wound_assessments_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE anula text[] := ARRAY['voided_at','voided_by','void_reason'];
BEGIN
  -- area_cm2 é calculada e ainda não tem valor aqui
  IF OLD.voided_at IS NOT NULL OR NEW.voided_at IS NULL OR (to_jsonb(NEW) - anula - 'area_cm2') IS DISTINCT FROM (to_jsonb(OLD) - anula - 'area_cm2') THEN
    RAISE EXCEPTION 'avaliação registrada só pode ser anulada' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER wound_assessments_guarda BEFORE UPDATE ON wound_assessments FOR EACH ROW EXECUTE FUNCTION wound_assessments_guarda();

DO $$
DECLARE t text; r text;
BEGIN
  FOREACH t IN ARRAY ARRAY['wounds', 'wound_assessments', 'wound_photos'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN EXECUTE format('REVOKE ALL ON %I FROM %I', t, r); END IF;
    END LOOP;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON wounds, wound_assessments TO ligasystem_app;
GRANT SELECT, INSERT ON wound_photos TO ligasystem_app;
