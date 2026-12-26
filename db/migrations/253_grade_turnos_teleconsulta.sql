-- 253: teleconsulta na grade (ADR-613)

-- bloco da grade só de teleconsulta: a consulta marcada nele já nasce com a sala de vídeo e o link do paciente
ALTER TABLE schedule_templates ADD COLUMN IF NOT EXISTS telehealth boolean NOT NULL DEFAULT false;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'schedule_templates_telehealth_consulta') THEN
    ALTER TABLE schedule_templates ADD CONSTRAINT schedule_templates_telehealth_consulta CHECK (NOT telehealth OR appointment_type = 'consulta');
  END IF;
END $$;
