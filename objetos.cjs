// Objetos do Logzz02 na API genérica do framework-renato: cada objeto
// tem seus métodos próprios, chamados por /api/objeto/:nome/:metodo
// (registro em /api/objetos). Método recebe { sql, args, env, admin }.
// As funções são autossuficientes (só o contexto) porque o
// gerar-worker.cjs as embute no Worker pelo código-fonte.
'use strict';

const objetos = {
  Produtos: {
    listar: {
      publico: true,
      descricao: 'Produtos do catálogo Logzz02 (Neon Logzz)',
      executar: async ({ sql, args }) => sql(
        'select id, nome, descricao, preco, preco_promocional, estoque,' +
        ' categoria, imagem_url, ativo, comissao_percentual' +
        ' from produtos order by id limit $1',
        [Math.min(Math.max(Number(args.limite) || 100, 1), 1000)]),
    },
  },
  Vendas: {
    resumo: {
      publico: false,
      descricao: 'Resumo de vendas e comissões (só Admin)',
      executar: async ({ sql }) => {
        const vendas = await sql(
          'select count(*)::int as total,' +
          ' coalesce(sum(valor),0) as valor_total,' +
          ' coalesce(sum(comissao_valor),0) as comissao_total from vendas',
          []);
        const comissoes = await sql(
          'select count(*)::int as total,' +
          ' coalesce(sum(valor),0) as valor_total from comissoes', []);
        return { vendas: vendas[0], comissoes: comissoes[0] };
      },
    },
  },
};

module.exports = { objetos };
