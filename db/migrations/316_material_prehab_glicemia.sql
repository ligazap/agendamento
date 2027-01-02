-- Material por cirurgia (ADR-737), preparo físico e nutricional antes da cirurgia (ADR-738) e glicemia no internado (ADR-739).

-- Lista padrão por procedimento; com cirurgião, vale no lugar da geral. Mudar a lista é gravar outra e encerrar a anterior.
CREATE TABLE surgery_material_lists (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES tenants(id),
  procedure_id    uuid NOT NULL,
  professional_id uuid,
  note            text CHECK (length(btrim(note)) BETWEEN 2 AND 500),
  created_by      text NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  retired_by      text,
  retired_at      timestamptz,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, procedure_id) REFERENCES procedures(tenant_id, id),
  FOREIGN KEY (tenant_id, professional_id) REFERENCES professionals(tenant_id, id),
  CHECK ((retired_at IS NULL) = (retired_by IS NULL))
);
CREATE UNIQUE INDEX surgery_material_lists_ativa_uq ON surgery_material_lists (tenant_id, procedure_id, coalesce(professional_id, '00000000-0000-0000-0000-000000000000')) WHERE retired_at IS NULL;
CREATE INDEX surgery_material_lists_prof_idx ON surgery_material_lists (tenant_id, professional_id) WHERE professional_id IS NOT NULL;

CREATE TABLE surgery_material_list_items (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id         uuid NOT NULL REFERENCES tenants(id),
  list_id           uuid NOT NULL,
  inventory_item_id uuid NOT NULL,
  quantity          numeric(12,3) NOT NULL CHECK (quantity > 0 AND quantity <= 9999),
  on_request        boolean NOT NULL DEFAULT false,   -- fica na sala fechado; só abre se pedirem
  UNIQUE (tenant_id, list_id, inventory_item_id),
  FOREIGN KEY (tenant_id, list_id) REFERENCES surgery_material_lists(tenant_id, id),
  FOREIGN KEY (tenant_id, inventory_item_id) REFERENCES inventory_items(tenant_id, id)
);
CREATE INDEX surgery_material_list_items_item_idx ON surgery_material_list_items (tenant_id, inventory_item_id);

-- O que foi separado para uma cirurgia. Termina conferido (usado, aberto sem usar e devolvido) ou devolvido inteiro.
CREATE TABLE surgery_material_kits (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenants(id),
  surgery_id   uuid NOT NULL,
  list_id      uuid,
  note         text CHECK (length(btrim(note)) BETWEEN 2 AND 500),
  created_by   text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  closed_by    text,
  closed_at    timestamptz,
  closing_note text CHECK (length(btrim(closing_note)) BETWEEN 2 AND 500),
  returned_by  text,
  returned_at  timestamptz,
  return_reason text CHECK (length(btrim(return_reason)) BETWEEN 3 AND 300),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, surgery_id) REFERENCES surgeries(tenant_id, id),
  FOREIGN KEY (tenant_id, list_id) REFERENCES surgery_material_lists(tenant_id, id),
  CHECK ((closed_at IS NULL) = (closed_by IS NULL) AND (returned_at IS NULL) = (returned_by IS NULL) AND (returned_at IS NULL) = (return_reason IS NULL)),
  CHECK (closed_at IS NULL OR returned_at IS NULL)
);
CREATE UNIQUE INDEX surgery_material_kits_cirurgia_uq ON surgery_material_kits (tenant_id, surgery_id) WHERE returned_at IS NULL;
CREATE INDEX surgery_material_kits_surgery_idx ON surgery_material_kits (tenant_id, surgery_id);
CREATE INDEX surgery_material_kits_lista_idx ON surgery_material_kits (tenant_id, list_id) WHERE list_id IS NOT NULL;

CREATE TABLE surgery_material_kit_items (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id         uuid NOT NULL REFERENCES tenants(id),
  kit_id            uuid NOT NULL,
  inventory_item_id uuid NOT NULL,
  planned           numeric(12,3) NOT NULL DEFAULT 0 CHECK (planned >= 0),      -- o que a lista pedia
  separated         numeric(12,3) NOT NULL DEFAULT 0 CHECK (separated >= 0),
  used              numeric(12,3) CHECK (used >= 0),
  wasted            numeric(12,3) CHECK (wasted >= 0),                          -- aberto e não usado
  stock_delta       numeric(12,3),                                             -- baixa a mais (+) ou devolvida ao estoque (-)
  stock_missing     numeric(12,3) CHECK (stock_missing >= 0),                   -- usado sem saldo para baixar
  UNIQUE (tenant_id, kit_id, inventory_item_id),
  FOREIGN KEY (tenant_id, kit_id) REFERENCES surgery_material_kits(tenant_id, id),
  FOREIGN KEY (tenant_id, inventory_item_id) REFERENCES inventory_items(tenant_id, id),
  CHECK ((used IS NULL) = (wasted IS NULL) AND (used IS NULL) = (stock_delta IS NULL))
);
CREATE INDEX surgery_material_kit_items_item_idx ON surgery_material_kit_items (tenant_id, inventory_item_id);

