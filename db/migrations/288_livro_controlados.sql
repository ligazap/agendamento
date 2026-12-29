-- =====================================================================================
-- 288 · Livro de medicamentos controlados (ADR-699)
-- inventory_items.controlled_list: a lista da Portaria 344 (A1, B1, C1…). Preenchida, o item tem livro.
-- controlled_ledger: uma linha por movimento físico, com saldo do lote e do item. Quem escreve é o gatilho do estoque: assim nenhuma
--   baixa (atendimento, quimioterapia oral, home care, contagem, descarte) escapa do livro. O app só lê e registra a conferência.
-- A linha não se altera; a conferência entra uma vez, por pessoa diferente de quem lançou.
-- =====================================================================================
ALTER TABLE inventory_items ADD COLUMN controlled_list text CHECK (controlled_list IN ('A1','A2','A3','B1','B2','C1','C2','C3','C5'));

CREATE TABLE controlled_ledger (
  id bigserial PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  inventory_item_id uuid NOT NULL,
  seq int NOT NULL CHECK (seq >= 1),
  movement_id bigint,
  kind text NOT NULL CHECK (kind IN ('abertura','entrada','saida','perda','ajuste','encerramento')),
  quantity numeric(14,3) NOT NULL,
  lot_id uuid,
  lot text,
  expires_on date,
  balance_lot numeric(14,3),
  balance_item numeric(14,3) NOT NULL,
  controlled_list text NOT NULL,
  history text NOT NULL,
  appointment_id uuid,
  actor text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  checked_at timestamptz,
  checked_by text,
  checked_user text,
  check_note text CHECK (length(btrim(check_note)) BETWEEN 3 AND 300),
  UNIQUE (tenant_id, inventory_item_id, seq),
  CHECK ((checked_at IS NULL) = (checked_by IS NULL) AND (checked_at IS NULL) = (checked_user IS NULL) AND (check_note IS NULL OR checked_at IS NOT NULL)),
  FOREIGN KEY (tenant_id, inventory_item_id) REFERENCES inventory_items(tenant_id, id),
  FOREIGN KEY (tenant_id, lot_id) REFERENCES inventory_lots(tenant_id, id),
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointments(tenant_id, id)
);
CREATE INDEX controlled_ledger_lote_idx ON controlled_ledger (tenant_id, lot_id, seq DESC) WHERE lot_id IS NOT NULL;
CREATE INDEX controlled_ledger_ag_idx ON controlled_ledger (tenant_id, appointment_id) WHERE appointment_id IS NOT NULL;
CREATE INDEX controlled_ledger_pend_idx ON controlled_ledger (tenant_id, created_at) WHERE checked_at IS NULL;

CREATE FUNCTION controlled_ledger_imutavel() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE livres text[] := ARRAY['checked_at','checked_by','checked_user','check_note'];
BEGIN
  IF OLD.checked_at IS NOT NULL OR NEW.checked_at IS NULL OR (to_jsonb(NEW) - livres) IS DISTINCT FROM (to_jsonb(OLD) - livres) THEN
    RAISE EXCEPTION 'linha do livro de controlados não pode ser alterada' USING ERRCODE = 'check_violation';
  END IF;
  -- "Nome" e "Nome (papel)" são a mesma pessoa
  IF lower(btrim(regexp_replace(NEW.checked_by, '\s*\([a-z_]+\)$', ''))) = lower(btrim(regexp_replace(OLD.actor, '\s*\([a-z_]+\)$', ''))) THEN
    RAISE EXCEPTION 'quem lançou não confere a própria linha' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER controlled_ledger_imutavel BEFORE UPDATE ON controlled_ledger FOR EACH ROW EXECUTE FUNCTION controlled_ledger_imutavel();

