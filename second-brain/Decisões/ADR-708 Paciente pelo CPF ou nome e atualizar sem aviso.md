---
tipo: decisao
status: aceita
data: 2026-12-29
projeto: "[[Croft]]"
tags: [adr, interface, busca, prontuario]
---
# ADR-708: Paciente pelo CPF ou nome e atualizar sem aviso

Substitui a ADR-386 (aviso de alterações não salvas) e ajusta a ADR-516 (busca) e a ADR-680 (nova guia).

## Contexto
- Os campos de paciente aceitavam CPF e nome, mas depois da escolha mostravam só o prontuário, e a busca exigia o acento certo e as palavras na ordem.
- Atualizar a página abria "Sair do site?" sempre que um formulário tinha algo digitado.
- O menu abria o Prontuário e o Consultório em outra guia.
- Consultas esquecidas "em atendimento" há dias contavam como próximos agendamentos.
- O filtro por CPF de duas listas (pertences e consulta de resultado) não achava ninguém: `'\D'` num texto do JavaScript vira `'D'`, e a pontuação não saía. No totem, o documento de estrangeiro com espaço tinha o mesmo defeito. Cinco listas só filtravam pelo nome.

## Decisão
- **Busca, nesta ordem:** CPF (inteiro ou parte), nome (inteiro ou algumas palavras, sem ligar para acento; vale o nome social) e, por último, o prontuário exato ou só o número dele. O nome igual ao digitado vem primeiro.
- **Campo:** mostra o nome, com o CPF mascarado e o prontuário ao lado. `el.value` e o envio do formulário continuam com o prontuário, então nenhuma tela mudou (`public/pacbusca.js`).
- **Atualizar a página:** sem aviso. O que foi digitado volta sozinho, agora também nos campos sem id dos formulários fixos. A cópia de segurança em andamento ainda avisa, porque sair a interrompe.
- **Menu:** Prontuário e Consultório abrem na mesma guia. Os documentos (atestado, receita etc.) e os botões que levam ao prontuário continuam em outra guia.
- **"Falta concluir":** consulta "em atendimento" de dia que já passou sai dos próximos e ganha aviso próprio. O sistema não conclui sozinho.

## Consequências
- Sem migration.
- O rascunho fica na guia do navegador: fechar a guia o descarta.