-- Plano das semanas antes da cirurgia grande, ou a dispensa com o motivo.
CREATE TABLE prehab_plans (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES tenants(id),
  code            text NOT NULL,
  patient_id      uuid NOT NULL,
  procedure_id    uuid NOT NULL,
  expected_on     date NOT NULL,
  kind            text NOT NULL CHECK (kind IN ('plano', 'dispensado')),
  reason          text CHECK (length(btrim(reason)) BETWEEN 3 AND 500),
  walk_m          smallint CHECK (walk_m BETWEEN 0 AND 1200),
  weight_kg       numeric(5,1) CHECK (weight_kg BETWEEN 20 AND 350),
  smoker          boolean NOT NULL DEFAULT false,
  aerobic_min     smallint CHECK (aerobic_min BETWEEN 10 AND 600),     -- por semana
  strength_times  smallint CHECK (strength_times BETWEEN 1 AND 7),     -- por semana
  protein_g       smallint CHECK (protein_g BETWEEN 20 AND 300),       -- por dia
  breathing_times smallint CHECK (breathing_times BETWEEN 1 AND 12),   -- por dia
  care            text CHECK (length(btrim(care)) BETWEEN 2 AND 1000),
  professional    text CHECK (length(btrim(professional)) BETWEEN 3 AND 160),
  created_by      text NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  outcome         text CHECK (outcome IN ('operou', 'cancelada', 'desistiu', 'piora', 'obito')),
  final_walk_m    smallint CHECK (final_walk_m BETWEEN 0 AND 1200),
  closing_note    text CHECK (length(btrim(closing_note)) BETWEEN 3 AND 1000),
  closed_by       text,
  closed_at       timestamptz,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  FOREIGN KEY (tenant_id, procedure_id) REFERENCES procedures(tenant_id, id),
  CHECK ((kind = 'dispensado') = (reason IS NOT NULL)),
  CHECK (kind = 'dispensado' OR (professional IS NOT NULL AND coalesce(aerobic_min, strength_times, protein_g, breathing_times) IS NOT NULL)),
  CHECK (kind = 'plano' OR closed_at IS NULL),
  CHECK ((closed_at IS NULL) = (closed_by IS NULL) AND (closed_at IS NULL) = (outcome IS NULL))
);
CREATE UNIQUE INDEX prehab_plans_aberto_uq ON prehab_plans (tenant_id, patient_id) WHERE kind = 'plano' AND closed_at IS NULL;
CREATE INDEX prehab_plans_paciente_idx ON prehab_plans (tenant_id, patient_id, created_at DESC);
CREATE INDEX prehab_plans_procedimento_idx ON prehab_plans (tenant_id, procedure_id);

CREATE TABLE prehab_checkins (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES tenants(id),
  plan_id        uuid NOT NULL,
  seen_on        date NOT NULL,
  channel        text NOT NULL CHECK (channel IN ('telefone', 'presencial', 'video')),
  aerobic_min    smallint CHECK (aerobic_min BETWEEN 0 AND 3000),
  strength_times smallint CHECK (strength_times BETWEEN 0 AND 21),
  protein_days   smallint CHECK (protein_days BETWEEN 0 AND 7),
  breathing_days smallint CHECK (breathing_days BETWEEN 0 AND 7),
  smoked         boolean,
  weight_kg      numeric(5,1) CHECK (weight_kg BETWEEN 20 AND 350),
  symptoms       text[] NOT NULL DEFAULT '{}' CHECK (symptoms <@ ARRAY['dor_peito', 'falta_ar', 'tontura', 'queda', 'palpitacao', 'dor_forte']),
  action         text CHECK (length(btrim(action)) BETWEEN 3 AND 500),
  note           text CHECK (length(btrim(note)) BETWEEN 2 AND 1000),
  recorded_by    text NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (tenant_id, plan_id) REFERENCES prehab_plans(tenant_id, id),
  CHECK (cardinality(symptoms) = 0 OR action IS NOT NULL)
);
CREATE INDEX prehab_checkins_plano_idx ON prehab_checkins (tenant_id, plan_id, seen_on DESC, created_at DESC);

