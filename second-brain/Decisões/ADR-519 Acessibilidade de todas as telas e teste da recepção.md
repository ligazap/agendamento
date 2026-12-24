---
tipo: decisao
status: aceita
data: 2026-12-24
projeto: "[[LigaSystem]]"
tags: [adr, acessibilidade, testes, ci, agendamento]
---
# ADR-519: Acessibilidade de todas as telas, teste de tela da recepção e ids criados pelo JS

## Contexto
Próxima leva escolhida pelo Rauan: acessibilidade de todas as telas, teste de tela da recepção e ids repetidos criados pelo JS.

O levantamento com o axe (WCAG 2.1 AA) nas 332 telas, nos temas claro e escuro, achou problemas em 420 das 664 combinações:
- 142 selects sem nome, em 115 telas;
- 68 campos sem rótulo, em 64 telas;
- 51 campos de busca de paciente com `aria-expanded` sem papel de combobox (do ADR-516);
- contraste em 17 telas.

## Decisão
- **`public/rotulos.js`:** os campos sem nome acessível ganham um `aria-label`. O nome sai, nesta ordem:
  1. do sufixo do id depois do prefixo do módulo (`stSituacao` → "Situação", `kcDe` → "Data inicial", `bfDias` → "Período (dias)") ou do `name`;
  2. do placeholder;
  3. da primeira opção.

  Vale para o HTML e para o que o JS cria depois (MutationObserver).
- **Busca de paciente:** os campos ganham `role="combobox"`.
- **Contraste:**
  - `--accent` do tema claro passou de #0e8fb3 (3,75:1) para #0a7391 (5,4:1 no branco). Isso corrige links, títulos de grupo, "Novo…" dos blocos recolhidos e a ordenação das tabelas.
  - Botão de perfil ativo no escuro.
  - Fundo fixo do título de perspectiva do BSC.
  - Mapa de ocupação: texto escuro sobre o calor claro.
  - Contadores da grade (livres, ocupadas, bloqueadas).
- **Menu "Ações" da grade:** a coluna fixa das linhas de baixo cobria a lista, e "Falta" e "Cancelar" ficavam inalcançáveis.
  A célula do menu aberto sobe de camada. Era um defeito do ADR-515.
- **Teste de tela:**
  - Seção 5 (recepção pela grade): agendar → Confirmar → Check-in → Realizado ("Atendido"); outro → Falta ("Faltou"); outro →
    Cancelar (sai da grade). Cada agendamento é achado pelo protocolo.
  - Seção 6 (todas as telas): em cada uma, o axe completo no claro e o contraste no escuro, e os ids repetidos depois de abri-la.
  - `UI_SO` escolhe as seções.
  - No CI, a seção 6 roda num job próprio ("telas", ~15 min), em paralelo. Localmente: `CHECK_UI=1` (sem a varredura) ou
    `CHECK_UI=todas`.

## Observação (não mudado)
- "Realizado" libera o horário: a regra de não sobrepor agendamentos vale só para agendado, confirmado e em atendimento. Faz
  sentido quando a consulta termina antes, mas o sistema também aceita marcar "Realizado" num agendamento futuro, e o horário
  volta a ser oferecido.
- Bloquear isso pede uma decisão e mexe na API, sem migration (só a validação da troca de situação).

## Consequências
- Sem migration.
- Cache v25, Novidades 2026-12-z.
