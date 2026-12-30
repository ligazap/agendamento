-- Tabela de Valores (ADR-728): várias tabelas de preço com vigência, exceção por unidade, itens avulsos, porte cirúrgico e regras.
CREATE TABLE price_tables (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenants(id),
  name         text NOT NULL CHECK (length(btrim(name)) BETWEEN 2 AND 60),
  description  text CHECK (length(description) <= 300),
  is_default   boolean NOT NULL DEFAULT false,
  -- item sem preço próprio: preço da tabela padrão com este percentual (ex.: -30)
  base_percent numeric(6,2) NOT NULL DEFAULT 0 CHECK (base_percent BETWEEN -100 AND 500),
  active       boolean NOT NULL DEFAULT true,
  created_by   text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_by   text,
  updated_at   timestamptz,
  UNIQUE (tenant_id, id),
  CHECK (NOT is_default OR (active AND base_percent = 0))
);
CREATE UNIQUE INDEX price_tables_nome_uq ON price_tables (tenant_id, lower(btrim(name)));
CREATE UNIQUE INDEX price_tables_padrao_uq ON price_tables (tenant_id) WHERE is_default;

-- o que se cobra e não é procedimento da agenda: taxas, diárias, materiais, honorários e portes
CREATE TABLE price_items (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenants(id),
  code       text NOT NULL CHECK (length(btrim(code)) BETWEEN 1 AND 40),
  name       text NOT NULL CHECK (length(btrim(name)) BETWEEN 2 AND 200),
  category   text NOT NULL CHECK (category IN ('taxa', 'diaria', 'material', 'medicamento', 'honorario', 'porte_cirurgico', 'porte_anestesico', 'outro')),
  unit       text CHECK (length(unit) <= 30),
  cost       numeric(12,2) CHECK (cost >= 0),
  active     boolean NOT NULL DEFAULT true,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by text,
  updated_at timestamptz,
  UNIQUE (tenant_id, id)
);
-- o mesmo porte ("3A") pode existir como cirúrgico e como anestésico
CREATE UNIQUE INDEX price_items_codigo_uq ON price_items (tenant_id, lower(btrim(code)), (CASE WHEN category IN ('porte_cirurgico', 'porte_anestesico') THEN category ELSE 'item' END));

-- custo do procedimento e, na cirurgia, os portes e a equipe
CREATE TABLE procedure_pricing (
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  procedure_id       uuid NOT NULL,
  cost               numeric(12,2) CHECK (cost >= 0),
  surgical_item_id   uuid,
  anesthetic_item_id uuid,
  assistants         int NOT NULL DEFAULT 0 CHECK (assistants BETWEEN 0 AND 4),
  updated_by         text NOT NULL,
  updated_at         timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, procedure_id),
  FOREIGN KEY (tenant_id, procedure_id) REFERENCES procedures(tenant_id, id),
  FOREIGN KEY (tenant_id, surgical_item_id) REFERENCES price_items(tenant_id, id),
  FOREIGN KEY (tenant_id, anesthetic_item_id) REFERENCES price_items(tenant_id, id)
);

-- cada reajuste em lote e cada planilha importada
CREATE TABLE price_batches (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenants(id),
  table_id     uuid NOT NULL,
  kind         text NOT NULL CHECK (kind IN ('reajuste', 'planilha')),
  description  text NOT NULL,
  valid_from   date NOT NULL,
  items        int NOT NULL,
  created_by   text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  cancelled_at timestamptz,
  cancelled_by text,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, table_id) REFERENCES price_tables(tenant_id, id)
);

