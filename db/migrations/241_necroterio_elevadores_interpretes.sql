-- =====================================================================================
-- 241 · Necrotério, elevadores e intérpretes (ADR-491 a ADR-500)
--  - morgue_entries: guarda do corpo com óbito registrado, identificação conferida por duas pessoas, gaveta única,
--    liberação à funerária (com declaração de óbito e documento do responsável) ou ao IML/SVO (com a guia).
--  - elevators / elevator_maintenance / elevator_incidents: manutenção preventiva mensal e inspeção anual,
--    ocorrências (pessoa presa é urgente), parada automática e interdição pelo admin.
--  - interpreter_requests: intérprete de Libras ou idioma, com modalidade, horário, confirmação e registro.
--  Só ligasystem_app; sem DELETE.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS morgue_entries (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL REFERENCES tenants(id),
  code             text NOT NULL CHECK (code ~ '^NC-[0-9]{6}$'),
  patient_id       uuid NOT NULL,
  death_id         uuid NOT NULL,
  slot             text NOT NULL CHECK (length(slot) BETWEEN 1 AND 20),
  tags_checked     boolean NOT NULL CHECK (tags_checked),
  received_by      text NOT NULL,
  witness          text NOT NULL CHECK (length(witness) BETWEEN 3 AND 120),
  belongings_note  text CHECK (belongings_note IS NULL OR length(belongings_note) BETWEEN 3 AND 300),
  entered_at       timestamptz NOT NULL DEFAULT now(),
  status           text NOT NULL DEFAULT 'guardado' CHECK (status IN ('guardado','liberado')),
  destination      text CHECK (destination IS NULL OR destination IN ('funeraria','iml','svo')),
  funeral_home     text CHECK (funeral_home IS NULL OR length(funeral_home) BETWEEN 3 AND 120),
  released_to      text CHECK (released_to IS NULL OR length(released_to) BETWEEN 3 AND 120),
  released_relation text CHECK (released_relation IS NULL OR released_relation IN ('conjuge','filho','pai_mae','irmao','outro_familiar','responsavel_legal','agente_funerario','agente_publico')),
  released_doc     text CHECK (released_doc IS NULL OR released_doc ~ '^[0-9A-Za-z]{4}$'),
  death_cert       text CHECK (death_cert IS NULL OR death_cert ~ '^[0-9]{6,12}$'),
  official_guide   text CHECK (official_guide IS NULL OR length(official_guide) BETWEEN 3 AND 40),
  released_by      text,
  released_at      timestamptz,
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data (tenant_id, id),
  FOREIGN KEY (tenant_id, death_id) REFERENCES patient_deaths (tenant_id, id),
  CHECK ((status = 'guardado') = (released_at IS NULL) AND (status = 'guardado') = (released_by IS NULL) AND (status = 'guardado') = (destination IS NULL)),
  CHECK (destination IS DISTINCT FROM 'funeraria' OR (death_cert IS NOT NULL AND funeral_home IS NOT NULL AND released_doc IS NOT NULL)),
  CHECK (destination IS NULL OR destination = 'funeraria' OR official_guide IS NOT NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS morgue_entries_code_ux ON morgue_entries (tenant_id, code);
CREATE UNIQUE INDEX IF NOT EXISTS morgue_entries_slot_ux ON morgue_entries (tenant_id, lower(slot)) WHERE status = 'guardado';
CREATE UNIQUE INDEX IF NOT EXISTS morgue_entries_paciente_ux ON morgue_entries (patient_id) WHERE status = 'guardado';

CREATE TABLE IF NOT EXISTS elevators (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id),
  code        text NOT NULL CHECK (code ~ '^[A-Z0-9-]{2,12}$'),
  location    text NOT NULL CHECK (length(location) BETWEEN 2 AND 80),
  kind        text NOT NULL CHECK (kind IN ('social','maca','carga')),
  status      text NOT NULL DEFAULT 'operando' CHECK (status IN ('operando','parado','interditado')),
  status_note text CHECK (status_note IS NULL OR length(status_note) BETWEEN 5 AND 300),
  status_at   timestamptz NOT NULL DEFAULT now(),
  created_by  text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  CHECK (status <> 'interditado' OR status_note IS NOT NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS elevators_code_ux ON elevators (tenant_id, code);

CREATE TABLE IF NOT EXISTS elevator_maintenance (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenants(id),
  elevator_id   uuid NOT NULL REFERENCES elevators(id),
  kind          text NOT NULL CHECK (kind IN ('preventiva','corretiva','inspecao_anual')),
  done_on       date NOT NULL,
  company_id    uuid REFERENCES contractor_companies(id),
  technician    text NOT NULL CHECK (length(technician) BETWEEN 3 AND 120),
  ok            boolean NOT NULL,
  note          text CHECK (note IS NULL OR length(note) BETWEEN 5 AND 300),
  recorded_by   text NOT NULL,
  recorded_at   timestamptz NOT NULL DEFAULT now(),
  CHECK (ok OR note IS NOT NULL)
);

CREATE TABLE IF NOT EXISTS elevator_incidents (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenants(id),
  elevator_id   uuid NOT NULL REFERENCES elevators(id),
  kind          text NOT NULL CHECK (kind IN ('pessoa_presa','parado','falha_porta','desnivelamento','ruido','outro')),
  note          text CHECK (note IS NULL OR length(note) BETWEEN 3 AND 300),
  opened_by     text NOT NULL,
  opened_at     timestamptz NOT NULL DEFAULT now(),
  resolved_by   text,
  resolved_at   timestamptz,
  resolution    text CHECK (resolution IS NULL OR length(resolution) BETWEEN 5 AND 300),
  CHECK ((resolved_at IS NULL) = (resolved_by IS NULL) AND (resolved_at IS NULL) = (resolution IS NULL))
);

CREATE TABLE IF NOT EXISTS interpreter_requests (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES tenants(id),
  code            text NOT NULL CHECK (code ~ '^IT-[0-9]{6}$'),
  patient_id      uuid NOT NULL,
  language        text NOT NULL CHECK (language IN ('libras','ingles','espanhol','frances','italiano','arabe','chines','guarani','outro')),
  language_other  text CHECK (language_other IS NULL OR length(language_other) BETWEEN 3 AND 40),
  modality        text NOT NULL CHECK (modality IN ('presencial','video','telefone')),
  context         text NOT NULL CHECK (context IN ('consulta','exame','internacao','consentimento','alta','outro')),
  scheduled_for   timestamptz NOT NULL,
  location        text NOT NULL CHECK (length(location) BETWEEN 2 AND 80),
  status          text NOT NULL DEFAULT 'aberto' CHECK (status IN ('aberto','confirmado','realizado','nao_realizado','cancelado')),
  interpreter     text CHECK (interpreter IS NULL OR length(interpreter) BETWEEN 3 AND 120),
  interpreter_kind text CHECK (interpreter_kind IS NULL OR interpreter_kind IN ('profissional','equipe_bilingue','voluntario','familiar')),
  minutes         int CHECK (minutes IS NULL OR minutes BETWEEN 5 AND 480),
  closing_note    text CHECK (closing_note IS NULL OR length(closing_note) BETWEEN 3 AND 300),
  confirmed_by    text,
  closed_by       text,
  closed_at       timestamptz,
  created_by      text NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data (tenant_id, id),
  CHECK ((language = 'outro') = (language_other IS NOT NULL)),
  CHECK ((interpreter IS NULL) = (interpreter_kind IS NULL) AND (interpreter IS NULL) = (confirmed_by IS NULL)),
  CHECK (status IN ('aberto','cancelado','nao_realizado') OR interpreter IS NOT NULL),
  CHECK (context NOT IN ('consentimento','alta') OR interpreter_kind IS NULL OR interpreter_kind IN ('profissional','equipe_bilingue')),
  CHECK ((status = 'realizado') = (minutes IS NOT NULL)),
  CHECK ((status IN ('aberto','confirmado')) = (closed_at IS NULL) AND (closed_at IS NULL) = (closed_by IS NULL)),
  CHECK (status NOT IN ('nao_realizado','cancelado') OR closing_note IS NOT NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS interpreter_requests_code_ux ON interpreter_requests (tenant_id, code);

DO $$
DECLARE t text; r text;
BEGIN
  FOREACH t IN ARRAY ARRAY['morgue_entries','elevators','elevator_maintenance','elevator_incidents','interpreter_requests'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON %I TO ligasystem_app', t);
    FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('REVOKE ALL ON %I FROM %I', t, r);
      END IF;
    END LOOP;
  END LOOP;
END $$;
