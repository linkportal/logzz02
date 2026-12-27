# Como restaurar o backup — Logzz02

Backup padrão Motos03 (desde a 0.4.0, 27/12/2026). O pacote completo
fica na máquina do Renato em `Logzz02\_Bak\backup-completo-AAAA-MM-DD\`
com: arquivo do banco (`.json`), zip do código, `schema.sql`,
este `COMO-RESTAURAR.md` e `MANIFESTO.md` (contagens + SHA-256).

## O que entra e o que fica fora

- Entra: todas as tabelas de dados do Neon Logzz (produtos,
  links_afiliado, vendas, comissoes, configuracao_empresa, settings,
  usuarios e as demais que existirem no banco).
- Fica fora, de propósito: a tabela `configurar` (chaves A–F — elas
  se recadastram em Admin → Configurações), colunas de senha/token
  (`senha_hash`, `password` etc.), tabelas de sessão e, na `settings`,
  qualquer chave com cara de segredo.

## Restaurar os dados (caminho normal)

1. Abra o Admin: https://logzz02.linkportal.workers.dev/admin
   (em desenvolvimento o acesso direto entra sem senha; em produção,
   cole o Token do Admin, letra A).
2. No cartão **Backup**, escolha o arquivo `.json` do pacote em
   "Restaurar backup" e clique **Restaurar**. Confirme.
3. A restauração entra **por id, sem apagar nada**: registro que já
   existe é atualizado nos campos do arquivo, registro novo entra.
   Senha atual nunca é sobrescrita; usuário novo restaurado nasce
   sem senha utilizável e precisa redefinir a senha.
4. Confira o resumo na tela (novos/atualizados por tabela) e as
   contagens do cartão Backup.

## Restaurar o código

1. Descompacte o zip do código do pacote (ou baixe de novo pelo
   botão "Baixar código (.zip)" do Admin / GitHub
   `linkportal/logzz02`).
2. Gere e publique o Worker preservando os secrets:
   `node gerar-worker.cjs && node publicar.cjs`
   (a automação lê a `configurar` A–F e reaplica
   `DATABASE_URL`/`ADMIN_TOKEN` como secrets — nenhum valor no código).
3. Confira https://logzz02.linkportal.workers.dev/api/health
   (versão + "neon conectado").

## Banco novo do zero (só se o Neon se perder)

1. Crie o projeto/banco no Neon e rode o `schema.sql` do pacote
   nele (cria as tabelas, chaves primárias e ligações).
2. Recadastre as chaves A–F em Admin → Configurações (uma por vez,
   cada uma com seu Salvar) e clique **Aplicar nas plataformas**.
3. Restaure o `.json` pelo cartão Backup, como acima.

## Rotina

O cartão Backup avisa quando o último backup passou de **7 dias**
(ou nunca foi feito). Baixe um novo e guarde na pasta da letra F
(`PASTA_BACKUP`), numa subpasta `backup-completo-AAAA-MM-DD`.