-- escreve uma linha: saldo anterior do próprio livro + quantidade
CREATE FUNCTION controlled_ledger_escrever(p_item uuid, p_mov bigint, p_kind text, p_qtd numeric, p_lote uuid, p_hist text, p_ag uuid, p_ator text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE i record; ult record; l_lot text; l_val date; l_qtd numeric; ant_lote numeric; q numeric := 0;
BEGIN
  SELECT tenant_id, controlled_list INTO i FROM inventory_items WHERE id = p_item FOR UPDATE;
  SELECT coalesce(max(seq), 0) AS seq INTO ult FROM controlled_ledger WHERE tenant_id = i.tenant_id AND inventory_item_id = p_item;
  IF p_lote IS NOT NULL THEN
    SELECT lot, expires_on, quantity INTO l_lot, l_val, l_qtd FROM inventory_lots WHERE id = p_lote;
    SELECT balance_lot INTO ant_lote FROM controlled_ledger WHERE tenant_id = i.tenant_id AND lot_id = p_lote ORDER BY seq DESC LIMIT 1;
    ant_lote := coalesce(ant_lote, 0);
    -- acerto de contagem, abertura e encerramento levam o livro ao saldo do lote
    q := CASE WHEN p_qtd IS NULL THEN l_qtd - ant_lote ELSE p_qtd END;
    IF q = 0 THEN RETURN; END IF;
  END IF;
  INSERT INTO controlled_ledger (tenant_id, inventory_item_id, seq, movement_id, kind, quantity, lot_id, lot, expires_on, balance_lot, balance_item, controlled_list, history, appointment_id, actor)
  SELECT i.tenant_id, p_item, ult.seq + 1, p_mov, p_kind, q, p_lote, l_lot, l_val, ant_lote + q,
         coalesce((SELECT balance_item FROM controlled_ledger WHERE tenant_id = i.tenant_id AND inventory_item_id = p_item AND seq = ult.seq), 0) + q,
         i.controlled_list, p_hist, p_ag, p_ator;
END $$;

CREATE FUNCTION inventory_movements_livro() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE prot text; hist text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM inventory_items WHERE id = NEW.inventory_item_id AND controlled_list IS NOT NULL) THEN RETURN NULL; END IF;
  IF NEW.appointment_id IS NOT NULL THEN SELECT protocol INTO prot FROM appointments WHERE id = NEW.appointment_id; END IF;
  hist := coalesce(nullif(concat_ws(' · ', 'Atendimento ' || prot, NEW.note), ''),
                   CASE NEW.type::text WHEN 'entrada' THEN 'Entrada no estoque' WHEN 'baixa' THEN 'Saída do estoque' WHEN 'descarte' THEN 'Descarte' ELSE 'Acerto de contagem' END);
  IF NEW.lot_id IS NULL THEN
    -- baixa além do saldo do sistema: não há lote para abater. Fica escrita, com quantidade zero e o que faltou no histórico
    PERFORM controlled_ledger_escrever(NEW.inventory_item_id, NEW.id, 'saida', 0, NULL, 'SAÍDA SEM SALDO de ' || trim_scale(NEW.quantity) || ' · ' || hist, NEW.appointment_id, NEW.actor);
  ELSE
    PERFORM controlled_ledger_escrever(NEW.inventory_item_id, NEW.id,
      CASE NEW.type::text WHEN 'entrada' THEN 'entrada' WHEN 'baixa' THEN 'saida' WHEN 'descarte' THEN 'perda' ELSE 'ajuste' END,
      CASE NEW.type::text WHEN 'entrada' THEN NEW.quantity WHEN 'baixa' THEN -NEW.quantity WHEN 'descarte' THEN -NEW.quantity END,
      NEW.lot_id, hist, NEW.appointment_id, NEW.actor);
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER inventory_movements_livro AFTER INSERT ON inventory_movements FOR EACH ROW WHEN (NEW.type IN ('entrada','baixa','descarte','ajuste'))
  EXECUTE FUNCTION inventory_movements_livro();

-- abre (ou reabre) o livro do item, ou encerra (p_lista nula). Só do hospital da sessão.
CREATE FUNCTION controlled_definir(p_item uuid, p_lista text, p_ator text, p_motivo text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE atual text; l record; ja boolean;
BEGIN
  SELECT controlled_list INTO atual FROM inventory_items WHERE id = p_item AND tenant_id = current_tenant() FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Item de estoque inexistente' USING ERRCODE = 'foreign_key_violation'; END IF;
  IF p_lista IS NULL THEN
    PERFORM controlled_ledger_escrever(p_item, NULL, 'encerramento', 0, NULL, 'Livro encerrado: ' || p_motivo, NULL, p_ator);
    UPDATE inventory_items SET controlled_list = NULL WHERE id = p_item; RETURN;
  END IF;
  UPDATE inventory_items SET controlled_list = p_lista WHERE id = p_item;
  IF atual IS NOT NULL THEN RETURN; END IF;   -- só mudou a lista
  ja := EXISTS (SELECT 1 FROM controlled_ledger WHERE tenant_id = current_tenant() AND inventory_item_id = p_item);
  FOR l IN SELECT id FROM inventory_lots WHERE inventory_item_id = p_item ORDER BY expires_on NULLS LAST, received_at, id LOOP
    PERFORM controlled_ledger_escrever(p_item, NULL, CASE WHEN ja THEN 'ajuste' ELSE 'abertura' END, NULL, l.id,
      CASE WHEN ja THEN 'Reabertura do livro: diferença do período sem escrituração' ELSE 'Saldo na abertura do livro' END, NULL, p_ator);
  END LOOP;
END $$;

ALTER TABLE controlled_ledger ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON controlled_ledger USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant());
GRANT SELECT, UPDATE ON controlled_ledger TO ligasystem_app;   -- sem INSERT: a linha nasce do movimento de estoque
REVOKE ALL ON FUNCTION controlled_ledger_escrever(uuid, bigint, text, numeric, uuid, text, uuid, text), controlled_definir(uuid, text, text, text), inventory_movements_livro() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION controlled_definir(uuid, text, text, text) TO ligasystem_app;

DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON controlled_ledger FROM %I', r);
      EXECUTE format('REVOKE ALL ON SEQUENCE controlled_ledger_id_seq FROM %I', r);
      EXECUTE format('REVOKE ALL ON FUNCTION controlled_ledger_escrever(uuid, bigint, text, numeric, uuid, text, uuid, text), controlled_definir(uuid, text, text, text), inventory_movements_livro() FROM %I', r);
    END IF;
  END LOOP;
END $$;
