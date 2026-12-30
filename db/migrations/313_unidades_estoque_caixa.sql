-- Unidades, etapa 2 (ADR-729): estoque, livro de controlados, compras, contagem, caixa e lote TISS de cada unidade,
-- com transferência de estoque entre elas. Com uma unidade só, nada muda: tudo é da principal.
ALTER TYPE movement_type ADD VALUE IF NOT EXISTS 'envio';
ALTER TYPE movement_type ADD VALUE IF NOT EXISTS 'recebimento';

-- ---- quem pode mexer em qual unidade (vazio = todas)
CREATE FUNCTION branch_allowed(p_branch uuid) RETURNS boolean LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT coalesce(current_setting('app.branch_allowed', true), '') = '' OR p_branch::text = ANY (string_to_array(current_setting('app.branch_allowed', true), ','))
$$;
-- a unidade escolhida na tela, se for uma só; senão, a principal
CREATE FUNCTION unidade_atual(p_tenant uuid) RETURNS uuid LANGUAGE plpgsql STABLE SET search_path = public, pg_temp AS $$
DECLARE s text := coalesce(current_setting('app.branch_scope', true), ''); r uuid;
BEGIN
  IF s ~ '^[0-9a-f-]{36}$' THEN SELECT id INTO r FROM branches WHERE id = s::uuid AND tenant_id = p_tenant; END IF;
  IF r IS NULL THEN SELECT id INTO r FROM branches WHERE tenant_id = p_tenant AND is_main; END IF;
  RETURN r;
END $$;

-- ---- a coluna da unidade: o que já existe é da principal
ALTER TABLE inventory_lots ADD COLUMN branch_id uuid;
ALTER TABLE inventory_movements ADD COLUMN branch_id uuid;
ALTER TABLE inventory_counts ADD COLUMN branch_id uuid;
ALTER TABLE purchase_orders ADD COLUMN branch_id uuid;
ALTER TABLE vial_openings ADD COLUMN branch_id uuid;
ALTER TABLE cash_registers ADD COLUMN branch_id uuid;
ALTER TABLE controlled_ledger ADD COLUMN branch_id uuid;
ALTER TABLE tiss_batches ADD COLUMN branch_id uuid;
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['inventory_lots', 'inventory_movements', 'inventory_counts', 'purchase_orders', 'vial_openings', 'cash_registers', 'controlled_ledger', 'tiss_batches'] LOOP
    EXECUTE format('ALTER TABLE %I DISABLE TRIGGER USER', t);   -- só a coluna nova: sem mexer em saldo, livro nem "atualizado em"
    EXECUTE format('UPDATE %I x SET branch_id = b.id FROM branches b WHERE b.tenant_id = x.tenant_id AND b.is_main', t);
    EXECUTE format('ALTER TABLE %I ENABLE TRIGGER USER', t);
    EXECUTE format('ALTER TABLE %I ALTER COLUMN branch_id SET NOT NULL, ADD CONSTRAINT %I FOREIGN KEY (tenant_id, branch_id) REFERENCES branches(tenant_id, id)', t, t || '_branch_fk');
  END LOOP;
END $$;
DROP INDEX inventory_lots_item_lote_validade;
CREATE UNIQUE INDEX inventory_lots_item_lote_validade ON inventory_lots (tenant_id, inventory_item_id, branch_id, lot, expires_on) NULLS NOT DISTINCT;
DROP INDEX inventory_counts_aberta_uq;
CREATE UNIQUE INDEX inventory_counts_aberta_uq ON inventory_counts (tenant_id, branch_id, coalesce(category, '')) WHERE status = 'aberta';
ALTER TABLE controlled_ledger DROP CONSTRAINT controlled_ledger_tenant_id_inventory_item_id_seq_key;
ALTER TABLE controlled_ledger ADD CONSTRAINT controlled_ledger_livro_seq_key UNIQUE (tenant_id, inventory_item_id, branch_id, seq);
CREATE INDEX inventory_movements_branch_idx ON inventory_movements (tenant_id, branch_id, created_at);
CREATE INDEX purchase_orders_branch_idx ON purchase_orders (tenant_id, branch_id);
CREATE INDEX vial_openings_branch_idx ON vial_openings (tenant_id, branch_id);
CREATE INDEX cash_registers_branch_idx ON cash_registers (tenant_id, branch_id);
CREATE INDEX tiss_batches_branch_idx ON tiss_batches (tenant_id, branch_id);
CREATE INDEX inventory_reservations_abertas_idx ON inventory_reservations (tenant_id, inventory_item_id) WHERE status = 'reservada';

