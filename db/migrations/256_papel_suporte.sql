-- 256: papel "suporte" — acesso amplo (espelha o admin), mas sempre auditável.
-- O suporte é um papel de login normal: visível na gestão de usuários, preso ao
-- tenant pela RLS como qualquer usuário, e com toda ação gravada em audit_logs
-- (append-only) com o sufixo "(suporte)" no autor. Nada de acesso oculto.
ALTER TYPE api_role ADD VALUE IF NOT EXISTS 'suporte';