-- Esquema de insulina de correção prescrito pelo médico. Um por vez; o novo encerra o anterior.
CREATE TABLE insulin_schemes (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES tenants(id),
  patient_id      uuid NOT NULL,
  reservation_id  uuid NOT NULL,
  insulin         text NOT NULL CHECK (insulin IN ('regular', 'ultrarrapida')),
  every_hours     smallint NOT NULL CHECK (every_hours IN (4, 6, 8, 12)),
  ranges          jsonb NOT NULL CHECK (jsonb_typeof(ranges) = 'array' AND jsonb_array_length(ranges) BETWEEN 1 AND 8),
  note            text CHECK (length(btrim(note)) BETWEEN 2 AND 500),
  professional_id uuid NOT NULL,
  created_by      text NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT clock_timestamp(),
  ended_by        text,
  ended_at        timestamptz,
  end_reason      text CHECK (length(btrim(end_reason)) BETWEEN 3 AND 300),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  FOREIGN KEY (tenant_id, reservation_id) REFERENCES bed_reservations(tenant_id, id),
  FOREIGN KEY (tenant_id, professional_id) REFERENCES professionals(tenant_id, id),
  CHECK ((ended_at IS NULL) = (ended_by IS NULL) AND (ended_at IS NULL) = (end_reason IS NULL))
);
CREATE UNIQUE INDEX insulin_schemes_ativo_uq ON insulin_schemes (tenant_id, patient_id) WHERE ended_at IS NULL;
CREATE INDEX insulin_schemes_reserva_idx ON insulin_schemes (tenant_id, reservation_id);
CREATE INDEX insulin_schemes_medico_idx ON insulin_schemes (tenant_id, professional_id);

-- Medida na beira do leito, com a insulina aplicada. Só recebe depois a conduta da hipoglicemia.
CREATE TABLE inpatient_glucose (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES tenants(id),
  patient_id     uuid NOT NULL,
  reservation_id uuid NOT NULL,
  measured_at    timestamptz NOT NULL,
  value_mgdl     smallint NOT NULL CHECK (value_mgdl BETWEEN 10 AND 900),
  moment         text NOT NULL CHECK (moment IN ('horario', 'apos_refeicao', 'sintoma', 'controle')),
  scheme_id      uuid,
  dose_expected  numeric(4,1),
  dose_given     numeric(4,1) CHECK (dose_given BETWEEN 0 AND 50),
  dose_reason    text CHECK (length(btrim(dose_reason)) BETWEEN 3 AND 300),
  second_checker text CHECK (length(btrim(second_checker)) BETWEEN 3 AND 160),
  recorded_by    text NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT clock_timestamp(),
  hypo_action    text CHECK (hypo_action IN ('glicose_oral', 'glicose_ev', 'glucagon', 'outra')),
  hypo_detail    text CHECK (length(btrim(hypo_detail)) BETWEEN 2 AND 300),
  hypo_by        text,
  hypo_at        timestamptz,
  FOREIGN KEY (tenant_id, patient_id) REFERENCES patients_data(tenant_id, id),
  FOREIGN KEY (tenant_id, reservation_id) REFERENCES bed_reservations(tenant_id, id),
  FOREIGN KEY (tenant_id, scheme_id) REFERENCES insulin_schemes(tenant_id, id),
  CHECK (dose_given IS NULL OR scheme_id IS NOT NULL),
  CHECK (coalesce(dose_given, 0) = 0 OR (value_mgdl >= 70 AND second_checker IS NOT NULL)),
  CHECK ((hypo_at IS NULL) = (hypo_action IS NULL) AND (hypo_at IS NULL) = (hypo_by IS NULL) AND (hypo_at IS NULL OR value_mgdl < 70))
);
CREATE INDEX inpatient_glucose_paciente_idx ON inpatient_glucose (tenant_id, patient_id, measured_at DESC);
CREATE INDEX inpatient_glucose_data_idx ON inpatient_glucose (tenant_id, measured_at);
CREATE INDEX inpatient_glucose_reserva_idx ON inpatient_glucose (tenant_id, reservation_id);
CREATE INDEX inpatient_glucose_esquema_idx ON inpatient_glucose (tenant_id, scheme_id) WHERE scheme_id IS NOT NULL;

DO $$
DECLARE t text; r text;
BEGIN
  FOREACH t IN ARRAY ARRAY['surgery_material_list_items', 'prehab_checkins'] LOOP
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION so_insercao()', t || '_guarda', t);
    EXECUTE format('GRANT SELECT, INSERT ON %I TO ligasystem_app', t);
  END LOOP;
  FOREACH t IN ARRAY ARRAY['surgery_material_lists', 'surgery_material_kits', 'surgery_material_kit_items', 'prehab_plans', 'insulin_schemes', 'inpatient_glucose'] LOOP
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION so_completa()', t || '_guarda', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON %I TO ligasystem_app', t);
  END LOOP;
  FOREACH t IN ARRAY ARRAY['surgery_material_lists', 'surgery_material_list_items', 'surgery_material_kits', 'surgery_material_kit_items', 'prehab_plans', 'prehab_checkins', 'insulin_schemes', 'inpatient_glucose'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant()) WITH CHECK (tenant_id = current_tenant())', t);
    FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN EXECUTE format('REVOKE ALL ON %I FROM %I', t, r); END IF;
    END LOOP;
  END LOOP;
END $$;