CREATE TRIGGER inventory_counts_unidade_padrao BEFORE INSERT ON inventory_counts FOR EACH ROW EXECUTE FUNCTION unidade_padrao();
CREATE TRIGGER purchase_orders_unidade_padrao BEFORE INSERT ON purchase_orders FOR EACH ROW EXECUTE FUNCTION unidade_padrao();
CREATE TRIGGER vial_openings_unidade_padrao BEFORE INSERT ON vial_openings FOR EACH ROW EXECUTE FUNCTION unidade_padrao();
CREATE TRIGGER cash_registers_unidade_padrao BEFORE INSERT ON cash_registers FOR EACH ROW EXECUTE FUNCTION unidade_padrao();
CREATE TRIGGER tiss_batches_unidade_padrao BEFORE INSERT ON tiss_batches FOR EACH ROW EXECUTE FUNCTION unidade_padrao();

-- lote: nasce numa unidade e não muda de unidade (para isso existe a transferência); quem não tem acesso a ela não mexe no saldo
CREATE FUNCTION inventory_lots_unidade() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN NEW.branch_id := coalesce(NEW.branch_id, unidade_atual(NEW.tenant_id));
  ELSE NEW.branch_id := OLD.branch_id; END IF;
  IF NOT branch_allowed(NEW.branch_id) THEN RAISE EXCEPTION 'estoque de outra unidade' USING ERRCODE = 'BR001'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER inventory_lots_unidade BEFORE INSERT OR UPDATE OF quantity, branch_id, discarded_at ON inventory_lots FOR EACH ROW EXECUTE FUNCTION inventory_lots_unidade();
-- movimento: a unidade do lote; sem lote (reserva, estorno, saída sem saldo), a do atendimento
CREATE FUNCTION inventory_movements_unidade() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  NEW.branch_id := coalesce((SELECT branch_id FROM inventory_lots WHERE id = NEW.lot_id), (SELECT branch_id FROM appointments WHERE id = NEW.appointment_id),
                            NEW.branch_id, unidade_atual(NEW.tenant_id));
  RETURN NEW;
END $$;
CREATE TRIGGER inventory_movements_unidade BEFORE INSERT ON inventory_movements FOR EACH ROW EXECUTE FUNCTION inventory_movements_unidade();

-- ---- mínimo próprio de uma unidade (sem linha, vale o do item)
CREATE TABLE inventory_branch_mins (
  tenant_id         uuid NOT NULL REFERENCES tenants(id),
  inventory_item_id uuid NOT NULL,
  branch_id         uuid NOT NULL,
  min_stock         numeric(14,3) CHECK (min_stock BETWEEN 0 AND 1000000),   -- nulo: voltou ao mínimo do item
  updated_by        text NOT NULL,
  updated_at        timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, inventory_item_id, branch_id),
  FOREIGN KEY (tenant_id, inventory_item_id) REFERENCES inventory_items(tenant_id, id),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branches(tenant_id, id)
);

