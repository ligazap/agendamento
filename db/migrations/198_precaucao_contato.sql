-- =====================================================================================
-- 198 · Precaução de contato (ADR-215)
-- Paciente com precaução ativa da CCIH (contato, gotículas, aerossóis; ADR da CCIH, tabela patient_precautions): fora de
-- uma sala de isolamento, ele é o último atendimento ativo da sala no dia (PRECAUCAO_EXIGE_ULTIMO_HORARIO); depois dele, a
-- sala só recebe outro paciente no mesmo dia com a limpeza terminal de isolamento concluída (higienização, cleaning_tasks)
-- depois do início do atendimento (SALA_RESERVADA_PRECAUCAO). Vale nas salas de um paciente por vez (consultório e sala de
-- exame); salas coletivas, o centro cirúrgico e as salas de isolamento, cadastradas aqui, ficam fora da regra.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS isolation_rooms (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  room_id            uuid NOT NULL,
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  deactivated_at     timestamptz,
  deactivated_by     text,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, room_id) REFERENCES rooms(tenant_id, id),
  CHECK (active = (deactivated_at IS NULL) AND (deactivated_at IS NULL) = (deactivated_by IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS isolation_rooms_ativa_uq ON isolation_rooms (tenant_id, room_id) WHERE active;

CREATE OR REPLACE FUNCTION isolation_rooms_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF (to_jsonb(NEW) - ARRAY['active','deactivated_at','deactivated_by']) <> (to_jsonb(OLD) - ARRAY['active','deactivated_at','deactivated_by'])
     OR NOT OLD.active OR NEW.active THEN
    RAISE EXCEPTION 'sala de isolamento só pode ser desativada' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS isolation_rooms_guarda ON isolation_rooms;
CREATE TRIGGER isolation_rooms_guarda BEFORE UPDATE ON isolation_rooms FOR EACH ROW EXECUTE FUNCTION isolation_rooms_guarda();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['isolation_rooms'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON isolation_rooms TO ligasystem_app;
DO $$
DECLARE r text; t text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      FOREACH t IN ARRAY ARRAY['isolation_rooms'] LOOP
        EXECUTE format('REVOKE ALL ON %I FROM %I', t, r);
      END LOOP;
    END IF;
  END LOOP;
END $$;
CREATE INDEX IF NOT EXISTS patient_precautions_ativa_ix ON patient_precautions (patient_id) WHERE ended_at IS NULL;
