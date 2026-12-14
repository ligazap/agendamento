-- =====================================================================================
-- 171 · Janela de envio do WhatsApp (ADR-185)
-- Horário em que as mensagens não urgentes podem sair (dias da semana e faixa de horas, no fuso do hospital). Evento
-- de tipo adiável gerado fora da janela fica retido no outbox (next_attempt_at = abertura, held_until) e sai na
-- abertura. Um evento urgente da mesma entidade libera os retidos antes dele (o despacho mantém a ordem).
-- Uma janela ativa por hospital; só é desativada. O gatilho lê a janela com SECURITY DEFINER (vale para o worker).
-- =====================================================================================
CREATE TABLE IF NOT EXISTS message_send_windows (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  start_time         time NOT NULL,
  end_time           time NOT NULL,
  weekdays           integer[] NOT NULL CHECK (cardinality(weekdays) BETWEEN 1 AND 7 AND weekdays <@ ARRAY[0,1,2,3,4,5,6]),
  deferred_events    text[] NOT NULL CHECK (cardinality(deferred_events) BETWEEN 1 AND 40),
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  deactivated_at     timestamptz,
  deactivated_by     text,
  UNIQUE (tenant_id, id),
  CHECK (end_time > start_time),
  CHECK (active = (deactivated_at IS NULL) AND (deactivated_at IS NULL) = (deactivated_by IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS message_send_windows_ativa_uq ON message_send_windows (tenant_id) WHERE active;

CREATE OR REPLACE FUNCTION message_send_windows_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE mutaveis text[] := ARRAY['active','deactivated_at','deactivated_by'];
BEGIN
  IF (to_jsonb(NEW) - mutaveis) <> (to_jsonb(OLD) - mutaveis) OR NOT OLD.active THEN
    RAISE EXCEPTION 'janela de envio não pode ser alterada: desative e crie outra' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS message_send_windows_guarda ON message_send_windows;
CREATE TRIGGER message_send_windows_guarda BEFORE UPDATE ON message_send_windows FOR EACH ROW EXECUTE FUNCTION message_send_windows_guarda();

ALTER TABLE webhook_outbox ADD COLUMN IF NOT EXISTS held_until timestamptz;
CREATE INDEX IF NOT EXISTS webhook_outbox_held_idx ON webhook_outbox (tenant_id, next_attempt_at) WHERE status = 'pendente' AND held_until IS NOT NULL;

CREATE OR REPLACE FUNCTION outbox_janela_envio() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE w record; agora timestamp; d int; dia date; abre timestamptz;
BEGIN
  SELECT j.start_time, j.end_time, j.weekdays, j.deferred_events, t.timezone INTO w
    FROM message_send_windows j JOIN tenants t ON t.id = j.tenant_id WHERE j.tenant_id = NEW.tenant_id AND j.active;
  IF NOT FOUND THEN RETURN NEW; END IF;
  IF NOT (NEW.event_type = ANY (w.deferred_events)) THEN
    -- evento urgente: libera os retidos da mesma entidade, que o despacho entregaria antes dele
    IF NEW.payload ? 'id' THEN
      UPDATE webhook_outbox SET next_attempt_at = now()
       WHERE subscription_id = NEW.subscription_id AND status = 'pendente' AND held_until IS NOT NULL AND next_attempt_at > now()
         AND payload->>'id' = NEW.payload->>'id';
    END IF;
    RETURN NEW;
  END IF;
  agora := now() AT TIME ZONE w.timezone;
  FOR d IN 0..7 LOOP
    dia := agora::date + d;
    CONTINUE WHEN NOT (extract(dow FROM dia)::int = ANY (w.weekdays));
    IF d = 0 AND agora::time >= w.start_time AND agora::time < w.end_time THEN RETURN NEW; END IF;
    CONTINUE WHEN d = 0 AND agora::time >= w.end_time;
    abre := (dia + w.start_time) AT TIME ZONE w.timezone;
    NEW.next_attempt_at := greatest(NEW.next_attempt_at, abre);
    NEW.held_until := abre;
    RETURN NEW;
  END LOOP;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION outbox_janela_envio() FROM PUBLIC;
DROP TRIGGER IF EXISTS outbox_janela_envio ON webhook_outbox;
CREATE TRIGGER outbox_janela_envio BEFORE INSERT ON webhook_outbox FOR EACH ROW EXECUTE FUNCTION outbox_janela_envio();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['message_send_windows'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON message_send_windows TO ligasystem_app;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON message_send_windows FROM %I', r);
      EXECUTE format('REVOKE ALL ON FUNCTION outbox_janela_envio() FROM %I', r);
    END IF;
  END LOOP;
END $$;