-- ---- transferência entre unidades: pedido, envio (sai do lote da origem) e recebimento (entra no destino, com o que faltou)
CREATE TABLE stock_transfers (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES tenants(id),
  code           text NOT NULL,
  from_branch_id uuid NOT NULL,
  to_branch_id   uuid NOT NULL,
  status         text NOT NULL DEFAULT 'solicitada' CHECK (status IN ('solicitada', 'enviada', 'recebida', 'cancelada')),
  urgent         boolean NOT NULL DEFAULT false,
  note           text CHECK (length(btrim(note)) BETWEEN 3 AND 300),
  requested_by   text,
  created_by     text NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  sent_by        text,
  sent_at        timestamptz,
  carrier        text CHECK (length(btrim(carrier)) BETWEEN 2 AND 120),
  received_by    text,
  received_at    timestamptz,
  canceled_by    text,
  canceled_at    timestamptz,
  cancel_reason  text CHECK (length(btrim(cancel_reason)) BETWEEN 5 AND 300),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code),
  FOREIGN KEY (tenant_id, from_branch_id) REFERENCES branches(tenant_id, id),
  FOREIGN KEY (tenant_id, to_branch_id) REFERENCES branches(tenant_id, id),
  CHECK (from_branch_id <> to_branch_id),
  CHECK (status NOT IN ('enviada', 'recebida') OR (sent_at IS NOT NULL AND sent_by IS NOT NULL)),
  CHECK ((status = 'recebida') = (received_at IS NOT NULL)),
  CHECK ((status = 'cancelada') = (canceled_at IS NOT NULL AND cancel_reason IS NOT NULL))
);
CREATE INDEX stock_transfers_de_idx ON stock_transfers (tenant_id, from_branch_id, created_at DESC);
CREATE INDEX stock_transfers_para_idx ON stock_transfers (tenant_id, to_branch_id, created_at DESC);
CREATE TABLE stock_transfer_items (            -- o pedido: item e quantidade
  tenant_id         uuid NOT NULL REFERENCES tenants(id),
  transfer_id       uuid NOT NULL,
  inventory_item_id uuid NOT NULL,
  requested         numeric(14,3) NOT NULL CHECK (requested > 0 AND requested <= 1000000),
  PRIMARY KEY (tenant_id, transfer_id, inventory_item_id),
  FOREIGN KEY (tenant_id, transfer_id) REFERENCES stock_transfers(tenant_id, id),
  FOREIGN KEY (tenant_id, inventory_item_id) REFERENCES inventory_items(tenant_id, id)
);
CREATE TABLE stock_transfer_lots (             -- o que saiu, lote a lote, e o que chegou
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id         uuid NOT NULL REFERENCES tenants(id),
  transfer_id       uuid NOT NULL,
  inventory_item_id uuid NOT NULL,
  from_lot_id       uuid NOT NULL,
  to_lot_id         uuid,
  lot               text,
  expires_on        date,
  quantity          numeric(14,3) NOT NULL CHECK (quantity > 0),
  received          numeric(14,3) CHECK (received >= 0 AND received <= quantity),
  difference        text CHECK (length(btrim(difference)) BETWEEN 5 AND 300),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, transfer_id, from_lot_id),
  FOREIGN KEY (tenant_id, transfer_id) REFERENCES stock_transfers(tenant_id, id),
  FOREIGN KEY (tenant_id, inventory_item_id) REFERENCES inventory_items(tenant_id, id),
  FOREIGN KEY (tenant_id, from_lot_id) REFERENCES inventory_lots(tenant_id, id),
  FOREIGN KEY (tenant_id, to_lot_id) REFERENCES inventory_lots(tenant_id, id),
  CHECK (received IS NULL OR received = quantity OR difference IS NOT NULL)
);
CREATE INDEX stock_transfer_lots_item_idx ON stock_transfer_lots (tenant_id, inventory_item_id);
DO $$
DECLARE t text; r text;
BEGIN
  FOREACH t IN ARRAY ARRAY['inventory_branch_mins', 'stock_transfers', 'stock_transfer_items', 'stock_transfer_lots'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN EXECUTE format('REVOKE ALL ON %I FROM %I', t, r); END IF;
    END LOOP;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON inventory_branch_mins, stock_transfers, stock_transfer_items, stock_transfer_lots TO ligasystem_app;

-- ---- saldo do que a pessoa está vendo (ou de uma unidade): físico, reservado, mínimo e o primeiro a vencer
CREATE FUNCTION inventory_saldo(p_item uuid, p_branch uuid DEFAULT NULL) RETURNS TABLE (saldo numeric, reservado numeric, minimo numeric, lote text, validade date)
LANGUAGE plpgsql STABLE SET search_path = public, pg_catalog AS $$
DECLARE i record; u uuid := p_branch; s text := coalesce(current_setting('app.branch_scope', true), '');
BEGIN
  SELECT x.quantity_on_hand, x.quantity_reserved, x.min_stock, x.lot, x.expires_at INTO i FROM inventory_items x WHERE x.id = p_item;
  IF u IS NULL AND s = '' THEN   -- o hospital inteiro: já está somado no item
    RETURN QUERY SELECT i.quantity_on_hand::numeric, i.quantity_reserved::numeric, i.min_stock::numeric, i.lot, i.expires_at; RETURN;
  END IF;
  IF u IS NULL AND s ~ '^[0-9a-f-]{36}$' THEN u := s::uuid; END IF;
  RETURN QUERY SELECT
    coalesce((SELECT sum(l.quantity) FROM inventory_lots l WHERE l.inventory_item_id = p_item AND CASE WHEN u IS NULL THEN in_branch(l.branch_id) ELSE l.branch_id = u END), 0),
    coalesce((SELECT sum(r.quantity) FROM inventory_reservations r JOIN appointments a ON a.id = r.appointment_id
               WHERE r.inventory_item_id = p_item AND r.status = 'reservada' AND CASE WHEN u IS NULL THEN in_branch(a.branch_id) ELSE a.branch_id = u END), 0),
    coalesce((SELECT m.min_stock FROM inventory_branch_mins m WHERE m.inventory_item_id = p_item AND m.branch_id = u), i.min_stock)::numeric, p.lot, p.expires_on
    FROM (SELECT 1) um LEFT JOIN LATERAL (SELECT l.lot, l.expires_on FROM inventory_lots l WHERE l.inventory_item_id = p_item AND l.quantity > 0
           AND CASE WHEN u IS NULL THEN in_branch(l.branch_id) ELSE l.branch_id = u END ORDER BY l.expires_on NULLS LAST, l.received_at LIMIT 1) p ON true;
END $$;

-- ---- consumo e entrada na unidade (sem unidade: o que a pessoa está vendo; entrada, a escolhida ou a principal)
DROP FUNCTION inventory_consumir(uuid, numeric, date);
CREATE FUNCTION inventory_consumir(p_item uuid, p_qtd numeric, p_data date, p_branch uuid DEFAULT NULL) RETURNS TABLE (lot_id uuid, quantidade numeric)
LANGUAGE plpgsql SET search_path = public, pg_catalog AS $$
DECLARE l record; falta numeric := p_qtd; sai numeric;
BEGIN
  FOR l IN SELECT x.id, x.quantity FROM inventory_lots x
            WHERE x.inventory_item_id = p_item AND x.quantity > 0 AND CASE WHEN p_branch IS NULL THEN in_branch(x.branch_id) ELSE x.branch_id = p_branch END
            ORDER BY coalesce(x.expires_on < p_data, false), x.expires_on NULLS LAST, x.received_at, x.id
            FOR UPDATE
  LOOP
    EXIT WHEN falta <= 0;
    sai := least(falta, l.quantity);
    UPDATE inventory_lots SET quantity = quantity - sai WHERE id = l.id;
    falta := falta - sai;
    lot_id := l.id; quantidade := sai; RETURN NEXT;
  END LOOP;
  IF falta > 0 THEN lot_id := NULL; quantidade := falta; RETURN NEXT; END IF;
END $$;
DROP FUNCTION inventory_entrada(uuid, numeric, text, date);
CREATE FUNCTION inventory_entrada(p_item uuid, p_qtd numeric, p_lote text, p_validade date, p_branch uuid DEFAULT NULL) RETURNS uuid
LANGUAGE plpgsql SET search_path = public, pg_catalog AS $$
DECLARE t uuid; lid uuid;
BEGIN
  SELECT tenant_id INTO t FROM inventory_items WHERE id = p_item;
  IF t IS NULL THEN RAISE EXCEPTION 'Item de estoque inexistente' USING ERRCODE = 'foreign_key_violation'; END IF;
  INSERT INTO inventory_lots (tenant_id, inventory_item_id, branch_id, lot, expires_on, quantity)
  VALUES (t, p_item, coalesce(p_branch, unidade_atual(t)), nullif(btrim(p_lote), ''), p_validade, p_qtd)
  ON CONFLICT (tenant_id, inventory_item_id, branch_id, lot, expires_on)
    DO UPDATE SET quantity = inventory_lots.quantity + EXCLUDED.quantity, discarded_at = NULL
  RETURNING id INTO lid;
  RETURN lid;
END $$;
-- o mesmo lote do fabricante nas outras unidades (recolhimento e rastreio não param na porta)
CREATE FUNCTION inventory_lotes_iguais(p_lote uuid) RETURNS SETOF uuid LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT y.id FROM inventory_lots x JOIN inventory_lots y ON y.inventory_item_id = x.inventory_item_id AND y.expires_on IS NOT DISTINCT FROM x.expires_on
     AND (y.id = x.id OR y.lot = x.lot) WHERE x.id = p_lote
$$;

-- ---- livro de controlados: um por unidade (numeração e saldo próprios)
DROP FUNCTION controlled_ledger_escrever(uuid, bigint, text, numeric, uuid, text, uuid, text);
CREATE FUNCTION controlled_ledger_escrever(p_item uuid, p_mov bigint, p_kind text, p_qtd numeric, p_lote uuid, p_hist text, p_ag uuid, p_ator text, p_branch uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE i record; ult int; ant_item numeric; l_lot text; l_val date; l_qtd numeric; ant_lote numeric; q numeric := 0; u uuid := p_branch;
BEGIN
  SELECT tenant_id, controlled_list INTO i FROM inventory_items WHERE id = p_item FOR UPDATE;
  IF p_lote IS NOT NULL THEN
    SELECT lot, expires_on, quantity, branch_id INTO l_lot, l_val, l_qtd, u FROM inventory_lots WHERE id = p_lote;
    SELECT balance_lot INTO ant_lote FROM controlled_ledger WHERE tenant_id = i.tenant_id AND lot_id = p_lote ORDER BY seq DESC LIMIT 1;
    ant_lote := coalesce(ant_lote, 0);
    -- acerto de contagem, abertura e encerramento levam o livro ao saldo do lote
    q := CASE WHEN p_qtd IS NULL THEN l_qtd - ant_lote ELSE p_qtd END;
    IF q = 0 THEN RETURN; END IF;
  END IF;
  SELECT seq, balance_item INTO ult, ant_item FROM controlled_ledger WHERE tenant_id = i.tenant_id AND inventory_item_id = p_item AND branch_id = u ORDER BY seq DESC LIMIT 1;
  INSERT INTO controlled_ledger (tenant_id, inventory_item_id, branch_id, seq, movement_id, kind, quantity, lot_id, lot, expires_on, balance_lot, balance_item, controlled_list, history, appointment_id, actor)
  VALUES (i.tenant_id, p_item, u, coalesce(ult, 0) + 1, p_mov, p_kind, q, p_lote, l_lot, l_val, ant_lote + q, coalesce(ant_item, 0) + q, i.controlled_list, p_hist, p_ag, p_ator);
END $$;
CREATE OR REPLACE FUNCTION inventory_movements_livro() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE prot text; hist text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM inventory_items WHERE id = NEW.inventory_item_id AND controlled_list IS NOT NULL) THEN RETURN NULL; END IF;
  IF NEW.appointment_id IS NOT NULL THEN SELECT protocol INTO prot FROM appointments WHERE id = NEW.appointment_id; END IF;
  hist := coalesce(nullif(concat_ws(' · ', 'Atendimento ' || prot, NEW.note), ''),
                   CASE NEW.type::text WHEN 'entrada' THEN 'Entrada no estoque' WHEN 'baixa' THEN 'Saída do estoque' WHEN 'descarte' THEN 'Descarte'
                     WHEN 'envio' THEN 'Transferência para outra unidade' WHEN 'recebimento' THEN 'Transferência de outra unidade' ELSE 'Acerto de contagem' END);
  IF NEW.lot_id IS NULL THEN
    -- baixa além do saldo do sistema: não há lote para abater. Fica escrita, com quantidade zero e o que faltou no histórico
    PERFORM controlled_ledger_escrever(NEW.inventory_item_id, NEW.id, 'saida', 0, NULL, 'SAÍDA SEM SALDO de ' || trim_scale(NEW.quantity) || ' · ' || hist, NEW.appointment_id, NEW.actor, NEW.branch_id);
  ELSE
    PERFORM controlled_ledger_escrever(NEW.inventory_item_id, NEW.id,
      CASE NEW.type::text WHEN 'entrada' THEN 'entrada' WHEN 'recebimento' THEN 'entrada' WHEN 'baixa' THEN 'saida' WHEN 'envio' THEN 'saida' WHEN 'descarte' THEN 'perda' ELSE 'ajuste' END,
      CASE NEW.type::text WHEN 'entrada' THEN NEW.quantity WHEN 'recebimento' THEN NEW.quantity WHEN 'baixa' THEN -NEW.quantity WHEN 'envio' THEN -NEW.quantity WHEN 'descarte' THEN -NEW.quantity END,
      NEW.lot_id, hist, NEW.appointment_id, NEW.actor, NEW.branch_id);
  END IF;
  RETURN NULL;
END $$;
-- a transferência também é escriturada (o tipo vai como texto: valor novo de enum não se usa na mesma transação)
DROP TRIGGER inventory_movements_livro ON inventory_movements;
CREATE TRIGGER inventory_movements_livro AFTER INSERT ON inventory_movements FOR EACH ROW WHEN (NEW.type::text IN ('entrada','baixa','descarte','ajuste','envio','recebimento'))
  EXECUTE FUNCTION inventory_movements_livro();
CREATE OR REPLACE FUNCTION controlled_definir(p_item uuid, p_lista text, p_ator text, p_motivo text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE atual text; l record; ja boolean;
BEGIN
  SELECT controlled_list INTO atual FROM inventory_items WHERE id = p_item AND tenant_id = current_tenant() FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Item de estoque inexistente' USING ERRCODE = 'foreign_key_violation'; END IF;
  IF p_lista IS NULL THEN
    FOR l IN SELECT DISTINCT branch_id FROM controlled_ledger WHERE tenant_id = current_tenant() AND inventory_item_id = p_item LOOP
      PERFORM controlled_ledger_escrever(p_item, NULL, 'encerramento', 0, NULL, 'Livro encerrado: ' || p_motivo, NULL, p_ator, l.branch_id);
    END LOOP;
    UPDATE inventory_items SET controlled_list = NULL WHERE id = p_item; RETURN;
  END IF;
  UPDATE inventory_items SET controlled_list = p_lista WHERE id = p_item;
  IF atual IS NOT NULL THEN RETURN; END IF;   -- só mudou a lista
  FOR l IN SELECT id, branch_id FROM inventory_lots WHERE inventory_item_id = p_item ORDER BY expires_on NULLS LAST, received_at, id LOOP
    ja := EXISTS (SELECT 1 FROM controlled_ledger WHERE tenant_id = current_tenant() AND inventory_item_id = p_item AND branch_id = l.branch_id AND kind <> 'abertura');
    PERFORM controlled_ledger_escrever(p_item, NULL, CASE WHEN ja THEN 'ajuste' ELSE 'abertura' END, NULL, l.id,
      CASE WHEN ja THEN 'Reabertura do livro: diferença do período sem escrituração' ELSE 'Saldo na abertura do livro' END, NULL, p_ator, l.branch_id);
  END LOOP;
END $$;

DO $$
DECLARE r text; f text;
  fs text[] := ARRAY['branch_allowed(uuid)', 'unidade_atual(uuid)', 'inventory_lots_unidade()', 'inventory_movements_unidade()', 'inventory_saldo(uuid, uuid)', 'inventory_consumir(uuid, numeric, date, uuid)',
    'inventory_entrada(uuid, numeric, text, date, uuid)', 'inventory_lotes_iguais(uuid)', 'controlled_ledger_escrever(uuid, bigint, text, numeric, uuid, text, uuid, text, uuid)'];
BEGIN
  FOREACH f IN ARRAY fs LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN EXECUTE format('REVOKE ALL ON FUNCTION %s FROM %I', f, r); END IF;
    END LOOP;
  END LOOP;
END $$;
GRANT EXECUTE ON FUNCTION branch_allowed(uuid), unidade_atual(uuid), inventory_saldo(uuid, uuid), inventory_consumir(uuid, numeric, date, uuid), inventory_entrada(uuid, numeric, text, date, uuid), inventory_lotes_iguais(uuid) TO ligasystem_app;
GRANT EXECUTE ON FUNCTION branch_allowed(uuid), unidade_atual(uuid), inventory_entrada(uuid, numeric, text, date, uuid) TO ligasystem_worker;   -- a importação do cadastro dá entrada no estoque
