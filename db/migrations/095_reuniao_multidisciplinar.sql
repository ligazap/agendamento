-- =====================================================================================
-- 095 · Reunião multidisciplinar (tumor board) (ADR-107)
-- A reunião tem pauta (casos), participantes (profissionais, congelados ao abrir) e, para cada caso, a conduta decidida
-- (com consenso ou divergência registrada) e a execução dela. Reunião encerrada ou cancelada não muda; caso decidido ou
-- adiado não muda, só recebe a execução uma vez.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS tumor_boards (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES tenants(id),
  code           text NOT NULL,
  title          text NOT NULL CHECK (length(title) BETWEEN 3 AND 120),
  scheduled_at   timestamptz NOT NULL,
  status         text NOT NULL DEFAULT 'agendada' CHECK (status IN ('agendada','em_andamento','realizada','cancelada')),
  participants   uuid[] NOT NULL DEFAULT '{}',
  started_at     timestamptz,
  started_by     text,
  closed_at      timestamptz,
  closed_by      text,
  cancel_reason  text CHECK (cancel_reason IS NULL OR length(cancel_reason) BETWEEN 5 AND 500),
  created_by     text NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code),
  CHECK (status <> 'cancelada' OR cancel_reason IS NOT NULL),
  CHECK (status NOT IN ('em_andamento','realizada') OR (started_at IS NOT NULL AND cardinality(participants) >= 3)),
  CHECK (status <> 'realizada' OR closed_at IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS tumor_boards_data_idx ON tumor_boards (tenant_id, scheduled_at DESC);

CREATE TABLE IF NOT EXISTS tumor_board_cases (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL REFERENCES tenants(id),
  board_id         uuid NOT NULL,
  patient_id       uuid NOT NULL,
  presenter_id     uuid NOT NULL,
  question         text NOT NULL CHECK (length(question) BETWEEN 10 AND 1000),
  summary          text NOT NULL CHECK (length(summary) BETWEEN 20 AND 4000),
  cid              text CHECK (cid IS NULL OR cid ~ '^[A-Z][0-9]{2}(\.[0-9]{1,2})?$'),
  status           text NOT NULL DEFAULT 'pauta' CHECK (status IN ('pauta','discutido','adiado')),
  decision         text CHECK (decision IN ('cirurgia','quimioterapia','radioterapia','quimiorradioterapia','hormonioterapia','terapia_alvo',
                                            'seguimento','cuidados_paliativos','mais_exames','outro')),
  decision_detail  text CHECK (decision_detail IS NULL OR length(decision_detail) BETWEEN 10 AND 3000),
  consensus        boolean,
  dissent          text CHECK (dissent IS NULL OR length(dissent) BETWEEN 5 AND 1500),
  decided_at       timestamptz,
  decided_by       text,
  postpone_reason  text CHECK (postpone_reason IS NULL OR length(postpone_reason) BETWEEN 5 AND 500),
  implemented_at   timestamptz,
  implemented_by   text,
  implemented_note text CHECK (implemented_note IS NULL OR length(implemented_note) BETWEEN 5 AND 1000),
  created_by       text NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, board_id) REFERENCES tumor_boards(tenant_id, id),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  FOREIGN KEY (tenant_id, presenter_id) REFERENCES professionals(tenant_id, id),
  CHECK (status <> 'discutido' OR (decision IS NOT NULL AND decision_detail IS NOT NULL AND consensus IS NOT NULL AND decided_at IS NOT NULL)),
  CHECK (consensus IS NOT false OR dissent IS NOT NULL),
  CHECK (status <> 'adiado' OR postpone_reason IS NOT NULL),
  CHECK (implemented_at IS NULL OR (status = 'discutido' AND implemented_note IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS tumor_board_cases_reuniao_idx ON tumor_board_cases (tenant_id, board_id);
CREATE INDEX IF NOT EXISTS tumor_board_cases_paciente_idx ON tumor_board_cases (tenant_id, patient_id);
-- um caso em pauta por paciente
CREATE UNIQUE INDEX IF NOT EXISTS tumor_board_cases_pauta_uq ON tumor_board_cases (tenant_id, patient_id) WHERE status = 'pauta';
-- condutas a executar
CREATE INDEX IF NOT EXISTS tumor_board_cases_execucao_idx ON tumor_board_cases (tenant_id, decided_at) WHERE status = 'discutido' AND implemented_at IS NULL;

CREATE OR REPLACE FUNCTION tumor_boards_imutavel() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF OLD.status IN ('realizada','cancelada') THEN
    RAISE EXCEPTION 'reunião encerrada não pode ser alterada' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.status = 'em_andamento' AND (NEW.participants IS DISTINCT FROM OLD.participants OR NEW.scheduled_at IS DISTINCT FROM OLD.scheduled_at
      OR NEW.title IS DISTINCT FROM OLD.title OR NEW.started_at IS DISTINCT FROM OLD.started_at) THEN
    RAISE EXCEPTION 'reunião em andamento: participantes e dados congelados' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS tumor_boards_imutavel ON tumor_boards;
CREATE TRIGGER tumor_boards_imutavel BEFORE UPDATE ON tumor_boards FOR EACH ROW EXECUTE FUNCTION tumor_boards_imutavel();

CREATE OR REPLACE FUNCTION tumor_board_cases_imutavel() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF OLD.status IN ('discutido','adiado') THEN
    IF OLD.implemented_at IS NULL AND NEW.implemented_at IS NOT NULL
       AND (to_jsonb(NEW) - 'implemented_at' - 'implemented_by' - 'implemented_note') = (to_jsonb(OLD) - 'implemented_at' - 'implemented_by' - 'implemented_note') THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'caso discutido não pode ser alterado' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.patient_id IS DISTINCT FROM OLD.patient_id OR NEW.board_id IS DISTINCT FROM OLD.board_id OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'caso não muda de paciente nem de reunião' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS tumor_board_cases_imutavel ON tumor_board_cases;
CREATE TRIGGER tumor_board_cases_imutavel BEFORE UPDATE ON tumor_board_cases FOR EACH ROW EXECUTE FUNCTION tumor_board_cases_imutavel();

ALTER TABLE tumor_boards ENABLE ROW LEVEL SECURITY;
ALTER TABLE tumor_board_cases ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
  CREATE POLICY tenant_isolation ON tumor_boards USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant());
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  CREATE POLICY tenant_isolation ON tumor_board_cases USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant());
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
GRANT SELECT, INSERT, UPDATE ON tumor_boards, tumor_board_cases TO ligasystem_app;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON tumor_boards, tumor_board_cases FROM %I', r);
    END IF;
  END LOOP;
END $$;
