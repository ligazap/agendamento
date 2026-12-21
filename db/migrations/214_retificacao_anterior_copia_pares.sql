-- =====================================================================================
-- 214 · Retificação de laudo (ADR-276), exame anterior (ADR-277), cópia de imagens (ADR-278)
-- e revisão por pares (ADR-279)
--  - report_amendments: correção do laudo liberado (só inserção).
--  - prior_exam_requests e image_copy_requests: pendências fechadas uma vez (fechamento_unico).
--  - peer_review_settings e peer_reviews: amostra, meta e a nota da revisão (só inserção).
--  Exame anterior pendente trava o início e a liberação do laudo (laudos.ts).
--  Só ligasystem_app; sem DELETE.
-- =====================================================================================
CREATE OR REPLACE FUNCTION fechamento_unico() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF OLD.closed_status IS NOT NULL
     OR (to_jsonb(NEW) - ARRAY['closed_status','closed_detail','closed_by','closed_at'])
        <> (to_jsonb(OLD) - ARRAY['closed_status','closed_detail','closed_by','closed_at']) THEN
    RAISE EXCEPTION 'pendência: só o fechamento muda, uma vez' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

CREATE TABLE IF NOT EXISTS report_amendments (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  appointment_id     uuid NOT NULL,
  professional_id    uuid NOT NULL,
  category           text NOT NULL CHECK (category IN ('lateralidade','medida','achado_omitido','achado_incorreto','digitacao','dados_paciente','outro')),
  description        text NOT NULL CHECK (length(btrim(description)) BETWEEN 10 AND 1000),
  significant        boolean NOT NULL,
  notified_to        text CHECK (notified_to IS NULL OR length(btrim(notified_to)) BETWEEN 3 AND 200),
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CHECK (NOT significant OR notified_to IS NOT NULL),
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointments(tenant_id, id),
  FOREIGN KEY (tenant_id, professional_id) REFERENCES professionals(tenant_id, id)
);
CREATE INDEX IF NOT EXISTS report_amendments_ix ON report_amendments (tenant_id, appointment_id, created_at);

CREATE TABLE IF NOT EXISTS prior_exam_requests (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  appointment_id     uuid NOT NULL,
  description        text NOT NULL CHECK (length(btrim(description)) BETWEEN 5 AND 300),
  due_on             date NOT NULL,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  closed_status      text CHECK (closed_status IN ('recebido','dispensado')),
  closed_detail      text CHECK (closed_detail IS NULL OR length(btrim(closed_detail)) BETWEEN 3 AND 300),
  closed_by          text,
  closed_at          timestamptz,
  UNIQUE (tenant_id, id),
  CHECK ((closed_status IS NULL) = (closed_at IS NULL)),
  CHECK (closed_status IS DISTINCT FROM 'dispensado' OR closed_detail IS NOT NULL),
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointments(tenant_id, id)
);
CREATE UNIQUE INDEX IF NOT EXISTS prior_exam_requests_ux ON prior_exam_requests (tenant_id, appointment_id) WHERE closed_status IS NULL;

CREATE TABLE IF NOT EXISTS image_copy_requests (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  appointment_id     uuid NOT NULL,
  media              text NOT NULL CHECK (media IN ('cd','pendrive','link')),
  requester          text NOT NULL CHECK (length(btrim(requester)) BETWEEN 3 AND 120),
  fee                numeric(10,2) NOT NULL DEFAULT 0 CHECK (fee >= 0 AND fee <= 1000),
  due_on             date NOT NULL,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  closed_status      text CHECK (closed_status IN ('entregue','cancelado')),
  closed_detail      text CHECK (closed_detail IS NULL OR length(btrim(closed_detail)) BETWEEN 3 AND 300),
  closed_by          text,
  closed_at          timestamptz,
  UNIQUE (tenant_id, id),
  CHECK ((closed_status IS NULL) = (closed_at IS NULL)),
  CHECK (closed_status IS NULL OR closed_detail IS NOT NULL),
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointments(tenant_id, id)
);
CREATE INDEX IF NOT EXISTS image_copy_requests_ix ON image_copy_requests (tenant_id, created_at DESC);

CREATE TABLE IF NOT EXISTS peer_review_settings (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  sample_percent     smallint NOT NULL CHECK (sample_percent BETWEEN 1 AND 20),
  target_percent     numeric(4,1) NOT NULL CHECK (target_percent BETWEEN 0.5 AND 30),
  active             boolean NOT NULL DEFAULT true,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  deactivated_by     text,
  deactivated_at     timestamptz,
  UNIQUE (tenant_id, id),
  CHECK (active = (deactivated_at IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS peer_review_settings_uma_ativa ON peer_review_settings (tenant_id) WHERE active;

CREATE TABLE IF NOT EXISTS peer_reviews (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  appointment_id     uuid NOT NULL,
  reviewer_id        uuid NOT NULL,
  reported_by_id     uuid NOT NULL,
  score              smallint NOT NULL CHECK (score BETWEEN 1 AND 3),
  comment            text CHECK (comment IS NULL OR length(btrim(comment)) BETWEEN 5 AND 1000),
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, appointment_id),
  CHECK (reviewer_id <> reported_by_id),
  CHECK (score = 1 OR comment IS NOT NULL),
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointments(tenant_id, id),
  FOREIGN KEY (tenant_id, reviewer_id) REFERENCES professionals(tenant_id, id),
  FOREIGN KEY (tenant_id, reported_by_id) REFERENCES professionals(tenant_id, id)
);

DROP TRIGGER IF EXISTS report_amendments_guarda ON report_amendments;
CREATE TRIGGER report_amendments_guarda BEFORE UPDATE ON report_amendments FOR EACH ROW EXECUTE FUNCTION so_insercao();
DROP TRIGGER IF EXISTS prior_exam_requests_guarda ON prior_exam_requests;
CREATE TRIGGER prior_exam_requests_guarda BEFORE UPDATE ON prior_exam_requests FOR EACH ROW EXECUTE FUNCTION fechamento_unico();
DROP TRIGGER IF EXISTS image_copy_requests_guarda ON image_copy_requests;
CREATE TRIGGER image_copy_requests_guarda BEFORE UPDATE ON image_copy_requests FOR EACH ROW EXECUTE FUNCTION fechamento_unico();
DROP TRIGGER IF EXISTS peer_review_settings_guarda ON peer_review_settings;
CREATE TRIGGER peer_review_settings_guarda BEFORE UPDATE ON peer_review_settings FOR EACH ROW EXECUTE FUNCTION regra_so_desativa();
DROP TRIGGER IF EXISTS peer_reviews_guarda ON peer_reviews;
CREATE TRIGGER peer_reviews_guarda BEFORE UPDATE ON peer_reviews FOR EACH ROW EXECUTE FUNCTION so_insercao();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['report_amendments', 'prior_exam_requests', 'image_copy_requests', 'peer_review_settings', 'peer_reviews'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON %I TO ligasystem_app', t);
  END LOOP;
END $$;
DO $$
DECLARE r text; t text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      FOREACH t IN ARRAY ARRAY['report_amendments', 'prior_exam_requests', 'image_copy_requests', 'peer_review_settings', 'peer_reviews'] LOOP
        EXECUTE format('REVOKE ALL ON %I FROM %I', t, r);
      END LOOP;
    END IF;
  END LOOP;
END $$;
