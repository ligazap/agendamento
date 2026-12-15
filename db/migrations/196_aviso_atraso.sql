-- =====================================================================================
-- 196 · Aviso de atraso (ADR-213)
-- O paciente avisa que vai se atrasar (bot, portal ou recepção). Dentro da tolerância do procedimento (ou a padrão do
-- hospital; sem regra, 15 minutos), o horário fica mantido e a recepção vê o aviso no painel do dia. Fora dela, o
-- sistema oferece até 3 horários do mesmo profissional a partir da chegada prevista, e o paciente remarca ali mesmo;
-- ou a recepção decide receber assim mesmo. Um aviso por agendamento (o segundo atualiza os minutos).
-- =====================================================================================
CREATE TABLE IF NOT EXISTS late_tolerances (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  procedure_id       uuid,                                   -- NULL = padrão do hospital
  tolerance_min      integer NOT NULL CHECK (tolerance_min BETWEEN 5 AND 60),
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  deactivated_at     timestamptz,
  deactivated_by     text,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, procedure_id) REFERENCES procedures(tenant_id, id),
  CHECK (active = (deactivated_at IS NULL) AND (deactivated_at IS NULL) = (deactivated_by IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS late_tolerances_ativa_uq
  ON late_tolerances (tenant_id, coalesce(procedure_id, '00000000-0000-0000-0000-000000000000'::uuid)) WHERE active;

CREATE TABLE IF NOT EXISTS late_arrival_notices (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  appointment_id     uuid NOT NULL,
  minutes            integer NOT NULL CHECK (minutes BETWEEN 1 AND 240),
  eta                timestamptz NOT NULL,
  channel            text NOT NULL CHECK (channel IN ('bot', 'portal', 'recepcao')),
  tolerance_min      integer NOT NULL,
  decision           text NOT NULL CHECK (decision IN ('dentro', 'fora')),
  status             text NOT NULL DEFAULT 'aberto' CHECK (status IN ('aberto', 'remarcado', 'mantido')),
  note               text CHECK (note IS NULL OR length(note) <= 300),
  new_appointment_id uuid,
  registered_by      text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  closed_at          timestamptz,
  closed_by          text,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, appointment_id),
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointments(tenant_id, id),
  FOREIGN KEY (tenant_id, new_appointment_id) REFERENCES appointments(tenant_id, id),
  CHECK ((status = 'aberto') = (closed_at IS NULL) AND (closed_at IS NULL) = (closed_by IS NULL)),
  CHECK ((status = 'remarcado') = (new_appointment_id IS NOT NULL))
);

CREATE OR REPLACE FUNCTION late_tolerances_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF (to_jsonb(NEW) - ARRAY['active','deactivated_at','deactivated_by']) <> (to_jsonb(OLD) - ARRAY['active','deactivated_at','deactivated_by'])
     OR NOT OLD.active OR NEW.active THEN
    RAISE EXCEPTION 'tolerância de atraso só pode ser desativada' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS late_tolerances_guarda ON late_tolerances;
CREATE TRIGGER late_tolerances_guarda BEFORE UPDATE ON late_tolerances FOR EACH ROW EXECUTE FUNCTION late_tolerances_guarda();

CREATE OR REPLACE FUNCTION late_arrival_notices_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF OLD.status <> 'aberto' OR NEW.appointment_id <> OLD.appointment_id OR NEW.tenant_id <> OLD.tenant_id OR NEW.created_at <> OLD.created_at THEN
    RAISE EXCEPTION 'aviso de atraso encerrado ou campo imutável' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS late_arrival_notices_guarda ON late_arrival_notices;
CREATE TRIGGER late_arrival_notices_guarda BEFORE UPDATE ON late_arrival_notices FOR EACH ROW EXECUTE FUNCTION late_arrival_notices_guarda();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['late_tolerances', 'late_arrival_notices'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON late_tolerances, late_arrival_notices TO ligasystem_app;
DO $$
DECLARE r text; t text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      FOREACH t IN ARRAY ARRAY['late_tolerances', 'late_arrival_notices'] LOOP
        EXECUTE format('REVOKE ALL ON %I FROM %I', t, r);
      END LOOP;
    END IF;
  END LOOP;
END $$;
