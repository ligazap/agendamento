-- =====================================================================================
-- 278 · "Sem lembretes" vale para os lembretes de verdade (ADR-681)
-- O filtro do ADR-552 só achava o paciente quando o evento trazia o id dele, e nenhum lembrete traz: quem pediu para não
-- receber continuava recebendo. Agora o paciente vem também do agendamento ou do prontuário (único no hospital).
-- =====================================================================================
CREATE OR REPLACE FUNCTION outbox_contato_paciente() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  d jsonb := NEW.payload; pid text; ag text;
  re constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
BEGIN
  pid := coalesce(d->'paciente'->>'id', d->>'paciente_id', d->>'patient_id');
  IF pid ~ re THEN
    NEW.patient_id := pid::uuid;
  ELSE
    ag := coalesce(d->'agendamento'->>'id', CASE WHEN NEW.event_type LIKE 'appointment.%' THEN d->>'id' END);
    IF ag ~ re THEN
      SELECT a.patient_id INTO NEW.patient_id FROM appointments a WHERE a.id = ag::uuid AND a.tenant_id = NEW.tenant_id;
    END IF;
    IF NEW.patient_id IS NULL AND d->'paciente'->>'prontuario' IS NOT NULL THEN
      SELECT p.id INTO NEW.patient_id FROM patients_data p WHERE p.tenant_id = NEW.tenant_id AND p.medical_record = d->'paciente'->>'prontuario';
    END IF;
  END IF;
  IF NEW.patient_id IS NULL THEN RETURN NEW; END IF;
  IF NEW.event_type IN ('appointment.reminder','appointment.same_day_reminder','appointment.companion_reminder','follow_up.due','appointment.aftercare')
     AND EXISTS (SELECT 1 FROM patient_contact_prefs c WHERE c.tenant_id = NEW.tenant_id AND c.patient_id = NEW.patient_id AND c.no_reminders) THEN
    INSERT INTO patient_message_suppressions (tenant_id, patient_id, event_type, reason)
    SELECT NEW.tenant_id, NEW.patient_id, NEW.event_type, 'sem_lembretes'
     WHERE NOT EXISTS (SELECT 1 FROM patient_message_suppressions s WHERE s.tenant_id = NEW.tenant_id AND s.patient_id = NEW.patient_id
                         AND s.event_type = NEW.event_type AND s.created_at > now() - interval '1 minute');
    RETURN NULL;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION outbox_contato_paciente() FROM PUBLIC;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN EXECUTE format('REVOKE ALL ON FUNCTION outbox_contato_paciente() FROM %I', r); END IF;
  END LOOP;
END $$;
