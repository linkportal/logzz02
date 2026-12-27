# Logzz02 — site + API (0.1.0)

- Site: https://logzz02.linkportal.workers.dev/ (index, /vendas/, /admin-configuracoes.html)
- API no mesmo endereço: /api/* encaminha para o Worker logzz02-api (service binding),
  que continua intacto: https://logzz02-api.linkportal.workers.dev/api/health
- Código: worker.js (páginas embutidas gzip/base64 a partir de index.html,
  vendas/index.html e admin-configuracoes.html, vindas do repo linkportal/logzz01
  @093d628f com a marca ajustada para Logzz02). Páginas não embutidas
  (login/cadastro/produtos) são buscadas no GitHub Pages do logzz01 como reserva.
- Causa do 404 em 27/12/2026: o repo antigo linkportal/logzz virou
  linkportal/logzz01 (Pages só em /logzz01/) e linkportal/logzz02 foi criado
  vazio, sem GitHub Pages; não existia Worker logzz02, só logzz02-api (só API).
- Atenção: vendas/index.html é a página que já estava no repo (Barbeador 3 em 1)
  com WhatsApp de exemplo 5511999999999 e botão de oferta sem checkout —
  trocar pelo produto/checkout real antes de divulgar.
- Nenhuma chave neste repo. A chave Logzz embutida no repo público logzz01
  continua pendente de rotação pelo Renato (não copiada para cá).
