-- Unidades da mesma conta (ADR-727): paciente e prontuário únicos; salas, leitos e agenda de cada unidade.
CREATE TABLE branches (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenants(id),
  name       text NOT NULL CHECK (length(btrim(name)) BETWEEN 2 AND 80),
  short_code text NOT NULL CHECK (short_code ~ '^[A-Z0-9]{2,8}$'),
  is_main    boolean NOT NULL DEFAULT false,
  cnpj       text CHECK (cnpj ~ '^[0-9A-Z]{12}[0-9]{2}$'),
  cnes       text CHECK (cnes ~ '^[0-9]{7}$'),
  address    text CHECK (length(btrim(address)) BETWEEN 5 AND 300),
  phone      text CHECK (length(btrim(phone)) BETWEEN 8 AND 40),
  hours      text CHECK (length(btrim(hours)) BETWEEN 3 AND 200),
  active     boolean NOT NULL DEFAULT true,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by text,
  updated_at timestamptz,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, short_code),
  CHECK (active OR NOT is_main)
);
CREATE UNIQUE INDEX branches_nome_uq ON branches (tenant_id, lower(btrim(name)));
CREATE UNIQUE INDEX branches_principal_uq ON branches (tenant_id) WHERE is_main;

-- a quais unidades cada pessoa tem acesso; sem nenhuma linha ativa, a todas
CREATE TABLE user_branches (
  tenant_id  uuid NOT NULL REFERENCES tenants(id),
  user_id    uuid NOT NULL,
  branch_id  uuid NOT NULL,
  active     boolean NOT NULL DEFAULT true,
  updated_by text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, user_id, branch_id),
  FOREIGN KEY (tenant_id, user_id) REFERENCES users(tenant_id, id),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branches(tenant_id, id)
);
CREATE INDEX user_branches_unidade_idx ON user_branches (tenant_id, branch_id) WHERE active;

