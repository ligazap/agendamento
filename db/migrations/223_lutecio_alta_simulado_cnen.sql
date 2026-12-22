-- =====================================================================================
-- 223 · Terapia com Lu-177 (ADR-312), alta radiológica (ADR-313), simulado de emergência (ADR-314) e
-- autorizações CNEN (ADR-315)
--  - lu177_cycles: ciclos de PSMA ou DOTATATE com os exames pré-ciclo.
--  - discharge_limits e radiological_discharges: limite do serviço e a medição a 1 m na alta.
--  - emergency_drills e drill_actions: simulados e as ações corretivas.
--  - cnen_licenses: autorizações, supervisor e licenças com validade e renovação.
--  Só ligasystem_app; sem DELETE.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS lu177_cycles (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  patient_id         uuid NOT NULL,
  agent              text NOT NULL CHECK (agent IN ('psma','dotatate')),
  cycle_no           smallint NOT NULL CHECK (cycle_no BETWEEN 1 AND 6),
  administered_on    date NOT NULL,
  activity_gbq       numeric(4,2) NOT NULL CHECK (activity_gbq BETWEEN 1 AND 10),
  platelets_k        numeric(6,1) NOT NULL CHECK (platelets_k >= 75),
  neutrophils_k      numeric(5,2) NOT NULL CHECK (neutrophils_k >= 1.5),
  hemoglobin         numeric(4,1) NOT NULL CHECK (hemoglobin >= 8),
  egfr               numeric(5,1) NOT NULL CHECK (egfr >= 30),
  labs_on            date NOT NULL,
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  deactivated_by     text,
  deactivated_at     timestamptz,
  UNIQUE (tenant_id, id),
  CHECK (labs_on BETWEEN administered_on - 14 AND administered_on),
  CHECK (agent <> 'dotatate' OR (cycle_no <= 4 AND egfr >= 40)),
  CHECK (active = (deactivated_at IS NULL)),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id)
);
CREATE UNIQUE INDEX IF NOT EXISTS lu177_cycles_ux ON lu177_cycles (tenant_id, patient_id, agent, cycle_no) WHERE active;

