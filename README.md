# Logzz02 — site + API (0.2.1)

- Site e API no mesmo endereço: https://logzz02.linkportal.workers.dev/
  (index, /vendas/, /admin-configuracoes.html e /api/*), Worker `logzz02`
  servindo tudo direto do Neon Logzz (projeto `sparkling-moon-91414118`,
  banco `neondb`), sem Worker `-api` separado.
- API genérica do framework-renato (`framework-renato/api/generica.cjs`,
  cópia neste repo): `GET /api/health`, `GET /api/versao`,
  `GET|POST /api/dados/:tabela` (pública só `produtos`; escrita com
  token Admin; `configurar` bloqueada), `GET|POST /api/configurar` e
  objetos com métodos próprios em `/api/objeto/:nome/:metodo`
  (registro em `/api/objetos`): `Produtos.listar` público e
  `Vendas.resumo` só Admin — ver `objetos.cjs`.
- Admin de Configurações: a tela abre mostrando o estado real da
  tabela `configurar` (A–F “Configurada ✓”, sem valor) sem pedir as
  chaves de novo; o Token do Admin (letra A, já salvo) só é preciso
  para salvar uma chave nova/trocada ou “Aplicar nas plataformas”,
  que grava `DATABASE_URL`/`ADMIN_TOKEN` como secrets do Worker
  `logzz02`. Nenhuma chave neste repo nem na tela.
- `logzz02-api` absorvido em 27/12/2026: virou só redirecionamento
  308 para o mesmo caminho em `logzz02` (`worker-api-absorvido.js`),
  sem secrets e sem banco, para nenhum link salvo quebrar.
  Dependências conferidas antes: o único service binding para ele
  era o do próprio `logzz02` (removido na 0.2.0).
- Código: `worker.js` gerado por `node gerar-worker.cjs` (páginas
  index/vendas/admin + framework embutido). Páginas não embutidas
  (login/cadastro/produtos) são buscadas no GitHub Pages do logzz01
  como reserva.
- `/vendas/` (0.2.1, 27/12/2026): página real Casa Prática, venda
  sem aparecer, sem WhatsApp de exemplo — Aspirador de Pó Portátil
  R$ 139,99 (frete grátis, paga na entrega, comissão R$ 56,00) e
  Progressiva Vegetal Creme R$ 150,00 (frete grátis, paga na
  entrega, comissão R$ 67,50), botões direto para os checkouts
  Logzz `entrega.logzz.com.br/pay/memgnygdg/oxnro-1-unidade` e
  `entrega.logzz.com.br/pay/memknl6wl/nova-oferta--01-prog-sem-entrega-garantida-1907`
  (HTTP 200 e preços conferidos ao vivo antes de publicar).
  Comissão não aparece na página pública.
- A chave Logzz embutida no repo público logzz01 continua pendente
  de rotação pelo Renato (não copiada para cá).