-- preço não se altera: troca-se por outro. O histórico inteiro fica.
CREATE TABLE prices (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenants(id),
  table_id     uuid NOT NULL,
  procedure_id uuid,
  item_id      uuid,
  package_id   uuid,
  branch_id    uuid,                       -- vazio = todas as unidades
  price        numeric(12,2) NOT NULL CHECK (price > 0),
  valid_from   date NOT NULL,
  valid_until  date,
  batch_id     uuid,
  created_by   text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  cancelled_at timestamptz,
  cancelled_by text,
  CHECK (num_nonnulls(procedure_id, item_id, package_id) = 1),
  CHECK (valid_until >= valid_from),
  CHECK ((cancelled_at IS NULL) = (cancelled_by IS NULL)),
  FOREIGN KEY (tenant_id, table_id) REFERENCES price_tables(tenant_id, id),
  FOREIGN KEY (tenant_id, procedure_id) REFERENCES procedures(tenant_id, id),
  FOREIGN KEY (tenant_id, item_id) REFERENCES price_items(tenant_id, id),
  FOREIGN KEY (package_id) REFERENCES checkup_packages(id),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branches(tenant_id, id),
  FOREIGN KEY (tenant_id, batch_id) REFERENCES price_batches(tenant_id, id)
);
CREATE UNIQUE INDEX prices_vigencia_uq ON prices (tenant_id, table_id, procedure_id, item_id, package_id, branch_id, valid_from) NULLS NOT DISTINCT WHERE cancelled_at IS NULL;
CREATE INDEX prices_procedimento_idx ON prices (procedure_id, table_id, valid_from DESC) WHERE cancelled_at IS NULL AND procedure_id IS NOT NULL;
CREATE INDEX prices_item_idx ON prices (item_id, table_id, valid_from DESC) WHERE cancelled_at IS NULL AND item_id IS NOT NULL;
CREATE INDEX prices_pacote_idx ON prices (package_id, table_id, valid_from DESC) WHERE cancelled_at IS NULL AND package_id IS NOT NULL;
CREATE INDEX prices_lote_idx ON prices (tenant_id, batch_id) WHERE batch_id IS NOT NULL;
CREATE INDEX prices_unidade_idx ON prices (tenant_id, branch_id) WHERE branch_id IS NOT NULL;

-- horário especial, percentuais dos auxiliares e desconto máximo por perfil. Sem linha, valem os padrões do código.
CREATE TABLE price_settings (
  tenant_id     uuid PRIMARY KEY REFERENCES tenants(id),
  special_pct   numeric(5,2) NOT NULL DEFAULT 0 CHECK (special_pct BETWEEN 0 AND 300),
  night_start   time NOT NULL DEFAULT '19:00',
  night_end     time NOT NULL DEFAULT '07:00',
  saturday      boolean NOT NULL DEFAULT false,
  sunday        boolean NOT NULL DEFAULT true,
  holidays      boolean NOT NULL DEFAULT true,
  special_types text[] NOT NULL DEFAULT '{cirurgia}' CHECK (special_types <@ ARRAY['consulta', 'exame', 'cirurgia', 'medicacao']),
  assist_pcts   numeric(5,2)[] NOT NULL DEFAULT '{30,20,20,20}' CHECK (cardinality(assist_pcts) = 4 AND 0 <= ALL (assist_pcts) AND 100 >= ALL (assist_pcts)),
  discount_max  jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(discount_max) = 'object'),
  updated_by    text NOT NULL,
  updated_at    timestamptz NOT NULL DEFAULT now()
);

