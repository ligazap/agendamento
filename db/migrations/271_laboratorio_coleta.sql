-- =====================================================================================
-- 271 · Laboratório, da coleta à liberação com segurança:
--   · rejeição de amostra e recoleta (ADR-661)
--   · etiqueta de tubo e mapa de coleta (ADR-662)
--   · delta check — variação vs. resultado anterior (ADR-663)
--   · soroteca — guarda e descarte da amostra (ADR-664)
-- Tudo no fluxo existente de lab_orders/lab_results (ADR-030): pedido → coleta → resultado → liberação.
-- =====================================================================================

-- (662) tubo de coleta por analito; o conjunto de tubos de um pedido vem dos analitos dos seus exames
ALTER TABLE lab_analytes ADD COLUMN IF NOT EXISTS tube text
  CHECK (tube IS NULL OR tube IN ('soro','edta','citrato','fluoreto','heparina','urina','outro'));
-- (663) limite de variação do delta check por analito (NULL = sem delta check)
ALTER TABLE lab_analytes ADD COLUMN IF NOT EXISTS delta_limit_pct numeric(6,2)
  CHECK (delta_limit_pct IS NULL OR delta_limit_pct > 0);

-- (661) recoleta: contador de recoletas no pedido + histórico de rejeições
ALTER TABLE lab_orders ADD COLUMN IF NOT EXISTS recollection_count int NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS lab_sample_rejections (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id),
  order_id    uuid NOT NULL,
  sample_code text,
  reason      text NOT NULL CHECK (reason IN ('hemolise','coagulo','volume_insuficiente','identificacao','material_improprio','amostra_vencida','outro')),
  note        text CHECK (note IS NULL OR length(btrim(note)) BETWEEN 1 AND 300),
  rejected_by text NOT NULL,
  rejected_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, order_id) REFERENCES lab_orders(tenant_id, id)
);
CREATE INDEX IF NOT EXISTS lab_sample_rejections_order_idx ON lab_sample_rejections (tenant_id, order_id, rejected_at DESC);

-- (663) delta check nos resultados: valor anterior, variação e conferência
ALTER TABLE lab_results
  ADD COLUMN IF NOT EXISTS prev_value   numeric(12,3),
  ADD COLUMN IF NOT EXISTS prev_at      timestamptz,
  ADD COLUMN IF NOT EXISTS delta_pct    numeric(12,2),
  ADD COLUMN IF NOT EXISTS delta_alert  boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS delta_ack_by text,
  ADD COLUMN IF NOT EXISTS delta_ack_at timestamptz;

-- (664) soroteca: guarda da amostra após a liberação, com prazo e descarte
CREATE TABLE IF NOT EXISTS lab_sample_storage (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES tenants(id),
  order_id       uuid NOT NULL,
  sample_code    text NOT NULL,
  location       text NOT NULL CHECK (length(btrim(location)) BETWEEN 1 AND 60),
  stored_by      text NOT NULL,
  stored_at      timestamptz NOT NULL DEFAULT now(),
  expires_at     timestamptz NOT NULL,
  discarded_by   text,
  discarded_at   timestamptz,
  discard_reason text CHECK (discard_reason IS NULL OR length(btrim(discard_reason)) BETWEEN 1 AND 300),
  UNIQUE (tenant_id, id),
  CHECK ((discarded_at IS NULL) = (discarded_by IS NULL)),
  CHECK (discarded_at IS NULL OR discard_reason IS NOT NULL),
  FOREIGN KEY (tenant_id, order_id) REFERENCES lab_orders(tenant_id, id)
);
-- uma guarda ativa (não descartada) por pedido
CREATE UNIQUE INDEX IF NOT EXISTS lab_sample_storage_ativa_uq ON lab_sample_storage (tenant_id, order_id) WHERE discarded_at IS NULL;
CREATE INDEX IF NOT EXISTS lab_sample_storage_venc_idx ON lab_sample_storage (tenant_id, expires_at) WHERE discarded_at IS NULL;

-- tubos padrão do catálogo padrão (ADR-662): só onde ainda está nulo
UPDATE lab_analytes SET tube = CASE
    WHEN exam_code = 'HEMOGRAMA'    THEN 'edta'
    WHEN exam_code = 'COAGULOGRAMA' THEN 'citrato'
    WHEN exam_code = 'GLICEMIA'     THEN 'fluoreto'
    ELSE 'soro' END
  WHERE tube IS NULL;
-- delta check padrão em analitos sensíveis (ADR-663)
UPDATE lab_analytes SET delta_limit_pct = 50 WHERE code IN ('CREAT','K','NA','HB','PLAQ','LEUC') AND delta_limit_pct IS NULL;

-- RLS, política e grants das tabelas novas (sem DELETE no app; sem anon/authenticated; worker só se precisar)
DO $$ DECLARE t text; r text;
BEGIN
  FOREACH t IN ARRAY ARRAY['lab_sample_rejections','lab_sample_storage'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    END IF;
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON %I TO ligasystem_app', t);
    FOREACH r IN ARRAY ARRAY['anon','authenticated'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('REVOKE ALL ON %I FROM %I', t, r);
      END IF;
    END LOOP;
  END LOOP;
END $$;
