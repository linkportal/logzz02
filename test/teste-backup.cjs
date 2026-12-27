// Testes do backup padrão Motos03 no Logzz02 (api/backup.cjs +
// rota na API genérica): exporta todas as tabelas de dados menos
// configurar/credenciais, restaura por id sem apagar (senha atual
// nunca sobrescrita), aviso de 7 dias e acesso direto/token.
// SQL falso — nenhum banco/Worker real é tocado.
// Rodar: node test/teste-backup.cjs
'use strict';
const assert = require('assert');
const path = require('path');
const API = path.join(__dirname, '..', 'framework-renato', 'api');
const { criarBackup } = require(path.join(API, 'backup.cjs'));
const { criarApiGenerica } = require(path.join(API, 'generica.cjs'));

let passou = 0;
async function ok(nome, fn) { await fn(); passou++; console.log('ok -', nome); }

const COLUNAS = [
  ['configurar', 'chave', 'text', 'NO'], ['configurar', 'valor', 'text', 'YES'],
  ['produtos', 'id', 'uuid', 'NO'], ['produtos', 'nome', 'text', 'NO'],
  ['settings', 'key', 'text', 'NO'], ['settings', 'value', 'text', 'NO'],
  ['usuarios', 'id', 'uuid', 'NO'], ['usuarios', 'nome', 'text', 'NO'],
  ['usuarios', 'senha_hash', 'text', 'NO'],
  ['vendas', 'id', 'uuid', 'NO'], ['vendas', 'produto_id', 'uuid', 'YES'],
  ['vendas', 'valor', 'numeric', 'NO'],
].map(([table_name, column_name, data_type, is_nullable]) =>
  ({ table_name, column_name, data_type, is_nullable, column_default: null }));

function sqlFalso(registro) {
  return async (env, query, params) => {
    registro.push({ query, params });
    if (query.includes('information_schema.columns')) return COLUNAS;
    if (query.includes("'PRIMARY KEY'"))
      return ['configurar:chave', 'produtos:id', 'settings:key',
        'usuarios:id', 'vendas:id'].map((s) => {
        const [table_name, column_name] = s.split(':');
        return { table_name, column_name };
      });
    if (query.includes("'FOREIGN KEY'"))
      return [{ tabela: 'vendas', depende_de: 'produtos' }];
    if (query.includes('json_agg')) {
      assert.ok(!query.includes('senha_hash'), 'senha fora do export');
      assert.ok(!query.includes('from configurar'), 'configurar fora');
      return [
        { tabela: 'produtos', linhas: [{ id: 'p1', nome: 'Aspirador' }] },
        { tabela: 'settings', linhas: [] },
        { tabela: 'usuarios', linhas: [{ id: 'u1', nome: 'Renato' }] },
        { tabela: 'vendas', linhas: [{ id: 'v1', produto_id: 'p1', valor: 10 }] },
      ];
    }
    if (query.includes('count(*)::int as n'))
      return [{ tabela: 'produtos', n: 1 }, { tabela: 'settings', n: 0 },
        { tabela: 'usuarios', n: 1 }, { tabela: 'vendas', n: 1 }];
    if (query.includes("key = 'backup_last_export'")) return [];
    if (query.startsWith('insert into settings')) return [];
    if (query.startsWith('insert into ') && query.includes('do nothing'))
      return [{ id: 'novo' }];
    if (query.startsWith('update ')) return [{ id: 'existente' }];
    throw new Error('SQL inesperado: ' + query);
  };
}
const req = (corpo, cab) => new Request('http://localhost/api/backup', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', ...(cab || {}) },
  body: JSON.stringify(corpo) });

