-- Falta automática e atendimentos sem desfecho (ADR-709).
-- Passou o dia do atendimento e não há sinal de que o paciente veio: o agendamento vira falta. A regra roda na API
-- (src/services/semDesfecho.ts), que é onde estão a taxa, o estoque, o leito e a mensagem de falta.
--  - auto_no_show_settings: liga e desliga por hospital, se avisa o paciente e o dia em que a regra passou a valer. O que é
--    anterior a esse dia também vira falta, mas sem mensagem e sem taxa. Sem linha: ligada, com aviso, sem data de corte.
--  - auto_no_shows: cada falta marcada pelo sistema, com a situação financeira de antes, para poder corrigir o engano.
CREATE TABLE auto_no_show_settings (
  tenant_id   uuid PRIMARY KEY REFERENCES tenants(id),
  enabled     boolean NOT NULL DEFAULT true,
  notify      boolean NOT NULL DEFAULT true,
  active_from date,
  updated_by  text NOT NULL,
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE auto_no_shows (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL REFERENCES tenants(id),
  appointment_id   uuid NOT NULL,
  previous_status  text NOT NULL CHECK (previous_status IN ('agendado', 'confirmado')),
  previous_billing text,
  notified         boolean NOT NULL,
  marked_at        timestamptz NOT NULL DEFAULT now(),
  corrected_at     timestamptz,
  corrected_by     text,
  correction_note  text CHECK (length(btrim(correction_note)) BETWEEN 5 AND 300),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, appointment_id),
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointments(tenant_id, id),
  CHECK ((corrected_at IS NULL) = (corrected_by IS NULL) AND (corrected_at IS NULL) = (correction_note IS NULL))
);
CREATE INDEX auto_no_shows_recentes_idx ON auto_no_shows (tenant_id, marked_at DESC);

-- só a correção é gravada depois, e uma vez
CREATE FUNCTION auto_no_shows_guarda() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE muda text[] := ARRAY['corrected_at', 'corrected_by', 'correction_note'];
BEGIN
  IF OLD.corrected_at IS NOT NULL OR (to_jsonb(NEW) - muda) IS DISTINCT FROM (to_jsonb(OLD) - muda) THEN
    RAISE EXCEPTION 'falta automática não pode ser alterada' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER auto_no_shows_guarda BEFORE UPDATE ON auto_no_shows FOR EACH ROW EXECUTE FUNCTION auto_no_shows_guarda();

-- quem ainda está em aberto, para achar os dias passados sem varrer a agenda inteira
CREATE INDEX appointments_em_aberto_idx ON appointments (tenant_id, end_at) WHERE status IN ('agendado', 'confirmado', 'em_atendimento');

DO $$
DECLARE t text; r text;
BEGIN
  FOREACH t IN ARRAY ARRAY['auto_no_show_settings', 'auto_no_shows'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN EXECUTE format('REVOKE ALL ON %I FROM %I', t, r); END IF;
    END LOOP;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON auto_no_show_settings, auto_no_shows TO ligasystem_app;

-- quem já usa o sistema: a regra vale de hoje em diante; o passado é acertado sem mensagem nem taxa
INSERT INTO auto_no_show_settings (tenant_id, active_from, updated_by)
SELECT id, (now() AT TIME ZONE timezone)::date, 'Instalação (ADR-709)' FROM tenants;
