-- =====================================================================================
-- 242 · Plano do hospital (ADR-502)
--  - O plano contratado vira a chave `plano` de tenants.licenses: clinicas, hospitais, hospitais_cc ou hospitais_onco
--    (cumulativos, cada um inclui o anterior). Vem em toda requisição pela autenticação, que já lê licenses.
--  - Hospitais já cadastrados ficam em hospitais_onco (tudo liberado, nada muda para eles); hospital novo também.
--  - Só a plataforma muda o plano (SQL como dono do banco): ligasystem_app não tem UPDATE em tenants (migration 002).
--  - A API barra as rotas dos módulos fora do plano (src/middleware/plano.ts) com 402 PLANO_NAO_CONTRATADO.
-- =====================================================================================

UPDATE tenants SET licenses = licenses || '{"plano": "hospitais_onco"}'::jsonb
 WHERE NOT (licenses ? 'plano') OR licenses->>'plano' NOT IN ('clinicas', 'hospitais', 'hospitais_cc', 'hospitais_onco');

ALTER TABLE tenants ALTER COLUMN licenses SET DEFAULT '{"agendamento": true, "whatsapp": true, "plano": "hospitais_onco"}'::jsonb;

ALTER TABLE tenants ADD CONSTRAINT tenants_licenses_plano_chk
  CHECK (licenses->>'plano' IN ('clinicas', 'hospitais', 'hospitais_cc', 'hospitais_onco'));

COMMENT ON CONSTRAINT tenants_licenses_plano_chk ON tenants IS
  'Plano contratado (ADR-502): clinicas < hospitais < hospitais_cc < hospitais_onco. Mudar só pela plataforma: UPDATE tenants SET licenses = jsonb_set(licenses, ''{plano}'', ''"hospitais"'') WHERE slug = ...';
