-- =====================================================================================
-- 124 · Agente de proteção óssea: ácido zoledrônico, pamidronato e denosumabe (ADR-136)
-- Curso por paciente com a indicação e o intervalo. Antes da 1ª dose: avaliação odontológica (ou a dispensa, com
-- motivo), pela osteonecrose de mandíbula. Cada dose registra o cálcio corrigido, a creatinina e o clearance, a dose
-- aplicada (o ácido zoledrônico é ajustado pelo clearance; abaixo de 30 mL/min não se aplica), o cálcio e a vitamina D
-- em uso e a pergunta sobre sintomas na mandíbula. Hipocalcemia (< 8,5) bloqueia a dose. Suspeita de osteonecrose
-- suspende o curso. A dose não muda (a errada é invalidada); o curso só muda a suspensão e o encerramento.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS bone_agent_courses (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  code               text NOT NULL CHECK (code ~ '^OSS-\d{4}-\d{6}$'),
  patient_id         uuid NOT NULL,
  agent              text NOT NULL CHECK (agent IN ('acido_zoledronico','pamidronato','denosumabe')),
  indication         text NOT NULL CHECK (indication IN ('metastase_ossea','mieloma','hipercalcemia','perda_ossea_tratamento')),
  interval_weeks     integer NOT NULL CHECK (interval_weeks BETWEEN 3 AND 52),
  dental_eval_on     date,
  dental_waiver      text CHECK (dental_waiver IS NULL OR length(dental_waiver) BETWEEN 5 AND 300),
  notes              text CHECK (notes IS NULL OR length(notes) <= 1000),
  status             text NOT NULL DEFAULT 'ativo' CHECK (status IN ('ativo','suspenso','encerrado')),
  opened_by          text NOT NULL,
  opened_at          timestamptz NOT NULL DEFAULT now(),
  suspended_at       timestamptz,
  suspended_by       text,
  suspend_reason     text CHECK (suspend_reason IS NULL OR length(suspend_reason) BETWEEN 5 AND 300),
  onj_suspected      boolean NOT NULL DEFAULT false,
  closed_at          timestamptz,
  closed_by          text,
  close_reason       text CHECK (close_reason IS NULL OR close_reason IN ('fim_tratamento','osteonecrose','toxicidade','obito','transferencia')),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  CHECK (dental_eval_on IS NOT NULL OR dental_waiver IS NOT NULL),
  CHECK ((suspended_at IS NULL) = (suspended_by IS NULL) AND (suspended_at IS NULL) = (suspend_reason IS NULL)),
  CHECK ((status = 'suspenso') = (suspended_at IS NOT NULL) OR status = 'encerrado'),
  CHECK ((status = 'encerrado') = (closed_at IS NOT NULL) AND (closed_at IS NULL) = (closed_by IS NULL) AND (closed_at IS NULL) = (close_reason IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS bone_agent_courses_ativo_uq ON bone_agent_courses (tenant_id, patient_id) WHERE status <> 'encerrado';
CREATE INDEX IF NOT EXISTS bone_agent_courses_patient_idx ON bone_agent_courses (patient_id);

CREATE TABLE IF NOT EXISTS bone_agent_doses (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  course_id          uuid NOT NULL,
  patient_id         uuid NOT NULL,
  professional_id    uuid NOT NULL,
  given_on           date NOT NULL,
  corrected_calcium  numeric(4,1) NOT NULL CHECK (corrected_calcium BETWEEN 4 AND 20),
  creatinine         numeric(4,2) NOT NULL CHECK (creatinine BETWEEN 0.1 AND 20),
  crcl               numeric(5,1) NOT NULL,
  dose               text NOT NULL CHECK (length(dose) BETWEEN 2 AND 60),
  calcium_vitd       boolean NOT NULL,
  jaw_symptoms       boolean NOT NULL,
  notes              text CHECK (notes IS NULL OR length(notes) <= 1000),
  recorded_by        text NOT NULL,
  recorded_at        timestamptz NOT NULL DEFAULT now(),
  invalidated_at     timestamptz,
  invalidated_by     text,
  invalidate_reason  text CHECK (invalidate_reason IS NULL OR length(invalidate_reason) BETWEEN 5 AND 300),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, course_id) REFERENCES bone_agent_courses(tenant_id, id),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  FOREIGN KEY (tenant_id, professional_id) REFERENCES professionals(tenant_id, id),
  CHECK ((invalidated_at IS NULL) = (invalidated_by IS NULL) AND (invalidated_at IS NULL) = (invalidate_reason IS NULL))
);
CREATE INDEX IF NOT EXISTS bone_agent_doses_course_idx ON bone_agent_doses (course_id, given_on);
CREATE INDEX IF NOT EXISTS bone_agent_doses_patient_idx ON bone_agent_doses (tenant_id, patient_id);
CREATE INDEX IF NOT EXISTS bone_agent_doses_professional_idx ON bone_agent_doses (professional_id);

-- o curso só muda a suspensão (e a retomada) e o encerramento

CREATE OR REPLACE FUNCTION bone_agent_courses_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE mutaveis text[] := ARRAY['status','suspended_at','suspended_by','suspend_reason','onj_suspected','closed_at','closed_by','close_reason'];
BEGIN
  IF (to_jsonb(NEW) - mutaveis) <> (to_jsonb(OLD) - mutaveis) OR OLD.status = 'encerrado' THEN
    RAISE EXCEPTION 'curso de proteção óssea não pode ser alterado' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS bone_agent_courses_guarda ON bone_agent_courses;
CREATE TRIGGER bone_agent_courses_guarda BEFORE UPDATE ON bone_agent_courses FOR EACH ROW EXECUTE FUNCTION bone_agent_courses_guarda();

-- a dose não muda: só a invalidação, uma vez

CREATE OR REPLACE FUNCTION bone_agent_doses_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE mutaveis text[] := ARRAY['invalidated_at','invalidated_by','invalidate_reason'];
BEGIN
  IF (to_jsonb(NEW) - mutaveis) <> (to_jsonb(OLD) - mutaveis) OR OLD.invalidated_at IS NOT NULL THEN
    RAISE EXCEPTION 'dose registrada não pode ser alterada: invalide e registre de novo' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS bone_agent_doses_guarda ON bone_agent_doses;
CREATE TRIGGER bone_agent_doses_guarda BEFORE UPDATE ON bone_agent_doses FOR EACH ROW EXECUTE FUNCTION bone_agent_doses_guarda();


DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['bone_agent_courses', 'bone_agent_doses'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON bone_agent_courses, bone_agent_doses TO ligasystem_app;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON bone_agent_courses, bone_agent_doses FROM %I', r);
    END IF;
  END LOOP;
END $$;
