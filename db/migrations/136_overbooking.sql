-- =====================================================================================
-- 136 · Overbooking pelo risco de falta (ADR-148)
-- Regra por profissional: até N encaixes extras por turno, só sobre um agendamento não confirmado com escore de
-- risco de falta (ADR-143) a partir do mínimo, e se a taxa de faltas do profissional nos últimos 90 dias passar do
-- mínimo. Cada overbooking guarda o agendamento de referência, o escore e o turno, e não se altera; o resultado
-- (a referência faltou: vaga aproveitada; os dois vieram: sobrecarga) sai dos status.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS overbooking_rules (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  professional_id    uuid NOT NULL,
  max_per_shift      integer NOT NULL CHECK (max_per_shift BETWEEN 1 AND 5),
  min_risk_points    integer NOT NULL DEFAULT 4 CHECK (min_risk_points BETWEEN 2 AND 20),
  min_noshow_pct     numeric(5,1) NOT NULL DEFAULT 15 CHECK (min_noshow_pct BETWEEN 0 AND 100),
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  deactivated_at     timestamptz,
  deactivated_by     text,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, professional_id) REFERENCES professionals(tenant_id, id),
  CHECK (active = (deactivated_at IS NULL) AND (deactivated_at IS NULL) = (deactivated_by IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS overbooking_rules_ativa ON overbooking_rules (tenant_id, professional_id) WHERE active;

CREATE TABLE IF NOT EXISTS overbooking_bookings (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  rule_id            uuid NOT NULL,
  appointment_id     uuid NOT NULL,
  anchor_id          uuid NOT NULL,
  anchor_risk        integer NOT NULL CHECK (anchor_risk BETWEEN 0 AND 20),
  shift              text NOT NULL CHECK (shift IN ('manha','tarde')),
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (appointment_id),
  FOREIGN KEY (tenant_id, rule_id) REFERENCES overbooking_rules(tenant_id, id),
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointments(tenant_id, id),
  FOREIGN KEY (tenant_id, anchor_id) REFERENCES appointments(tenant_id, id),
  CHECK (appointment_id <> anchor_id)
);
CREATE INDEX IF NOT EXISTS overbooking_bookings_rule_idx ON overbooking_bookings (rule_id);
CREATE INDEX IF NOT EXISTS overbooking_bookings_anchor_idx ON overbooking_bookings (anchor_id);

CREATE OR REPLACE FUNCTION overbooking_rules_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE mutaveis text[] := ARRAY['active','deactivated_at','deactivated_by'];
BEGIN
  IF (to_jsonb(NEW) - mutaveis) <> (to_jsonb(OLD) - mutaveis) OR NOT OLD.active THEN
    RAISE EXCEPTION 'regra de overbooking não pode ser alterada' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS overbooking_rules_guarda ON overbooking_rules;
CREATE TRIGGER overbooking_rules_guarda BEFORE UPDATE ON overbooking_rules FOR EACH ROW EXECUTE FUNCTION overbooking_rules_guarda();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['overbooking_rules', 'overbooking_bookings'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON overbooking_rules TO ligasystem_app;
GRANT SELECT, INSERT ON overbooking_bookings TO ligasystem_app;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON overbooking_rules, overbooking_bookings FROM %I', r);
    END IF;
  END LOOP;
END $$;
