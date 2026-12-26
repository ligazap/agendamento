-- 254: grade quinzenal (ADR-615)

-- o bloco vale a cada N semanas, contadas da semana do início da vigência (1 = toda semana)
ALTER TABLE schedule_templates ADD COLUMN IF NOT EXISTS week_interval smallint NOT NULL DEFAULT 1;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'schedule_templates_week_interval_check') THEN
    ALTER TABLE schedule_templates ADD CONSTRAINT schedule_templates_week_interval_check CHECK (week_interval BETWEEN 1 AND 4);
  END IF;
END $$;

-- o dia cai numa semana em que o bloco vale? (usado em todo lugar que gera vagas a partir da grade)
CREATE OR REPLACE FUNCTION grade_semana_ok(inicio date, intervalo smallint, dia date) RETURNS boolean
  LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = pg_catalog
  AS $$ SELECT intervalo <= 1 OR ((dia - inicio) / 7) % intervalo = 0 $$;
REVOKE ALL ON FUNCTION grade_semana_ok(date, smallint, date) FROM PUBLIC;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['ligasystem_app', 'ligasystem_worker'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN EXECUTE format('GRANT EXECUTE ON FUNCTION grade_semana_ok(date, smallint, date) TO %I', r); END IF;
  END LOOP;
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN EXECUTE format('REVOKE ALL ON FUNCTION grade_semana_ok(date, smallint, date) FROM %I', r); END IF;
  END LOOP;
END $$;
