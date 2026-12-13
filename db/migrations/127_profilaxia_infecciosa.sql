-- =====================================================================================
-- 127 · Profilaxia anti-infecciosa: pneumocistose e herpes (ADR-139)
-- Avaliação por paciente com os fatores de risco (corticoide ≥ 20 mg de prednisona por ≥ 4 semanas, análogo de purina,
-- bendamustina, inibidor de proteassoma, alemtuzumabe, temozolomida com radioterapia, idelalisibe, LLA, TMO ou CAR-T). O
-- sistema indica a profilaxia de pneumocistose (SMX-TMP; dapsona, atovaquona ou pentamidina) e a de herpes (aciclovir ou
-- valaciclovir) pela NCCN e ESMO; sem o agente indicado, exige justificativa. A prescrição de QT avisa a droga de risco sem
-- avaliação nos últimos 180 dias ou com a profilaxia indicada não prescrita.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS infection_prophylaxis_plans (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  code               text NOT NULL CHECK (code ~ '^PAI-\d{4}-\d{6}$'),
  patient_id         uuid NOT NULL,
  assessed_on        date NOT NULL,
  factors            text[] NOT NULL CHECK (cardinality(factors) BETWEEN 1 AND 9 AND factors <@ ARRAY['corticoide_prolongado','analogo_purina','bendamustina','inibidor_proteassoma','alemtuzumabe','temozolomida_rt','idelalisibe','lla','tmo_car_t']),
  pjp_indicated      boolean NOT NULL,
  hsv_indicated      boolean NOT NULL,
  pjp_agent          text CHECK (pjp_agent IS NULL OR pjp_agent IN ('smx_tmp','dapsona','atovaquona','pentamidina')),
  hsv_agent          text CHECK (hsv_agent IS NULL OR hsv_agent IN ('aciclovir','valaciclovir')),
  until_on           date,
  adherent           boolean NOT NULL,
  justification      text CHECK (justification IS NULL OR length(justification) BETWEEN 5 AND 500),
  notes              text CHECK (notes IS NULL OR length(notes) <= 1000),
  recorded_by        text NOT NULL,
  recorded_at        timestamptz NOT NULL DEFAULT now(),
  invalidated_at     timestamptz,
  invalidated_by     text,
  invalidate_reason  text CHECK (invalidate_reason IS NULL OR length(invalidate_reason) BETWEEN 5 AND 300),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  CHECK (adherent = ((NOT pjp_indicated OR pjp_agent IS NOT NULL) AND (NOT hsv_indicated OR hsv_agent IS NOT NULL))),
  CHECK (adherent OR justification IS NOT NULL),
  CHECK (until_on IS NULL OR until_on >= assessed_on),
  CHECK ((invalidated_at IS NULL) = (invalidated_by IS NULL) AND (invalidated_at IS NULL) = (invalidate_reason IS NULL))
);
CREATE INDEX IF NOT EXISTS infection_prophylaxis_plans_patient_idx ON infection_prophylaxis_plans (tenant_id, patient_id, assessed_on);

CREATE OR REPLACE FUNCTION infection_prophylaxis_plans_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE mutaveis text[] := ARRAY['invalidated_at','invalidated_by','invalidate_reason'];
BEGIN
  IF (to_jsonb(NEW) - mutaveis) <> (to_jsonb(OLD) - mutaveis) OR OLD.invalidated_at IS NOT NULL THEN
    RAISE EXCEPTION 'profilaxia anti-infecciosa não pode ser alterada: invalide e registre de novo' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS infection_prophylaxis_plans_guarda ON infection_prophylaxis_plans;
CREATE TRIGGER infection_prophylaxis_plans_guarda BEFORE UPDATE ON infection_prophylaxis_plans FOR EACH ROW EXECUTE FUNCTION infection_prophylaxis_plans_guarda();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['infection_prophylaxis_plans'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON infection_prophylaxis_plans TO ligasystem_app;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON infection_prophylaxis_plans FROM %I', r);
    END IF;
  END LOOP;
END $$;
