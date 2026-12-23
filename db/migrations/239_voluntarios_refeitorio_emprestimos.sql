-- =====================================================================================
-- 239 · Voluntariado, refeitório da equipe e empréstimo de itens (ADR-470 a ADR-479)
--  - volunteers / volunteer_shifts / volunteer_signups: voluntários com termo de adesão (Lei 9.608/98) válido por até
--    1 ano, turnos com vagas, inscrição sem choque de horário, presença com entrada e saída e horas.
--  - staff_meals: refeição da equipe pelo crachá (uma por refeição por dia) ou avulsa autorizada (terceiro, visitante).
--  - loan_items / item_loans: itens emprestados a pacientes e acompanhantes (cadeira de rodas, andador, cobertor...),
--    um empréstimo aberto por item, prazo e devolução com o estado do item.
--  Só ligasystem_app; sem DELETE.
-- =====================================================================================
CREATE TABLE IF NOT EXISTS volunteers (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES tenants(id),
  name           text NOT NULL CHECK (length(name) BETWEEN 3 AND 120),
  areas          text[] NOT NULL CHECK (cardinality(areas) BETWEEN 1 AND 7 AND areas <@ ARRAY['acolhimento','recreacao','leitura','capelania','beleza_autoestima','artesanato','apoio_familia']),
  term_signed_on date NOT NULL,
  term_valid_until date NOT NULL,
  active         boolean NOT NULL DEFAULT true,
  inactive_reason text,
  created_by     text NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  CHECK (term_valid_until > term_signed_on AND term_valid_until <= term_signed_on + 366),
  CHECK (active = (inactive_reason IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS volunteers_nome_ux ON volunteers (tenant_id, lower(name)) WHERE active;

CREATE TABLE IF NOT EXISTS volunteer_shifts (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id),
  area        text NOT NULL CHECK (area IN ('acolhimento','recreacao','leitura','capelania','beleza_autoestima','artesanato','apoio_familia')),
  place       text NOT NULL CHECK (length(place) BETWEEN 2 AND 80),
  shift_on    date NOT NULL,
  starts_at   time NOT NULL,
  ends_at     time NOT NULL,
  slots       int NOT NULL CHECK (slots BETWEEN 1 AND 20),
  cancelled   boolean NOT NULL DEFAULT false,
  created_by  text NOT NULL,
  CHECK (ends_at > starts_at AND ends_at - starts_at <= interval '8 hours')
);

CREATE TABLE IF NOT EXISTS volunteer_signups (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenants(id),
  shift_id      uuid NOT NULL REFERENCES volunteer_shifts(id),
  volunteer_id  uuid NOT NULL REFERENCES volunteers(id),
  status        text NOT NULL DEFAULT 'inscrito' CHECK (status IN ('inscrito','presente','concluido','falta','cancelado')),
  check_in      timestamptz,
  check_out     timestamptz,
  signed_by     text NOT NULL,
  updated_by    text,
  CHECK ((status IN ('presente','concluido')) = (check_in IS NOT NULL) AND (status = 'concluido') = (check_out IS NOT NULL) AND (check_out IS NULL OR check_out > check_in))
);
CREATE UNIQUE INDEX IF NOT EXISTS volunteer_signups_ux ON volunteer_signups (shift_id, volunteer_id) WHERE status <> 'cancelado';

CREATE TABLE IF NOT EXISTS staff_meals (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenants(id),
  served_on     date NOT NULL,
  meal          text NOT NULL CHECK (meal IN ('cafe','almoco','jantar','ceia')),
  badge_id      uuid REFERENCES staff_badges(id),
  person        text NOT NULL CHECK (length(person) BETWEEN 3 AND 120),
  sector        text NOT NULL CHECK (length(sector) BETWEEN 2 AND 80),
  guest_reason  text CHECK (guest_reason IS NULL OR length(guest_reason) BETWEEN 5 AND 200),
  late_reason   text CHECK (late_reason IS NULL OR length(late_reason) BETWEEN 5 AND 200),
  registered_by text NOT NULL,
  registered_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((badge_id IS NULL) = (guest_reason IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS staff_meals_cracha_ux ON staff_meals (badge_id, served_on, meal) WHERE badge_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS staff_meals_dia_ix ON staff_meals (tenant_id, served_on);

CREATE TABLE IF NOT EXISTS loan_items (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id),
  code        text NOT NULL CHECK (code ~ '^[A-Z0-9-]{2,12}$'),
  kind        text NOT NULL CHECK (kind IN ('cadeira_rodas','andador','muleta','cobertor','travesseiro','carregador','cadeira_acompanhante','outro')),
  description text CHECK (description IS NULL OR length(description) <= 120),
  status      text NOT NULL DEFAULT 'disponivel' CHECK (status IN ('disponivel','manutencao','inativo')),
  status_note text,
  updated_by  text NOT NULL,
  UNIQUE (tenant_id, code)
);

CREATE TABLE IF NOT EXISTS item_loans (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenants(id),
  item_id       uuid NOT NULL REFERENCES loan_items(id),
  borrower      text NOT NULL CHECK (length(borrower) BETWEEN 3 AND 120),
  relation      text NOT NULL CHECK (relation IN ('paciente','acompanhante','visitante')),
  doc_last4     text NOT NULL CHECK (doc_last4 ~ '^[0-9A-Za-z]{4}$'),
  location      text NOT NULL CHECK (length(location) BETWEEN 2 AND 80),
  due_at        timestamptz NOT NULL,
  lent_by       text NOT NULL,
  lent_at       timestamptz NOT NULL DEFAULT now(),
  returned_at   timestamptz,
  returned_reg_by text,
  condition     text CHECK (condition IS NULL OR condition IN ('ok','danificado','nao_devolvido')),
  return_note   text CHECK (return_note IS NULL OR length(return_note) BETWEEN 5 AND 300),
  CHECK (due_at > lent_at AND due_at <= lent_at + interval '30 days'),
  CHECK ((returned_at IS NULL) = (condition IS NULL) AND (returned_at IS NULL) = (returned_reg_by IS NULL)),
  CHECK (condition IS NULL OR condition = 'ok' OR return_note IS NOT NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS item_loans_aberto_ux ON item_loans (item_id) WHERE returned_at IS NULL;

DO $$
DECLARE t text; r text;
BEGIN
  FOREACH t IN ARRAY ARRAY['volunteers','volunteer_shifts','volunteer_signups','staff_meals','loan_items','item_loans'] LOOP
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
