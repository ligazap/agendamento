---
tipo: decisao
status: aceita
data: 2026-12-28
projeto: "[[Croft]]"
tags: [adr, seguranca, backup]
---
# ADR-696: Cópia de segurança

## Contexto
O plano gratuito do Supabase não oferece backup para baixar. Um projeto apagado ou corrompido levaria tudo.

## Decisão
- O administrador (login de pessoa, senha reconfirmada e o código das duas etapas, se usa) gera um arquivo `.croft` com todas as tabelas do hospital, lidas pelo catálogo do banco: tabela nova entra sozinha.
- O navegador comprime e cifra (PBKDF2-SHA256 com 600 mil iterações e AES-256-GCM por bloco). A senha da cópia nunca vai ao servidor, e o arquivo não fica no sistema: só o registro de quem gerou, o tamanho e o hash. Arquivo cortado ou alterado não abre.
- CPF, telefone e outros campos cifrados pela chave do banco saem abertos dentro do arquivo cifrado. Se saíssem com a cifra do banco, perder o banco inutilizaria a cópia.
- Não saem: senhas, segredos das duas etapas, do SSO e dos webhooks, sessões.
- "Testar arquivo" decifra tudo e compara com o resumo. Meu dia avisa o administrador depois de 7 dias sem cópia.
- `node scripts/copia.mjs testar | abrir | restaurar` (senha em `CROFT_COPIA_SENHA`). Restaurar exige um banco só com as migrations e um usuário que possa desligar gatilhos na carga (no Supabase, o `postgres`). Tudo entra numa transação, com senha provisória para os administradores e os webhooks desligados. O e2e restaura e compara linha a linha.

## Alternativas descartadas
- **Backup automático em nuvem**: exigiria uma conta e uma credencial guardada no sistema.
- **Uma leitura única e congelada do banco**: não cabe no limite de tempo do servidor gratuito. As partes são lidas em sequência, e as tabelas que apontam para outras vão primeiro, para não sobrar referência perdida.

## Consequências
- Migration 285. Sem a senha da cópia, ninguém abre o arquivo.
- O que mudar durante a geração pode entrar em parte. Prefira um horário calmo.
- O arquivo é montado na memória do navegador: com muitas fotos e anexos, use um computador, não o celular.
