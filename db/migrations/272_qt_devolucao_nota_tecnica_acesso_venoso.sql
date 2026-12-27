-- =====================================================================================
-- 272 · Leva de quatro frentes:
--   · Farmácia/QT — devolução da bolsa liberada não administrada (ADR-665)
--   · Imagem — nota técnica do exame para o laudo (ADR-666)
--   · Enfermagem — acesso venoso periférico: punção, flebite e troca (ADR-667)
--   · Portal — resultados de laboratório no portal (ADR-668): sem schema, lê lab_orders/lab_results
-- =====================================================================================

-- (665) devolução: a bolsa liberada que não foi administrada volta à farmácia; reaproveita (dentro da validade) ou descarta
DO $$ DECLARE c text;
BEGIN
  SELECT conname INTO c FROM pg_constraint
    WHERE conrelid = 'chemo_compoundings'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) ILIKE '%status%preparada%';
  IF c IS NOT NULL THEN EXECUTE format('ALTER TABLE chemo_compoundings DROP CONSTRAINT %I', c); END IF;
END $$;
ALTER TABLE chemo_compoundings ADD CONSTRAINT chemo_compoundings_status_chk CHECK (status IN ('preparada','liberada','descartada','devolvida'));
ALTER TABLE chemo_compoundings
  ADD COLUMN IF NOT EXISTS returned_at   timestamptz,
  ADD COLUMN IF NOT EXISTS returned_by   text,
  ADD COLUMN IF NOT EXISTS return_reason text;
ALTER TABLE chemo_compoundings DROP CONSTRAINT IF EXISTS chemo_compoundings_return_chk;
ALTER TABLE chemo_compoundings ADD CONSTRAINT chemo_compoundings_return_chk
  CHECK ((returned_at IS NULL) = (returned_by IS NULL)
     AND (returned_at IS NULL OR (return_reason IS NOT NULL AND length(btrim(return_reason)) BETWEEN 5 AND 300)));

-- o gatilho de imutabilidade passa a permitir a devolução e o reaproveitamento (mantém o resto travado)
CREATE OR REPLACE FUNCTION chemo_compoundings_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE mutaveis text[] := ARRAY['status','checker_id','checked_by','checked_at','checklist','discarded_at','discarded_by','discard_reason','returned_at','returned_by','return_reason'];
BEGIN
  IF (to_jsonb(NEW) - mutaveis) <> (to_jsonb(OLD) - mutaveis) OR OLD.status = 'descartada'
     OR (OLD.checked_at IS NOT NULL AND (NEW.checker_id, NEW.checked_by, NEW.checked_at, NEW.checklist) IS DISTINCT FROM (OLD.checker_id, OLD.checked_by, OLD.checked_at, OLD.checklist))
     OR (OLD.status = 'liberada'  AND NEW.status = 'preparada')
     OR (OLD.status = 'devolvida' AND NEW.status = 'preparada') THEN
    RAISE EXCEPTION 'manipulação registrada não pode ser alterada' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

-- (666) nota técnica do exame: o técnico anexa ao exame realizado uma ocorrência da aquisição; acompanha até o laudo (imutável)
CREATE TABLE IF NOT EXISTS exam_technical_notes (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL REFERENCES tenants(id),
  appointment_id   uuid NOT NULL,
  patient_id       uuid NOT NULL,
  category         text NOT NULL CHECK (category IN ('limitacao_tecnica','incidencia_extra','contraste','intercorrencia','outro')),
  note             text NOT NULL CHECK (length(btrim(note)) BETWEEN 3 AND 1000),
  contrast_agent   text CHECK (contrast_agent IS NULL OR length(btrim(contrast_agent)) BETWEEN 1 AND 80),
  contrast_volume_ml numeric(6,1) CHECK (contrast_volume_ml IS NULL OR (contrast_volume_ml > 0 AND contrast_volume_ml <= 1000)),
  created_by       text NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointments(tenant_id, id),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id)
);
CREATE INDEX IF NOT EXISTS exam_technical_notes_appt_idx ON exam_technical_notes (tenant_id, appointment_id, created_at);

-- (667) acesso venoso periférico: punção, avaliação por escala de flebite (VIP) por turno, troca programada e retirada
CREATE TABLE IF NOT EXISTS vascular_accesses (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES tenants(id),
  patient_id     uuid NOT NULL,
  appointment_id uuid,
  site           text NOT NULL CHECK (site IN ('mao_dir','mao_esq','antebraco_dir','antebraco_esq','fossa_dir','fossa_esq','braco_dir','braco_esq','jugular_ext','pe','outro')),
  gauge          text NOT NULL CHECK (gauge IN ('14','16','18','20','22','24')),
  attempts       int  NOT NULL DEFAULT 1 CHECK (attempts BETWEEN 1 AND 10),
  inserted_by    text NOT NULL,
  inserted_at    timestamptz NOT NULL DEFAULT now(),
  due_at         timestamptz NOT NULL,
  removed_at     timestamptz,
  removed_by     text,
  removal_reason text CHECK (removal_reason IS NULL OR removal_reason IN ('programada','flebite','infiltracao','obstrucao','tracao','suspeita_infeccao','fim_tratamento','outro')),
  removal_note   text CHECK (removal_note IS NULL OR length(btrim(removal_note)) BETWEEN 1 AND 300),
  UNIQUE (tenant_id, id),
  CHECK ((removed_at IS NULL) = (removed_by IS NULL)),
  CHECK (removed_at IS NULL OR removal_reason IS NOT NULL),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointments(tenant_id, id)
);
CREATE INDEX IF NOT EXISTS vascular_accesses_patient_idx ON vascular_accesses (tenant_id, patient_id, inserted_at DESC);
CREATE INDEX IF NOT EXISTS vascular_accesses_abertos_idx ON vascular_accesses (tenant_id, due_at) WHERE removed_at IS NULL;

CREATE TABLE IF NOT EXISTS vascular_access_assessments (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES tenants(id),
  access_id       uuid NOT NULL,
  phlebitis_grade int  NOT NULL CHECK (phlebitis_grade BETWEEN 0 AND 4),   -- escala VIP (Visual Infusion Phlebitis)
  signs           text[] NOT NULL DEFAULT '{}',
  note            text CHECK (note IS NULL OR length(btrim(note)) BETWEEN 1 AND 300),
  assessed_by     text NOT NULL,
  assessed_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, access_id) REFERENCES vascular_accesses(tenant_id, id)
);
CREATE INDEX IF NOT EXISTS vascular_access_assessments_idx ON vascular_access_assessments (tenant_id, access_id, assessed_at DESC);

-- RLS, política e grants das tabelas novas (sem DELETE no app; sem anon/authenticated; sem worker)
DO $$ DECLARE t text; r text;
BEGIN
  FOREACH t IN ARRAY ARRAY['exam_technical_notes','vascular_accesses','vascular_access_assessments'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON %I TO ligasystem_app', t);
    FOREACH r IN ARRAY ARRAY['anon','authenticated'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('REVOKE ALL ON %I FROM %I', t, r);
      END IF;
    END LOOP;
  END LOOP;
END $$;
