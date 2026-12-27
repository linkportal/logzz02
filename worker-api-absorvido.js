// logzz02-api — ABSORVIDO pelo logzz02 em 27/12/2026 (0.2.0).
// O Worker logzz02 serve site + API genérica direto no Neon Logzz;
// este endereço antigo só redireciona (308, preserva método e corpo)
// para o mesmo caminho em logzz02, para nenhum link salvo quebrar.
// Sem secrets e sem banco: a API de verdade é o logzz02.
// Dependências conferidas antes de desligar: o único service binding
// para logzz02-api era o do próprio logzz02 (removido na 0.2.0);
// Dinka02 só citava a base sem chamar (produtosUrl: null).
export default {
  async fetch(req) {
    const url = new URL(req.url);
    const destino = 'https://logzz02.linkportal.workers.dev' +
      url.pathname + url.search;
    return Response.redirect(destino, 308);
  },
};
