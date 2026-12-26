-- 255: endurecimento — fixa o search_path da trigger de imutabilidade dos documentos assinados
-- (advisor do Supabase: function_search_path_mutable). A função só compara colunas e levanta
-- exceção, não acessa tabela nem função: o search_path vazio é o mais restritivo e correto.

CREATE OR REPLACE FUNCTION signature_requests_imutavel() RETURNS trigger
  LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF OLD.status <> 'pendente' THEN RAISE EXCEPTION 'Documento % já %: não pode ser alterado', OLD.code, OLD.status USING ERRCODE = 'check_violation'; END IF;
  IF NEW.body IS DISTINCT FROM OLD.body OR NEW.body_sha256 IS DISTINCT FROM OLD.body_sha256 OR NEW.patient_id IS DISTINCT FROM OLD.patient_id THEN
    RAISE EXCEPTION 'O texto e o paciente do documento % não mudam', OLD.code USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