(async () => {
  const registro = [];
  const backup = criarBackup({ servico: 'logzz02', versao: '0.4.0',
    codigoZip: 'https://exemplo/codigo.zip',
    sql: sqlFalso(registro),
    autorizar: async (r) => r.headers.get('x-admin-token') === 'token-teste' });
  const env = {};

  await ok('sem Admin: 401', async () => {
    const r = await backup.tratar(req({ action: 'status' }), env);
    assert.strictEqual(r.status, 401);
  });

  await ok('status: contagens sem configurar, vencido sem backup', async () => {
    const r = await backup.tratar(
      req({ action: 'status' }, { 'x-admin-token': 'token-teste' }), env);
    const d = await r.json();
    assert.strictEqual(r.status, 200);
    assert.deepStrictEqual(d.tables.map((t) => t.table),
      ['produtos', 'settings', 'usuarios', 'vendas']);
    assert.strictEqual(d.total_rows, 3);
    assert.strictEqual(d.vencido, true);
    assert.strictEqual(d.ultimo_backup, null);
    assert.strictEqual(d.codigo_zip, 'https://exemplo/codigo.zip');
  });

  await ok('export: payload completo, sem configurar nem senha', async () => {
    const r = await backup.tratar(
      req({ action: 'export' }, { 'x-admin-token': 'token-teste' }), env);
    const d = await r.json();
    assert.strictEqual(d.payload.app, 'logzz02-backup');
    assert.strictEqual(d.total_rows, 3);
    assert.ok(!('configurar' in d.payload.tables));
    assert.ok(!JSON.stringify(d.payload).includes('senha_hash'));
    assert.ok(registro.some((q) => q.query.startsWith('insert into settings')),
      'registra data do último backup');
  });

  await ok('import: por id, sem apagar, senha não volta nem sobrescreve', async () => {
    registro.length = 0;
    const payload = { app: 'logzz02-backup', tables: {
      configurar: [{ chave: 'ADMIN_TOKEN', valor: 'x' }],
      usuarios: [{ id: 'u1', nome: 'Renato 2', senha_hash: 'hash-velho' }],
      produtos: [{ id: 'p1', nome: 'Aspirador 2' }],
      tabela_que_nao_existe: [{ id: 1 }],
    } };
    const r = await backup.tratar(req({ action: 'import', payload },
      { 'x-admin-token': 'token-teste' }), env);
    const d = await r.json();
    assert.strictEqual(r.status, 200);
    assert.deepStrictEqual(d.ignoradas.sort(),
      ['configurar', 'tabela_que_nao_existe']);
    const inserts = registro.filter((q) => q.query.startsWith('insert into '));
    const updates = registro.filter((q) => q.query.startsWith('update '));
    assert.ok(inserts.every((q) => q.query.includes('do nothing')));
    assert.ok(!registro.some((q) => /delete|truncate/i.test(q.query)),
      'nunca apaga');
    const insUsuarios = inserts.find((q) => q.query.includes('into usuarios'));
    const linhasIns = JSON.parse(insUsuarios.params[0]);
    assert.strictEqual(linhasIns[0].senha_hash, 'backup-sem-senha-redefinir',
      'usuário novo nasce sem senha utilizável');
    const updUsuarios = updates.find((q) => q.query.startsWith('update usuarios'));
    assert.ok(!updUsuarios.query.includes('senha_hash'),
      'update não toca na senha atual');
    assert.strictEqual(d.results.usuarios.inserted, 1);
    assert.strictEqual(d.results.usuarios.updated, 1);
  });

  await ok('rota na API genérica: /api/backup exige Admin', async () => {
    const loja = { listar: async () => new Map(),
      salvar: async () => {} };
    const api = criarApiGenerica({ servico: 'logzz02', versao: '0.4.0',
      tabelas: ['produtos'], publicas: ['produtos'], objetos: {},
      codigoZip: 'https://exemplo/codigo.zip',
      sqlImpl: sqlFalso([]), lojaConfigurar: loja });
    let r = await api.tratar(req({ action: 'status' }),
      { DATABASE_URL: 'postgres://falso', ADMIN_TOKEN: 'token-teste' });
    assert.strictEqual(r.status, 401);
    r = await api.tratar(req({ action: 'status' },
      { 'x-admin-token': 'token-teste' }),
      { DATABASE_URL: 'postgres://falso', ADMIN_TOKEN: 'token-teste' });
    assert.strictEqual(r.status, 200);
    const d = await r.json();
    assert.strictEqual(d.total_tables, 4);
  });

  console.log('\n' + passou + ' testes passaram.');
})().catch((e) => { console.error('FALHOU:', e); process.exit(1); });
