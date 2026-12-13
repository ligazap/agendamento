-- =====================================================================================
-- 165 · Pontualidade e duração real (ADR-179)
-- O agendamento guarda quando o atendimento começou (em atendimento) e terminou (realizado), gravados pelo banco na
-- mudança de situação, qualquer que seja o caminho. Base do indicador de atraso no início e de duração real x prevista.
-- =====================================================================================
ALTER TABLE appointments ADD COLUMN IF NOT EXISTS started_at timestamptz;
ALTER TABLE appointments ADD COLUMN IF NOT EXISTS finished_at timestamptz;
CREATE INDEX IF NOT EXISTS appointments_finished_idx ON appointments (tenant_id, finished_at) WHERE finished_at IS NOT NULL;

CREATE OR REPLACE FUNCTION appointments_tempos() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF NEW.status = 'em_atendimento' THEN NEW.started_at := coalesce(NEW.started_at, now()); END IF;
    IF NEW.status = 'realizado' THEN NEW.finished_at := coalesce(NEW.finished_at, now()); END IF;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS appointments_tempos ON appointments;
CREATE TRIGGER appointments_tempos BEFORE UPDATE OF status ON appointments FOR EACH ROW EXECUTE FUNCTION appointments_tempos();