DO $$
DECLARE t text; r text;
BEGIN
  FOREACH t IN ARRAY ARRAY['branches', 'user_branches'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN EXECUTE format('REVOKE ALL ON %I FROM %I', t, r); END IF;
    END LOOP;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON branches, user_branches TO ligasystem_app;
GRANT SELECT ON branches TO ligasystem_worker;   -- a importação do cadastro grava salas e leitos

-- ---- a unidade principal: o que já existe passa a ser dela, e hospital novo nasce com uma
INSERT INTO branches (tenant_id, name, short_code, is_main, created_by) SELECT id, 'Unidade principal', 'PRINC', true, 'sistema' FROM tenants;
CREATE FUNCTION tenants_unidade_principal() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  INSERT INTO branches (tenant_id, name, short_code, is_main, created_by) VALUES (NEW.id, 'Unidade principal', 'PRINC', true, 'sistema');
  RETURN NULL;
END $$;
CREATE TRIGGER tenants_unidade_principal AFTER INSERT ON tenants FOR EACH ROW EXECUTE FUNCTION tenants_unidade_principal();

ALTER TABLE rooms ADD COLUMN branch_id uuid;
ALTER TABLE beds ADD COLUMN branch_id uuid;
ALTER TABLE appointments ADD COLUMN branch_id uuid;
ALTER TABLE record_accesses ADD COLUMN branch_id uuid;   -- unidade em que a pessoa estava ao abrir o prontuário
UPDATE rooms r SET branch_id = b.id FROM branches b WHERE b.tenant_id = r.tenant_id AND b.is_main;
UPDATE beds r SET branch_id = b.id FROM branches b WHERE b.tenant_id = r.tenant_id AND b.is_main;
-- só a coluna nova: sem mexer em "atualizado em" nem nos tempos do atendimento
ALTER TABLE appointments DISABLE TRIGGER USER;
UPDATE appointments a SET branch_id = b.id FROM branches b WHERE b.tenant_id = a.tenant_id AND b.is_main;
ALTER TABLE appointments ENABLE TRIGGER USER;
ALTER TABLE rooms ALTER COLUMN branch_id SET NOT NULL, ADD CONSTRAINT rooms_branch_fk FOREIGN KEY (tenant_id, branch_id) REFERENCES branches(tenant_id, id);
ALTER TABLE beds ALTER COLUMN branch_id SET NOT NULL, ADD CONSTRAINT beds_branch_fk FOREIGN KEY (tenant_id, branch_id) REFERENCES branches(tenant_id, id);
ALTER TABLE appointments ALTER COLUMN branch_id SET NOT NULL, ADD CONSTRAINT appointments_branch_fk FOREIGN KEY (tenant_id, branch_id) REFERENCES branches(tenant_id, id);
ALTER TABLE record_accesses ADD CONSTRAINT record_accesses_branch_fk FOREIGN KEY (tenant_id, branch_id) REFERENCES branches(tenant_id, id);
CREATE INDEX rooms_branch_idx ON rooms (tenant_id, branch_id);
CREATE INDEX beds_branch_idx ON beds (tenant_id, branch_id);
CREATE INDEX appointments_branch_idx ON appointments (tenant_id, branch_id, start_at);
CREATE INDEX record_accesses_branch_idx ON record_accesses (tenant_id, branch_id) WHERE branch_id IS NOT NULL;

-- ---- unidade da sessão: app.branch_allowed (as que a pessoa pode) e app.branch_scope (as que está vendo). Vazio = todas.
CREATE FUNCTION set_branch_scope(p_user uuid, p_branch uuid) RETURNS void LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE pode text := ''; ve text;
BEGIN
  IF p_user IS NOT NULL THEN
    SELECT coalesce(string_agg(ub.branch_id::text, ',' ORDER BY ub.branch_id), '') INTO pode
      FROM user_branches ub JOIN users u ON u.id = ub.user_id WHERE ub.user_id = p_user AND ub.active AND u.role NOT IN ('admin', 'suporte');
  END IF;
  ve := pode;
  -- unidade inativa, de outro hospital ou fora do acesso é ignorada: vale o que a pessoa pode ver
  IF p_branch IS NOT NULL AND (pode = '' OR p_branch::text = ANY (string_to_array(pode, ',')))
     AND EXISTS (SELECT 1 FROM branches WHERE id = p_branch AND active) THEN ve := p_branch::text; END IF;
  PERFORM set_config('app.branch_allowed', pode, true), set_config('app.branch_scope', ve, true);
END $$;
CREATE FUNCTION in_branch(p_branch uuid) RETURNS boolean LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT coalesce(current_setting('app.branch_scope', true), '') = '' OR p_branch::text = ANY (string_to_array(current_setting('app.branch_scope', true), ','))
$$;
CREATE FUNCTION room_in_branch(p_room uuid) RETURNS boolean LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT coalesce(current_setting('app.branch_scope', true), '') = '' OR EXISTS (SELECT 1 FROM rooms r WHERE r.id = p_room AND in_branch(r.branch_id))
$$;
-- o hospital tem mais de uma unidade ativa? (com uma só, nada muda na tela nem nas mensagens)
CREATE FUNCTION tem_unidades(p_tenant uuid) RETURNS boolean LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT count(*) > 1 FROM branches WHERE tenant_id = p_tenant AND active
$$;

-- sala e leito sem unidade informada: a que está escolhida na tela ou a principal
CREATE FUNCTION unidade_padrao() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE s text := coalesce(current_setting('app.branch_scope', true), '');
BEGIN
  IF NEW.branch_id IS NULL AND s ~ '^[0-9a-f-]{36}$' THEN SELECT id INTO NEW.branch_id FROM branches WHERE id = s::uuid AND tenant_id = NEW.tenant_id; END IF;
  IF NEW.branch_id IS NULL THEN SELECT id INTO NEW.branch_id FROM branches WHERE tenant_id = NEW.tenant_id AND is_main; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER rooms_unidade_padrao BEFORE INSERT ON rooms FOR EACH ROW EXECUTE FUNCTION unidade_padrao();
CREATE TRIGGER beds_unidade_padrao BEFORE INSERT ON beds FOR EACH ROW EXECUTE FUNCTION unidade_padrao();

-- o agendamento é da unidade da sala; quem não tem acesso a ela não marca, não muda e não cancela
CREATE FUNCTION appointments_unidade() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE pode text := coalesce(current_setting('app.branch_allowed', true), '');
BEGIN
  IF TG_OP = 'INSERT' OR NEW.room_id IS DISTINCT FROM OLD.room_id THEN
    SELECT branch_id INTO NEW.branch_id FROM rooms WHERE id = NEW.room_id;
  ELSE
    NEW.branch_id := OLD.branch_id;
    IF NEW.status = OLD.status AND NEW.start_at = OLD.start_at THEN RETURN NEW; END IF;
  END IF;
  IF pode <> '' AND NOT (NEW.branch_id::text = ANY (string_to_array(pode, ',')) AND (TG_OP = 'INSERT' OR OLD.branch_id::text = ANY (string_to_array(pode, ',')))) THEN
    RAISE EXCEPTION 'atendimento de outra unidade' USING ERRCODE = 'BR001';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER appointments_unidade BEFORE INSERT OR UPDATE OF room_id, status, start_at, branch_id ON appointments FOR EACH ROW EXECUTE FUNCTION appointments_unidade();

-- leito do pós-operatório na unidade da cirurgia
CREATE FUNCTION free_bed(p_kind bed_kind, p_from timestamptz, p_days int, p_room uuid) RETURNS uuid LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT b.id FROM beds b
   WHERE b.kind = p_kind AND b.active AND b.branch_id = (SELECT r.branch_id FROM rooms r WHERE r.id = p_room)
     AND NOT EXISTS (SELECT 1 FROM bed_reservations r
                      WHERE r.bed_id = b.id AND r.status <> 'liberado'
                        AND r.period && tstzrange(p_from, p_from + make_interval(days => greatest(p_days, 1))))
   ORDER BY b.code LIMIT 1
$$;

-- lembretes do WhatsApp: com mais de uma unidade, o texto diz em qual e o endereço dela (roda antes de outbox_portal_lembrete)
CREATE FUNCTION outbox_lembrete_unidade() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE onde text;
BEGIN
  SELECT b.name || coalesce(', ' || b.address, '') INTO onde FROM appointments a JOIN branches b ON b.id = a.branch_id
   WHERE a.id = (NEW.payload->>'id')::uuid AND a.tenant_id = NEW.tenant_id AND tem_unidades(NEW.tenant_id)
     AND NOT EXISTS (SELECT 1 FROM telehealth_sessions t WHERE t.appointment_id = a.id AND t.status IN ('agendada', 'em_andamento'));
  IF onde IS NULL THEN RETURN NEW; END IF;
  IF NEW.payload ? 'mensagem_whatsapp' THEN NEW.payload := jsonb_set(NEW.payload, '{mensagem_whatsapp}', to_jsonb((NEW.payload->>'mensagem_whatsapp') || E'\n\n🏢 ' || onde)); END IF;
  NEW.payload := jsonb_set(NEW.payload, '{local}', to_jsonb(concat_ws(' – ', NEW.payload->>'local', onde)));
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'lembrete sem a unidade: %', SQLERRM;
  RETURN NEW;
END $$;
CREATE TRIGGER outbox_lembrete_unidade BEFORE INSERT ON webhook_outbox FOR EACH ROW
  WHEN (NEW.event_type IN ('appointment.reminder', 'appointment.same_day_reminder', 'appointment.release_warning', 'appointment.companion_reminder', 'appointment.prep_check'))
  EXECUTE FUNCTION outbox_lembrete_unidade();

REVOKE ALL ON FUNCTION tenants_unidade_principal(), set_branch_scope(uuid, uuid), in_branch(uuid), room_in_branch(uuid), tem_unidades(uuid), unidade_padrao(),
  appointments_unidade(), free_bed(bed_kind, timestamptz, int, uuid), outbox_lembrete_unidade() FROM PUBLIC;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON FUNCTION tenants_unidade_principal(), set_branch_scope(uuid, uuid), in_branch(uuid), room_in_branch(uuid), tem_unidades(uuid), unidade_padrao(),
        appointments_unidade(), free_bed(bed_kind, timestamptz, int, uuid), outbox_lembrete_unidade() FROM %I', r);
    END IF;
  END LOOP;
END $$;
GRANT EXECUTE ON FUNCTION set_branch_scope(uuid, uuid), in_branch(uuid), room_in_branch(uuid), tem_unidades(uuid), free_bed(bed_kind, timestamptz, int, uuid) TO ligasystem_app;
