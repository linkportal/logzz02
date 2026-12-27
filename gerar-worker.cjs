// Gera o worker.js do Logzz02 a partir da API genérica do
// framework-renato (cópia em framework-renato/api/): site + API no
// mesmo Worker `logzz02`, direto no Neon Logzz — sem Worker -api.
// Uso: node gerar-worker.cjs   (reescreve ./worker.js)
// Secrets do Worker (nunca no código): DATABASE_URL, ADMIN_TOKEN —
// aplicados pela automação/botão Aplicar a partir da configurar A–F.
'use strict';
const fs = require('fs');
const path = require('path');
const { montarWorker } = require('./framework-renato/api/servidor.cjs');
const { objetos } = require('./objetos.cjs');

const VERSAO = '0.4.0';
const ler = (p) => fs.readFileSync(path.join(__dirname, p), 'utf8');

// Serializa o registro de objetos como código (função não vai em JSON).
function objetosComoCodigo(registro) {
  const partes = [];
  for (const [nome, metodos] of Object.entries(registro)) {
    const ms = [];
    for (const [metodo, def] of Object.entries(metodos)) {
      const d = typeof def === 'function'
        ? { publico: false, descricao: '', executar: def } : def;
      ms.push(metodo + ': { publico: ' + Boolean(d.publico) +
        ', descricao: ' + JSON.stringify(d.descricao || '') +
        ', executar: ' + d.executar.toString() + ' }');
    }
    partes.push(nome + ': { ' + ms.join(', ') + ' }');
  }
  return '{ ' + partes.join(', ') + ' }';
}

const config = {
  servico: 'logzz02',
  versao: VERSAO,
  urlSite: 'https://logzz02.linkportal.workers.dev/',
  codigoZip: 'https://github.com/linkportal/logzz02/archive/refs/heads/main.zip',
  // usuarios/users (senha/CPF) fora da API; configurar sempre bloqueada.
  tabelas: ['produtos', 'links_afiliado', 'vendas', 'comissoes',
    'configuracao_empresa', 'settings'],
  publicas: ['produtos'],
  paginas: {
    index: ler('index.html'),
    vendas: ler('vendas/index.html'),
    admin: ler('admin-configuracoes.html'),
  },
  rotas: {
    '/': 'index', '/index.html': 'index',
    '/vendas': 'vendas', '/vendas/': 'vendas',
    '/vendas/index.html': 'vendas',
    '/admin': 'admin', '/admin-configuracoes.html': 'admin',
  },
  // Páginas não embutidas (login/cadastro/produtos) da versão anterior.
  paginaReservaBase: 'https://linkportal.github.io/logzz01',
  objetosCodigo: objetosComoCodigo(objetos),
};

if (require.main === module) {
  const codigo = montarWorker(config);
  fs.writeFileSync(path.join(__dirname, 'worker.js'), codigo);
  console.log('worker.js gerado:', codigo.length, 'bytes, versão', VERSAO);
}
module.exports = { config, VERSAO, objetosComoCodigo };