CREATE TABLE IF NOT EXISTS discharge_limits (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  radionuclide       text NOT NULL CHECK (radionuclide IN ('i131','lu177','ra223','y90','outro')),
  limit_usvh         numeric(6,1) NOT NULL CHECK (limit_usvh > 0 AND limit_usvh <= 500),
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  deactivated_by     text,
  deactivated_at     timestamptz,
  UNIQUE (tenant_id, id),
  CHECK (active = (deactivated_at IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS discharge_limits_ux ON discharge_limits (tenant_id, radionuclide) WHERE active;

CREATE TABLE IF NOT EXISTS radiological_discharges (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  patient_id         uuid NOT NULL,
  radionuclide       text NOT NULL,
  rate_1m_usvh       numeric(7,2) NOT NULL CHECK (rate_1m_usvh >= 0),
  limit_usvh         numeric(6,1) NOT NULL CHECK (limit_usvh > 0),
  released           boolean NOT NULL,
  instructions_given boolean NOT NULL,
  notes              text CHECK (notes IS NULL OR length(btrim(notes)) BETWEEN 3 AND 300),
  recorded_by        text NOT NULL,
  recorded_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CHECK (released = (rate_1m_usvh <= limit_usvh)),
  CHECK (NOT released OR instructions_given),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id)
);
CREATE INDEX IF NOT EXISTS radiological_discharges_ix ON radiological_discharges (tenant_id, patient_id, recorded_at DESC);

CREATE TABLE IF NOT EXISTS emergency_drills (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  scenario           text NOT NULL CHECK (scenario IN ('derramamento','contaminacao_pessoal','fonte_perdida','incendio_sala_quente','exposicao_acidental','outro')),
  drilled_on         date NOT NULL,
  participants       smallint NOT NULL CHECK (participants BETWEEN 1 AND 500),
  coordinator        text NOT NULL CHECK (length(btrim(coordinator)) BETWEEN 3 AND 120),
  findings           text NOT NULL CHECK (length(btrim(findings)) BETWEEN 3 AND 1000),
  recorded_by        text NOT NULL,
  recorded_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);
CREATE INDEX IF NOT EXISTS emergency_drills_ix ON emergency_drills (tenant_id, drilled_on DESC);

CREATE TABLE IF NOT EXISTS drill_actions (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  drill_id           uuid NOT NULL,
  description        text NOT NULL CHECK (length(btrim(description)) BETWEEN 3 AND 300),
  owner              text NOT NULL CHECK (length(btrim(owner)) BETWEEN 3 AND 120),
  due_on             date NOT NULL,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  done_by            text,
  done_at            timestamptz,
  UNIQUE (tenant_id, id),
  CHECK ((done_at IS NULL) = (done_by IS NULL)),
  FOREIGN KEY (tenant_id, drill_id) REFERENCES emergency_drills(tenant_id, id)
);
CREATE INDEX IF NOT EXISTS drill_actions_ix ON drill_actions (tenant_id, due_on) WHERE done_at IS NULL;

CREATE TABLE IF NOT EXISTS cnen_licenses (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  kind               text NOT NULL CHECK (kind IN ('autorizacao_operacao','supervisor_protecao','registro_instalacao','licenca_sanitaria')),
  number             text NOT NULL CHECK (length(btrim(number)) BETWEEN 2 AND 60),
  holder             text NOT NULL CHECK (length(btrim(holder)) BETWEEN 3 AND 120),
  issued_on          date NOT NULL,
  valid_until        date NOT NULL,
  renews_id          uuid,
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  deactivated_by     text,
  deactivated_at     timestamptz,
  UNIQUE (tenant_id, id),
  CHECK (valid_until > issued_on),
  CHECK (active = (deactivated_at IS NULL)),
  FOREIGN KEY (tenant_id, renews_id) REFERENCES cnen_licenses(tenant_id, id)
);
CREATE UNIQUE INDEX IF NOT EXISTS cnen_licenses_ux ON cnen_licenses (tenant_id, kind, upper(btrim(number))) WHERE active;

-- Ação corretiva: só a conclusão (uma vez); o resto não muda.
CREATE OR REPLACE FUNCTION acao_so_conclui() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF OLD.done_at IS NOT NULL OR NEW.done_at IS NULL
     OR (NEW.id, NEW.tenant_id, NEW.drill_id, NEW.description, NEW.owner, NEW.due_on, NEW.created_by, NEW.created_at)
        IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.drill_id, OLD.description, OLD.owner, OLD.due_on, OLD.created_by, OLD.created_at) THEN
    RAISE EXCEPTION 'A ação só pode ser concluída, uma vez' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS lu177_cycles_guarda ON lu177_cycles;
CREATE TRIGGER lu177_cycles_guarda BEFORE UPDATE ON lu177_cycles FOR EACH ROW EXECUTE FUNCTION regra_so_desativa();
DROP TRIGGER IF EXISTS discharge_limits_guarda ON discharge_limits;
CREATE TRIGGER discharge_limits_guarda BEFORE UPDATE ON discharge_limits FOR EACH ROW EXECUTE FUNCTION regra_so_desativa();
DROP TRIGGER IF EXISTS radiological_discharges_guarda ON radiological_discharges;
CREATE TRIGGER radiological_discharges_guarda BEFORE UPDATE ON radiological_discharges FOR EACH ROW EXECUTE FUNCTION so_insercao();
DROP TRIGGER IF EXISTS emergency_drills_guarda ON emergency_drills;
CREATE TRIGGER emergency_drills_guarda BEFORE UPDATE ON emergency_drills FOR EACH ROW EXECUTE FUNCTION so_insercao();
DROP TRIGGER IF EXISTS drill_actions_guarda ON drill_actions;
CREATE TRIGGER drill_actions_guarda BEFORE UPDATE ON drill_actions FOR EACH ROW EXECUTE FUNCTION acao_so_conclui();
DROP TRIGGER IF EXISTS cnen_licenses_guarda ON cnen_licenses;
CREATE TRIGGER cnen_licenses_guarda BEFORE UPDATE ON cnen_licenses FOR EACH ROW EXECUTE FUNCTION regra_so_desativa();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['lu177_cycles', 'discharge_limits', 'radiological_discharges', 'emergency_drills', 'drill_actions', 'cnen_licenses'] LOOP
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
      FOREACH t IN ARRAY ARRAY['lu177_cycles', 'discharge_limits', 'radiological_discharges', 'emergency_drills', 'drill_actions', 'cnen_licenses'] LOOP
        EXECUTE format('REVOKE ALL ON %I FROM %I', t, r);
      END LOOP;
    END IF;
  END LOOP;
END $$;
