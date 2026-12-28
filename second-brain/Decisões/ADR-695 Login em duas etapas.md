---
tipo: decisao
status: aceita
data: 2026-12-28
projeto: "[[Croft]]"
tags: [adr, seguranca, acesso]
---
# ADR-695: Login em duas etapas

## Contexto
Quem descobria a senha de alguém entrava no sistema. A lista de sessões abertas, com opção de encerrar, já existia em Minha conta → Meus acessos.

## Decisão
- Código do aplicativo autenticador (TOTP, RFC 6238), feito com `node:crypto`: gratuito, sem SMS e sem serviço externo. O QR usa a biblioteca `qrcode`, que já estava no projeto.
- Cada pessoa liga a sua em Minha conta. O administrador pode exigir de administradores e suporte ou de todos, depois de ligar a própria. Quem ainda não cadastrou só alcança a tela do cadastro.
- A senha certa abre um desafio de 5 minutos; a sessão nasce depois do código. 5 tentativas por login e 10 códigos errados em 15 minutos por pessoa. Um código não vale duas vezes.
- 8 códigos de recuperação de um uso, guardados em hash. O administrador zera as duas etapas de quem perdeu tudo, com motivo.
- Ligar encerra as outras sessões da pessoa. O login pelo provedor (SSO) e as chaves de API não passam pelo código.
- A troca da chave de cifra (`private.pii_rotacionar`) passa a achar sozinha todas as colunas `_enc`. A lista fixa tinha ficado sem os responsáveis financeiros, as notas fiscais e as linhas importadas, e um pedido de ligação encerrado impedia a troca.

## Alternativas descartadas
- **Código por SMS ou WhatsApp**: tem custo e depende de outro serviço no ar.
- **"Lembrar deste computador"**: os computadores do hospital são compartilhados.
- **Chave física ou biometria (passkey)**: pode vir depois; o código funciona em qualquer celular.

## Consequências
- Migration 284. Se o único administrador perder o celular e os códigos, outra pessoa com acesso ao banco precisa zerar: recomenda-se ter dois administradores.