DO $$
DECLARE t text; r text;
BEGIN
  FOREACH t IN ARRAY ARRAY['price_tables', 'price_items', 'procedure_pricing', 'price_batches', 'prices', 'price_settings'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN EXECUTE format('REVOKE ALL ON %I FROM %I', t, r); END IF;
    END LOOP;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON price_tables, price_items, procedure_pricing, price_settings TO ligasystem_app;
GRANT SELECT, INSERT ON price_batches, prices TO ligasystem_app;
GRANT UPDATE (cancelled_at, cancelled_by) ON price_batches, prices TO ligasystem_app;

-- tabela do paciente e o que valeu em cada conta
ALTER TABLE patients_data ADD COLUMN price_table_id uuid, ADD CONSTRAINT patients_price_table_fk FOREIGN KEY (tenant_id, price_table_id) REFERENCES price_tables(tenant_id, id);
CREATE INDEX patients_price_table_idx ON patients_data (tenant_id, price_table_id) WHERE price_table_id IS NOT NULL;
ALTER TABLE financial_records ADD COLUMN price_table_id uuid, ADD COLUMN list_price numeric(12,2),
  ADD CONSTRAINT financial_records_price_table_fk FOREIGN KEY (tenant_id, price_table_id) REFERENCES price_tables(tenant_id, id);
CREATE INDEX financial_records_price_table_idx ON financial_records (tenant_id, price_table_id) WHERE price_table_id IS NOT NULL;

-- ---- a tabela "Particular" nasce com os preços que já existem
INSERT INTO price_tables (tenant_id, name, is_default, created_by) SELECT id, 'Particular', true, 'sistema' FROM tenants;
INSERT INTO prices (tenant_id, table_id, procedure_id, price, valid_from, created_by)
  SELECT p.tenant_id, t.id, p.id, p.price_particular, '2000-01-01', 'sistema' FROM procedures p JOIN price_tables t ON t.tenant_id = p.tenant_id AND t.is_default WHERE p.price_particular > 0;
INSERT INTO prices (tenant_id, table_id, package_id, price, valid_from, created_by)
  SELECT p.tenant_id, t.id, p.id, p.price, '2000-01-01', 'sistema' FROM checkup_packages p JOIN price_tables t ON t.tenant_id = p.tenant_id AND t.is_default WHERE p.price > 0;

CREATE FUNCTION tenants_tabela_particular() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  INSERT INTO price_tables (tenant_id, name, is_default, created_by) VALUES (NEW.id, 'Particular', true, 'sistema');
  RETURN NULL;
END $$;
CREATE TRIGGER tenants_tabela_particular AFTER INSERT ON tenants FOR EACH ROW EXECUTE FUNCTION tenants_tabela_particular();

-- preço que chega pelo cadastro (importação do hospital, pacote de check-up) entra na tabela Particular, a partir de hoje
CREATE FUNCTION preco_do_cadastro() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE t uuid; v numeric; pr uuid; pk uuid; d date;
BEGIN
  IF TG_TABLE_NAME = 'procedures' THEN v := NEW.price_particular; pr := NEW.id; ELSE v := NEW.price; pk := NEW.id; END IF;
  IF v IS NULL OR v <= 0 THEN RETURN NULL; END IF;
  SELECT id INTO t FROM price_tables WHERE tenant_id = NEW.tenant_id AND is_default;
  IF t IS NULL THEN RETURN NULL; END IF;
  IF TG_OP = 'INSERT' THEN d := '2000-01-01';
  ELSE SELECT (now() AT TIME ZONE timezone)::date INTO d FROM tenants WHERE id = NEW.tenant_id; END IF;
  UPDATE prices SET cancelled_at = now(), cancelled_by = 'cadastro' WHERE table_id = t AND procedure_id IS NOT DISTINCT FROM pr AND package_id IS NOT DISTINCT FROM pk
     AND item_id IS NULL AND branch_id IS NULL AND valid_from = d AND cancelled_at IS NULL;
  INSERT INTO prices (tenant_id, table_id, procedure_id, package_id, price, valid_from, created_by) VALUES (NEW.tenant_id, t, pr, pk, v, d, 'cadastro');
  RETURN NULL;
END $$;
CREATE TRIGGER procedures_preco_ins AFTER INSERT ON procedures FOR EACH ROW EXECUTE FUNCTION preco_do_cadastro();
CREATE TRIGGER procedures_preco_upd AFTER UPDATE OF price_particular ON procedures FOR EACH ROW WHEN (NEW.price_particular IS DISTINCT FROM OLD.price_particular) EXECUTE FUNCTION preco_do_cadastro();
CREATE TRIGGER checkup_preco_ins AFTER INSERT ON checkup_packages FOR EACH ROW EXECUTE FUNCTION preco_do_cadastro();
CREATE TRIGGER checkup_preco_upd AFTER UPDATE OF price ON checkup_packages FOR EACH ROW EXECUTE FUNCTION preco_do_cadastro();

-- ---- a regra do preço, num lugar só.
-- Ordem: preço próprio em vigor (o da unidade antes do geral); cirurgia pelo porte; tabela padrão com o percentual da tabela.
-- Na tabela padrão, preço vencido sem outro no lugar continua valendo, marcado como vencido: a conta nunca sai de graça por esquecimento.
CREATE FUNCTION preco_de(p_proc uuid, p_item uuid, p_pacote uuid, p_dia date, p_unidade uuid, p_tabela uuid,
  OUT preco numeric, OUT origem text, OUT preco_id uuid, OUT desde date, OUT ate date) LANGUAGE plpgsql STABLE SET search_path = public, pg_temp AS $$
DECLARE padrao boolean; pct numeric; u record; g record; cir numeric; ane numeric;
BEGIN
  IF p_tabela IS NULL THEN SELECT id, true, 0 INTO p_tabela, padrao, pct FROM price_tables WHERE is_default AND tenant_id = current_tenant();
  ELSE SELECT is_default, base_percent INTO padrao, pct FROM price_tables WHERE id = p_tabela; END IF;
  SELECT x.id, x.price, x.valid_from, x.valid_until, (x.valid_until IS NULL OR x.valid_until >= p_dia) AS vale INTO u FROM prices x
   WHERE x.table_id = p_tabela AND x.cancelled_at IS NULL AND x.valid_from <= p_dia AND (x.branch_id IS NULL OR x.branch_id = p_unidade)
     AND ((p_proc IS NOT NULL AND x.procedure_id = p_proc) OR (p_item IS NOT NULL AND x.item_id = p_item) OR (p_pacote IS NOT NULL AND x.package_id = p_pacote))
   ORDER BY (x.valid_until IS NULL OR x.valid_until >= p_dia) DESC, (x.branch_id IS NOT NULL) DESC, x.valid_from DESC LIMIT 1;
  IF u.id IS NOT NULL AND u.vale THEN preco := u.price; origem := 'proprio'; preco_id := u.id; desde := u.valid_from; ate := u.valid_until; RETURN; END IF;
  IF p_proc IS NOT NULL THEN
    SELECT pp.surgical_item_id, pp.anesthetic_item_id, (SELECT coalesce(array_agg(a.v), '{}') FROM unnest(coalesce((SELECT s.assist_pcts FROM price_settings s WHERE s.tenant_id = pp.tenant_id), '{30,20,20,20}')) WITH ORDINALITY AS a(v, n) WHERE a.n <= pp.assistants) AS aux
      INTO g FROM procedure_pricing pp WHERE pp.procedure_id = p_proc AND pp.surgical_item_id IS NOT NULL;
    IF g.surgical_item_id IS NOT NULL THEN
      SELECT x.preco INTO cir FROM preco_de(NULL, g.surgical_item_id, NULL, p_dia, p_unidade, p_tabela) x;
      IF g.anesthetic_item_id IS NOT NULL THEN SELECT x.preco INTO ane FROM preco_de(NULL, g.anesthetic_item_id, NULL, p_dia, p_unidade, p_tabela) x; ELSE ane := 0; END IF;
      IF cir > 0 AND ane IS NOT NULL THEN
        preco := cir + (SELECT coalesce(sum(round(cir * v / 100, 2)), 0) FROM unnest(g.aux) v) + ane; origem := 'porte'; RETURN;
      END IF;
    END IF;
  END IF;
  IF NOT coalesce(padrao, true) THEN
    SELECT round(x.preco * (1 + pct / 100), 2), x.desde, x.ate INTO preco, desde, ate FROM preco_de(p_proc, p_item, p_pacote, p_dia, p_unidade, NULL) x;
    IF preco IS NOT NULL THEN origem := 'padrao'; END IF;
    RETURN;
  END IF;
  IF u.id IS NOT NULL THEN preco := u.price; origem := 'vencido'; preco_id := u.id; desde := u.valid_from; ate := u.valid_until; RETURN; END IF;
END $$;
-- só o número, para as consultas que precisam do preço particular do procedimento (0 = sem preço)
CREATE FUNCTION preco_particular(p_proc uuid, p_dia date DEFAULT NULL, p_unidade uuid DEFAULT NULL) RETURNS numeric LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT coalesce((SELECT x.preco FROM preco_de(p_proc, NULL, NULL, coalesce(p_dia, (now() AT TIME ZONE (SELECT timezone FROM tenants WHERE id = current_tenant()))::date), p_unidade, NULL) x), 0)
$$;

REVOKE ALL ON FUNCTION tenants_tabela_particular(), preco_do_cadastro(), preco_de(uuid, uuid, uuid, date, uuid, uuid), preco_particular(uuid, date, uuid), free_bed(bed_kind, timestamptz, int) FROM PUBLIC;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON FUNCTION tenants_tabela_particular(), preco_do_cadastro(), preco_de(uuid, uuid, uuid, date, uuid, uuid), preco_particular(uuid, date, uuid), free_bed(bed_kind, timestamptz, int) FROM %I', r);
    END IF;
  END LOOP;
END $$;
GRANT EXECUTE ON FUNCTION preco_de(uuid, uuid, uuid, date, uuid, uuid), preco_particular(uuid, date, uuid), free_bed(bed_kind, timestamptz, int) TO ligasystem_app;
