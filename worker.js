// logzz02 Worker 0.2.0 — gerado pelo framework-renato (api/servidor.cjs). Não edite aqui.
const __neon = (() => {
// Cliente Neon Postgres via endpoint SQL HTTP — sem dependências.
// Mesmo código no Node local e no Cloudflare Worker.
// A connection string vem só do ambiente/secret (DATABASE_URL):
// nunca no código, nunca no chat, nunca em log.
'use strict';

async function sqlNeon(env, query, params) {
  if (!env || !env.DATABASE_URL) {
    throw Object.assign(new Error('DATABASE_URL não configurada no servidor'), { status: 503 });
  }
  const u = new URL(env.DATABASE_URL);
  const r = await fetch('https://' + u.host + '/sql', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Neon-Connection-String': env.DATABASE_URL },
    body: JSON.stringify({ query, params: params || [] }),
  });
  const texto = await r.text();
  let dados = null;
  try { dados = JSON.parse(texto); } catch { /* resposta não-JSON */ }
  if (!r.ok) {
    const msg = (dados && (dados.message || dados.error)) || ('Neon HTTP ' + r.status);
    throw Object.assign(new Error(msg), { status: 502 });
  }
  return (dados && dados.rows) || [];
}


return { sqlNeon };
})();
const __configurar = (() => {
// Admin de Configurações — padrão Renato.
// Ele coloca cada chave na tela, uma por vez; o sistema guarda na tabela
// `configurar` do projeto Neon DESTE projeto (criptografada AES-256-GCM
// quando há CHAVE_INTERNA no servidor) e usa internamente: gravar secrets
// no Cloudflare, conectar no Neon etc. Valor nunca volta para a tela,
// nunca vai para o chat, nunca aparece em cartão de aprovação.
//
// Rotas:
//   GET  /api/configurar          -> catálogo + estado (só configurada/não)
//   POST /api/configurar          -> { nome, valor } salva UMA chave
//   POST /api/configurar/aplicar  -> grava DATABASE_URL/ADMIN_TOKEN como
//                                    secrets do Worker via API Cloudflare
//
// Acesso: o GET devolve SÓ o estado (configurada/não, catálogo público
// A–F) e por isso abre sem token — a tela mostra o que já está salvo em
// vez de pedir tudo de novo (27/12/2026). Valor nunca sai. Salvar e
// Aplicar exigem token Admin quando ADMIN_TOKEN existe no servidor ou já
// foi salvo na configurar. Sem nenhum token ainda (primeira vez), entra
// em modo inicial: permite salvar as primeiras chaves e depois trava.
'use strict';

const CATALOGO = [
  { letra: 'A', nome: 'ADMIN_TOKEN', segredo: true,
    rotulo: 'Token do Admin — a senha que libera gravar dados neste projeto',
    ondePegar: 'Você inventa um token forte (só você sabe) e cola aqui',
    link: null },
  { letra: 'B', nome: 'DATABASE_URL', segredo: true,
    rotulo: 'Endereço do banco de dados Neon deste projeto',
    ondePegar: 'Neon → projeto deste sistema → Connect → copiar a connection string',
    link: 'https://console.neon.tech' },
  { letra: 'C', nome: 'NEON_API_KEY', segredo: true,
    rotulo: 'Chave da conta Neon — serve para criar/alterar bancos e tabelas',
    ondePegar: 'Neon → Account settings → API keys → Create new API key',
    link: 'https://console.neon.tech' },
  { letra: 'D', nome: 'CLOUDFLARE_API_TOKEN', segredo: true,
    rotulo: 'Chave da conta Cloudflare — serve para publicar o site e gravar os segredos automaticamente',
    ondePegar: 'Cloudflare → My Profile → API Tokens → Create Token → permissão Workers Scripts: Edit',
    link: 'https://dash.cloudflare.com/profile/api-tokens' },
  { letra: 'E', nome: 'CLOUDFLARE_ACCOUNT_ID', segredo: false,
    rotulo: 'Número da conta Cloudflare — não é senha, só identifica a conta',
    ondePegar: 'Cloudflare → Workers & Pages → coluna da direita mostra o Account ID',
    link: 'https://dash.cloudflare.com' },
  { letra: 'F', nome: 'PASTA_BACKUP', segredo: false,
    rotulo: 'Pasta de backup na sua máquina',
    ondePegar: 'Caminho da pasta, ex.: C:\\Dados\\...\\_Bak',
    link: null },
];

function json(status, corpo) {
  return new Response(JSON.stringify(corpo), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Admin-Token',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS' },
  });
}
const erro = (status, msg) => Object.assign(new Error(msg), { status });

// ---- criptografia AES-256-GCM (WebCrypto: Node 20+ e Worker) ----
// Material da chave: CHAVE_INTERNA do servidor quando existe; senão a
// própria DATABASE_URL (que já é secret do Worker/ambiente e é quem
// dá acesso à tabela). Assim projeto novo nasce com os valores
// criptografados sem ninguém precisar inventar/cadastrar outra chave:
// quem tem a connection string (Renato no Neon, o Worker no secret)
// consegue abrir; quem só lê a tabela por outro caminho, não.
async function chaveCrypto(env) {
  const segredo = (env && (env.CHAVE_INTERNA || env.CONFIG_SECRET)) ||
    (env && env.DATABASE_URL);
  if (!segredo) return null;
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(segredo));
  return crypto.subtle.importKey('raw', hash, 'AES-GCM', false, ['encrypt', 'decrypt']);
}
const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
const deB64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
async function criptografar(env, texto) {
  const k = await chaveCrypto(env);
  if (!k) return texto;
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cifrado = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, k, new TextEncoder().encode(texto));
  return 'enc:v1:' + b64(iv) + ':' + b64(cifrado);
}
async function descriptografar(env, guardado) {
  if (!guardado || !String(guardado).startsWith('enc:v1:')) return guardado;
  const k = await chaveCrypto(env);
  if (!k) throw erro(503, 'Chave guardada criptografada, mas CHAVE_INTERNA/DATABASE_URL não está no servidor');
  const [, , ivB64, dadosB64] = String(guardado).split(':');
  const claro = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: deB64(ivB64) }, k, deB64(dadosB64));
  return new TextDecoder().decode(claro);
}

// ---- loja SQL na tabela configurar (adapta às colunas existentes) ----
function lojaSql(sql) {
  let colunas = null;
  async function detectar(env) {
    if (colunas) return colunas;
    await sql(env, 'create table if not exists configurar (chave text primary key, valor text, atualizado_em timestamptz default now())', []);
    const rows = await sql(env,
      "select column_name from information_schema.columns where table_schema='public' and table_name='configurar'", []);
    const nomes = rows.map((r) => r.column_name);
    const chave = ['chave', 'nome', 'key', 'item'].find((c) => nomes.includes(c));
    const valor = ['valor', 'value', 'conteudo'].find((c) => nomes.includes(c));
    if (!chave || !valor) throw erro(502, 'Tabela configurar sem colunas de chave/valor reconhecidas: ' + nomes.join(', '));
    colunas = { chave, valor };
    return colunas;
  }
  return {
    async listar(env) {
      const c = await detectar(env);
      const rows = await sql(env, `select ${c.chave} as k, ${c.valor} as v from configurar`, []);
      return new Map(rows.map((r) => [r.k, r.v]));
    },
    async salvar(env, nome, valor) {
      const c = await detectar(env);
      const existe = await sql(env, `select 1 as ok from configurar where ${c.chave} = $1`, [nome]);
      if (existe.length) await sql(env, `update configurar set ${c.valor} = $2 where ${c.chave} = $1`, [nome, valor]);
      else await sql(env, `insert into configurar (${c.chave}, ${c.valor}) values ($1, $2)`, [nome, valor]);
    },
  };
}

function criarConfigurar(opcoes) {
  const loja = opcoes.loja; // { listar(env)->Map, salvar(env,nome,valor) }
  const fetchImpl = opcoes.fetchImpl || fetch;
  const workerNome = opcoes.workerNome || null;
  const catalogo = opcoes.catalogo || CATALOGO;

  async function valores(env) { // uso INTERNO apenas; nunca devolver na tela
    const bruto = await loja.listar(env);
    const saida = {};
    for (const [k, v] of bruto) if (v) saida[k] = await descriptografar(env, v);
    return saida;
  }

  async function estadoAcesso(req, env) {
    const guardados = await valores(env).catch(() => ({}));
    const token = env.ADMIN_TOKEN || guardados.ADMIN_TOKEN;
    const cab = req.headers.get('x-admin-token') ||
      (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
    if (!token) return { modo: 'inicial', tokenExiste: false, tokenValido: false };
    const tokenValido = cab !== '' && cab === token;
    return { modo: tokenValido ? 'admin' : 'estado', tokenExiste: true, tokenValido };
  }

  async function exigirAcesso(req, env) {
    const acesso = await estadoAcesso(req, env);
    if (acesso.modo === 'estado')
      throw erro(401, 'Token Admin ausente ou inválido — o estado das chaves já está na tela; o token só é preciso para salvar ou aplicar');
    return acesso.modo;
  }

  async function aplicar(env) {
    const v = await valores(env);
    const faltando = ['CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_ACCOUNT_ID', 'DATABASE_URL', 'ADMIN_TOKEN']
      .filter((n) => !v[n]);
    if (faltando.length) throw erro(400, 'Faltam chaves na Configurar para aplicar: ' + faltando.join(', '));
    if (!workerNome) throw erro(400, 'Nome do Worker não definido neste projeto');
    const feitos = [];
    for (const nome of ['DATABASE_URL', 'ADMIN_TOKEN']) {
      const r = await fetchImpl(
        `https://api.cloudflare.com/client/v4/accounts/${v.CLOUDFLARE_ACCOUNT_ID}/workers/scripts/${workerNome}/secrets`,
        { method: 'PUT',
          headers: { Authorization: 'Bearer ' + v.CLOUDFLARE_API_TOKEN, 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: nome, text: v[nome], type: 'secret_text' }) });
      const dados = await r.json().catch(() => ({}));
      if (!r.ok || dados.success === false) {
        const msg = (dados.errors && dados.errors[0] && dados.errors[0].message) || ('Cloudflare HTTP ' + r.status);
        throw erro(502, 'Cloudflare recusou gravar ' + nome + ': ' + msg +
          ' (confira se o token D está válido e com permissão Workers Scripts: Edit)');
      }
      feitos.push(nome);
    }
    return feitos;
  }

  async function tratar(req, env) {
    const caminho = new URL(req.url).pathname.replace(/\/+$/, '') || '/';
    if (!caminho.startsWith('/api/configurar')) return null;
    try {
      if (req.method === 'OPTIONS') return json(204, {});
      if (req.method === 'GET' && caminho === '/api/configurar') {
        // Só estado, sem valor: seguro abrir sem token (modo 'estado').
        const acesso = await estadoAcesso(req, env);
        const bruto = await loja.listar(env);
        return json(200, { modo: acesso.modo, tokenExiste: acesso.tokenExiste,
          tokenValido: acesso.tokenValido,
          exigeTokenParaSalvar: acesso.tokenExiste && !acesso.tokenValido,
          worker: workerNome, chaves: catalogo.map((c) => ({
          letra: c.letra, nome: c.nome, rotulo: c.rotulo, ondePegar: c.ondePegar,
          link: c.link, segredo: c.segredo, configurada: Boolean(bruto.get(c.nome)),
        })) });
      }
      await exigirAcesso(req, env);
      if (req.method === 'POST' && caminho === '/api/configurar') {
        const corpo = await req.json().catch(() => ({}));
        const def = catalogo.find((c) => c.nome === corpo.nome);
        if (!def) return json(400, { erro: 'Chave desconhecida: ' + corpo.nome });
        const valor = String(corpo.valor || '').trim();
        if (!valor) return json(400, { erro: 'Cole o valor da chave ' + def.letra + ') ' + def.nome + ' antes de salvar' });
        await loja.salvar(env, def.nome, def.segredo ? await criptografar(env, valor) : valor);
        return json(200, { ok: true, nome: def.nome, configurada: true,
          mensagem: def.letra + ') ' + def.nome + ' salva na tabela Configurar deste projeto.' });
      }
      if (req.method === 'POST' && caminho === '/api/configurar/aplicar') {
        const feitos = await aplicar(env);
        return json(200, { ok: true, aplicados: feitos,
          mensagem: 'Segredos gravados no Cloudflare (' + feitos.join(', ') + '). A API já usa os valores novos.' });
      }
      return json(404, { erro: 'Rota não encontrada: ' + caminho });
    } catch (e) {
      return json(e.status || 500, { erro: e.message || 'Erro interno' });
    }
  }

  return { tratar, aplicar, valores, estadoAcesso, CATALOGO: catalogo };
}


return { criarConfigurar, lojaSql };
})();
const __nucleo = (() => {
// Núcleo de API comum a todos os projetos — sem dependências.
// Mesmo código no Node local e no Cloudflare Worker; banco Neon Postgres
// via endpoint SQL HTTP (api/neon.cjs). Segredos só do ambiente/secret:
// DATABASE_URL e ADMIN_TOKEN. Nunca no código, nunca no chat.
//
// Uso:
//   const { criarApi } = require('./nucleo.cjs');
//   const api = criarApi({ servico: 'meu-projeto-api', versao: '0.1.0',
//     tabelas: ['produtos','categorias','settings'],
//     publicas: ['produtos','categorias','settings'] });
//   // local: servidor.cjs  |  nuvem: montarWorker() em servidor.cjs
//
// Regras fixas do padrão Renato:
// - leitura pública só das tabelas em `publicas`; resto exige token Admin
// - escrita só com token Admin; sem ADMIN_TOKEN no servidor, escrita desligada
// - tabelas de chaves (configurar/configuracoes) bloqueadas com 403
// - campos desconhecidos caem em `dados` JSONB, quando a coluna existe
// - settings público nunca devolve chave com cara de segredo
'use strict';

function criarApi(config) {
  const VERSAO = config.versao || '0.1.0';
  const SERVICO = config.servico || 'api';
  const TABELAS = new Set(config.tabelas || []);
  const PUBLICAS = new Set(config.publicas || []);
  const BLOQUEADAS = new Set(config.bloqueadas || ['configurar', 'configuracoes']);

  const IDENT = /^[a-z_][a-z0-9_]*$/;
  const cacheColunas = new Map();

  function json(status, corpo) {
    return new Response(JSON.stringify(corpo), {
      status,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Admin-Token',
        'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
      },
    });
  }


  async function colunas(env, tabela) {
    if (cacheColunas.has(tabela)) return cacheColunas.get(tabela);
    const rows = await sql(env,
      'select column_name from information_schema.columns where table_schema = $1 and table_name = $2',
      ['public', tabela]);
    const cols = new Set(rows.map((r) => r.column_name));
    if (cols.size) cacheColunas.set(tabela, cols);
    return cols;
  }

  function ehAdmin(req, env) {
    if (!env.ADMIN_TOKEN) return false;
    const cab = req.headers.get('x-admin-token') ||
      (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
    return cab !== '' && cab === env.ADMIN_TOKEN;
  }

  function exigirAdmin(req, env) {
    if (!env.ADMIN_TOKEN) throw Object.assign(new Error('ADMIN_TOKEN não configurado no servidor; escrita desligada'), { status: 503 });
    if (!ehAdmin(req, env)) throw Object.assign(new Error('Token Admin ausente ou inválido'), { status: 401 });
  }

  function validarTabela(tabela) {
    if (BLOQUEADAS.has(tabela)) throw Object.assign(new Error('Tabela bloqueada'), { status: 403 });
    if (!TABELAS.has(tabela)) throw Object.assign(new Error('Tabela não encontrada: ' + tabela), { status: 404 });
  }

  function validarColuna(cols, col) {
    if (!IDENT.test(col) || !cols.has(col)) {
      throw Object.assign(new Error('Coluna inválida: ' + col), { status: 400 });
    }
  }

  // Separa campos conhecidos (colunas) dos dinâmicos (vão para `dados` JSONB).
  function separar(cols, dados) {
    const conhecidos = {};
    const extras = {};
    for (const [k, v] of Object.entries(dados || {})) {
      if (k === 'dados' && v && typeof v === 'object') Object.assign(extras, v);
      else if (cols.has(k)) conhecidos[k] = v;
      else extras[k] = v;
    }
    if (Object.keys(extras).length && cols.has('dados')) conhecidos.dados = JSON.stringify(extras);
    return conhecidos;
  }

  async function consultar(env, tabela, op) {
    const cols = await colunas(env, tabela);
    if (!cols.size) throw Object.assign(new Error('Tabela sem colunas no banco: ' + tabela), { status: 502 });
    let selecao = '*';
    if (op.columns && op.columns !== '*') {
      const lista = String(op.columns).split(',').map((c) => c.trim()).filter(Boolean);
      lista.forEach((c) => validarColuna(cols, c));
      selecao = lista.join(', ');
    }
    const onde = [];
    const params = [];
    const add = (trecho, valor) => { params.push(valor); onde.push(trecho.replace('?', '$' + params.length)); };
    for (const [col, val] of Object.entries(op.eq || {})) {
      validarColuna(cols, col);
      if (val === null) onde.push(col + ' is null');
      else add(col + ' = ?', val);
    }
    if (op.ilike) {
      validarColuna(cols, op.ilike.column);
      add(op.ilike.column + ' ilike ?', op.ilike.value);
    }
    if (op.in && Array.isArray(op.in.values) && op.in.values.length) {
      validarColuna(cols, op.in.column);
      const marcas = op.in.values.map((v) => { params.push(v); return '$' + params.length; });
      onde.push(op.in.column + ' in (' + marcas.join(', ') + ')');
    }
    // settings público nunca vaza chave com cara de segredo.
    if (tabela === 'settings' && !op.admin) {
      onde.push("key !~* '(secret|token|senha|password|api[_-]?key|chave)'");
    }
    let query = 'select ' + selecao + ' from ' + tabela;
    if (onde.length) query += ' where ' + onde.join(' and ');
    if (op.order) {
      validarColuna(cols, op.order);
      query += ' order by ' + op.order + (op.ascending === false ? ' desc' : ' asc');
    }
    const limite = Math.min(Math.max(parseInt(op.limit, 10) || 1000, 1), 5000);
    query += ' limit ' + limite;
    return sql(env, query, params);
  }

  async function inserir(env, tabela, dados) {
    const cols = await colunas(env, tabela);
    const linhas = Array.isArray(dados) ? dados : [dados];
    const saida = [];
    for (const linha of linhas) {
      const campos = separar(cols, linha);
      const nomes = Object.keys(campos);
      if (!nomes.length) throw Object.assign(new Error('Nada para inserir'), { status: 400 });
      const marcas = nomes.map((_, i) => '$' + (i + 1));
      const rows = await sql(env,
        'insert into ' + tabela + ' (' + nomes.join(', ') + ') values (' + marcas.join(', ') + ') returning *',
        nomes.map((n) => campos[n]));
      saida.push(rows[0]);
    }
    return saida;
  }

  async function atualizar(env, tabela, dados, match) {
    const cols = await colunas(env, tabela);
    const campos = separar(cols, dados);
    const nomes = Object.keys(campos);
    const chaves = Object.keys(match || {});
    if (!nomes.length) throw Object.assign(new Error('Nada para atualizar'), { status: 400 });
    if (!chaves.length) throw Object.assign(new Error('Atualização sem filtro é proibida'), { status: 400 });
    chaves.forEach((c) => validarColuna(cols, c));
    const params = nomes.map((n) => campos[n]);
    const sets = nomes.map((n, i) => n + ' = $' + (i + 1));
    if (cols.has('updated_at') && !nomes.includes('updated_at')) sets.push('updated_at = now()');
    const onde = chaves.map((c) => { params.push(match[c]); return c + ' = $' + params.length; });
    return sql(env,
      'update ' + tabela + ' set ' + sets.join(', ') + ' where ' + onde.join(' and ') + ' returning *',
      params);
  }

  async function excluir(env, tabela, match) {
    const cols = await colunas(env, tabela);
    const chaves = Object.keys(match || {});
    if (!chaves.length) throw Object.assign(new Error('Exclusão sem filtro é proibida'), { status: 400 });
    chaves.forEach((c) => validarColuna(cols, c));
    const params = [];
    const onde = chaves.map((c) => { params.push(match[c]); return c + ' = $' + params.length; });
    return sql(env, 'delete from ' + tabela + ' where ' + onde.join(' and ') + ' returning *', params);
  }

  async function tratar(req, env) {
    const url = new URL(req.url);
    const caminho = url.pathname.replace(/\/+$/, '') || '/';
    try {
      if (req.method === 'OPTIONS') return json(204, {});
      if (caminho === '/api/versao') return json(200, { versao: VERSAO, servico: SERVICO });
      if (caminho === '/api/health') {
        let banco = 'sem DATABASE_URL';
        if (env.DATABASE_URL) {
          try { await sql(env, 'select 1 as ok', []); banco = 'neon conectado'; }
          catch (e) { banco = 'erro: ' + e.message; }
        }
        return json(200, { ok: true, servico: SERVICO, versao: VERSAO, database: banco, escrita: env.ADMIN_TOKEN ? 'com token Admin' : 'desligada (sem ADMIN_TOKEN)' });
      }

      const mDados = caminho.match(/^\/api\/dados\/([a-z_][a-z0-9_]*)$/);
      const mInvoke = caminho.match(/^\/api\/invoke\/([a-z0-9-]+)$/);

      if (mInvoke) {
        // Edge Functions do Supabase viram rotas aqui uma a uma (ver MIGRACAO-NEON.md).
        return json(501, { erro: 'Função ainda não migrada para a API Neon: ' + mInvoke[1] });
      }
      if (!mDados) return json(404, { erro: 'Rota não encontrada: ' + caminho });

      const tabela = mDados[1];
      validarTabela(tabela);
      const corpo = req.method === 'GET' ? {} : await req.json().catch(() => ({}));

      if (req.method === 'GET' || corpo.acao === 'select') {
        const admin = ehAdmin(req, env);
        if (!PUBLICAS.has(tabela) && !admin) {
          throw Object.assign(new Error('Leitura desta tabela exige token Admin'), { status: 401 });
        }
        const op = Object.assign({}, corpo, { admin });
        if (req.method === 'GET') {
          op.eq = {};
          for (const [k, v] of url.searchParams.entries()) {
            if (k === 'ordem') op.order = v;
            else if (k === 'limite') op.limit = v;
            else if (k === 'colunas') op.columns = v;
            else op.eq[k] = v;
          }
        }
        const rows = await consultar(env, tabela, op);
        return json(200, corpo.maybeSingle ? (rows[0] || null) : rows);
      }

      exigirAdmin(req, env);
      if (corpo.acao === 'insert') return json(200, await inserir(env, tabela, corpo.dados));
      if (corpo.acao === 'update') return json(200, await atualizar(env, tabela, corpo.dados, corpo.match));
      if (corpo.acao === 'delete') return json(200, await excluir(env, tabela, corpo.match));
      return json(400, { erro: 'Ação inválida. Use select, insert, update ou delete.' });
    } catch (e) {
      return json(e.status || 500, { erro: e.message || 'Erro interno' });
    }
  }

  async function sql(env, query, params) {
    if (config.sqlImpl) return config.sqlImpl(env, query, params);
    if (!env.DATABASE_URL) throw Object.assign(new Error('DATABASE_URL não configurada no servidor'), { status: 503 });
    const u = new URL(env.DATABASE_URL);
    const r = await fetch('https://' + u.host + '/sql', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Neon-Connection-String': env.DATABASE_URL },
      body: JSON.stringify({ query, params: params || [] }),
    });
    const texto = await r.text();
    let dados = null;
    try { dados = JSON.parse(texto); } catch { /* não-JSON */ }
    if (!r.ok) {
      const msg = (dados && (dados.message || dados.error)) || ('Neon HTTP ' + r.status);
      throw Object.assign(new Error(msg), { status: 502 });
    }
    return (dados && dados.rows) || [];
  }

  return { tratar, VERSAO, TABELAS, PUBLICAS };
}


return { criarApi };
})();
const __generica = (() => {
// API genérica reutilizável — núcleo comum de todos os projetos.
// Um lugar só: health, versão, dados, configurar A–F e OBJETOS com
// métodos próprios (padrão Visual FoxPro/dBASE do Renato: cada objeto
// tem seus métodos e chama a API por eles, sem rota solta por tela).
// Mesmo código no Node local e no Cloudflare Worker, sem dependências;
// banco Neon Postgres via endpoint SQL HTTP (api/neon.cjs).
//
// Uso:
//   const { criarApiGenerica } = require('./generica.cjs');
//   const api = criarApiGenerica({
//     servico: 'logzz02', versao: '0.2.0',
//     tabelas: ['produtos','vendas'], publicas: ['produtos'],
//     objetos: {
//       Produtos: {
//         listar: { publico: true, descricao: 'Produtos ativos',
//           executar: async ({ sql, args }) =>
//             sql('select * from produtos where ativo limit $1',
//                 [Number(args.limite) || 100]) },
//       },
//       Vendas: {
//         resumo: async ({ sql }) =>   // função solta = só Admin
//           (await sql('select count(*)::int as total from vendas', []))[0],
//       },
//     },
//   });
//   // local: servidor.cjs (criarServidor) | nuvem: montarWorker()
//
// Rotas:
//   GET  /api/health                 -> { ok, servico, versao, database }
//   GET  /api/versao                 -> { servico, versao }
//   GET|POST /api/dados/:tabela      -> leitura pública só de `publicas`;
//                                       escrita só com token Admin
//   GET  /api/configurar             -> só estado A–F, sem valor (abre
//                                       sem token; ver configurar.cjs)
//   POST /api/configurar[/aplicar]   -> salvar/aplicar: token Admin
//   GET  /api/objetos                -> registro: objetos e métodos
//   GET|POST /api/objeto/:nome/:metodo
//        -> chama o método do objeto; corpo JSON (ou query no GET) são
//           os argumentos; método `publico:true` abre, o resto exige
//           token Admin. Resposta: { ok:true, objeto, metodo, resultado }
//           (método pode devolver Response pronta, que passa direto).
//
// Contexto do método: { env, req, args, admin, sql(query, params) }.
// Segredos só do ambiente/secret: DATABASE_URL e ADMIN_TOKEN. Nunca no
// código, nunca no chat, nunca devolvidos numa resposta.
'use strict';

function dependenciasPadrao() {
  // No Worker os módulos vêm embutidos e são passados em `deps`;
  // no Node local o require resolve os irmãos desta pasta.
  if (typeof require !== 'function') return {};
  try { return {
    criarApi: require('./nucleo.cjs').criarApi,
    criarConfigurar: require('./configurar.cjs').criarConfigurar,
    lojaSql: require('./configurar.cjs').lojaSql,
    sqlNeon: require('./neon.cjs').sqlNeon,
  }; } catch { return {}; } // Worker embutido: deps vêm de fora
}

function criarApiGenerica(config, deps) {
  const d = Object.assign({}, dependenciasPadrao(), deps || {});
  if (!d.criarApi || !d.criarConfigurar || !d.lojaSql || !d.sqlNeon)
    throw new Error('api/generica.cjs: dependências do framework não ' +
      'carregadas (nucleo/configurar/neon) — no Worker passe deps');
  const sql = config.sqlImpl || d.sqlNeon;
  const nucleo = d.criarApi(Object.assign({}, config, { sqlImpl: sql }));
  const configurar = d.criarConfigurar({
    loja: config.lojaConfigurar || d.lojaSql(sql),
    workerNome: config.workerNome || config.servico,
    catalogo: config.catalogo,
    fetchImpl: config.fetchImpl,
  });

  // Registro de objetos: nome -> { metodo -> função | {publico, executar} }
  const NOMES = /^[A-Za-z][A-Za-z0-9_]*$/;
  const objetos = new Map();
  for (const [nome, metodos] of Object.entries(config.objetos || {})) {
    if (!NOMES.test(nome)) throw new Error('Nome de objeto inválido: ' + nome);
    const mapa = new Map();
    for (const [metodo, def] of Object.entries(metodos || {})) {
      if (!NOMES.test(metodo))
        throw new Error('Nome de método inválido: ' + nome + '.' + metodo);
      const normal = typeof def === 'function'
        ? { publico: false, descricao: '', executar: def } : def;
      if (!normal || typeof normal.executar !== 'function')
        throw new Error('Método sem executar: ' + nome + '.' + metodo);
      mapa.set(metodo, { publico: Boolean(normal.publico),
        descricao: normal.descricao || '', executar: normal.executar });
    }
    objetos.set(nome, mapa);
  }

  function json(status, corpo) {
    return new Response(JSON.stringify(corpo), {
      status,
      headers: { 'Content-Type': 'application/json; charset=utf-8',
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Admin-Token',
        'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS' },
    });
  }
  const erro = (status, msg) => Object.assign(new Error(msg), { status });

  function registro() {
    return [...objetos.entries()].map(([nome, metodos]) => ({
      nome,
      metodos: [...metodos.entries()].map(([metodo, def]) => ({
        nome: metodo, publico: def.publico, descricao: def.descricao,
        rota: '/api/objeto/' + nome + '/' + metodo,
      })),
    }));
  }

  async function chamarObjeto(req, env, nome, metodo) {
    const metodos = objetos.get(nome);
    if (!metodos) throw erro(404, 'Objeto não encontrado: ' + nome +
      '. Objetos: ' + ([...objetos.keys()].join(', ') || '(nenhum)'));
    const def = metodos.get(metodo);
    if (!def) throw erro(404, 'Método não encontrado: ' + nome + '.' + metodo +
      '. Métodos: ' + [...metodos.keys()].join(', '));
    const acesso = await configurar.estadoAcesso(req, env)
      .catch(() => ({ modo: 'estado', tokenExiste: true, tokenValido: false }));
    const admin = acesso.tokenValido;
    if (!def.publico && !admin) {
      if (!acesso.tokenExiste)
        throw erro(503, nome + '.' + metodo + ' exige token Admin, mas ' +
          'nenhum ADMIN_TOKEN foi configurado ainda (letra A)');
      throw erro(401, 'Token Admin ausente ou inválido para ' +
        nome + '.' + metodo);
    }
    let args = {};
    if (req.method === 'GET') {
      args = Object.fromEntries(new URL(req.url).searchParams.entries());
    } else {
      const corpo = await req.json().catch(() => ({}));
      args = (corpo && typeof corpo === 'object' && !Array.isArray(corpo))
        ? (corpo.args && typeof corpo.args === 'object' ? corpo.args : corpo)
        : {};
    }
    const resultado = await def.executar({
      env, req, args, admin,
      sql: (query, params) => sql(env, query, params || []),
    });
    if (resultado instanceof Response) return resultado;
    return json(200, { ok: true, objeto: nome, metodo,
      resultado: resultado === undefined ? null : resultado });
  }

  async function tratar(req, env) {
    const caminho = new URL(req.url).pathname.replace(/\/+$/, '') || '/';
    try {
      if (req.method === 'OPTIONS' && caminho.startsWith('/api/'))
        return json(204, {});
      const rCfg = await configurar.tratar(req, env);
      if (rCfg) return rCfg;
      if (caminho === '/api/objetos' && req.method === 'GET')
        return json(200, { servico: config.servico || 'api',
          versao: config.versao || '0.1.0', objetos: registro() });
      const m = caminho.match(
        /^\/api\/objeto\/([A-Za-z][A-Za-z0-9_]*)\/([A-Za-z][A-Za-z0-9_]*)$/);
      if (m) {
        if (!['GET', 'POST'].includes(req.method))
          return json(405, { erro: 'Use GET ou POST em /api/objeto/:nome/:metodo' });
        return await chamarObjeto(req, env, m[1], m[2]);
      }
      if (caminho.startsWith('/api/objeto'))
        return json(404, { erro: 'Rota de objeto inválida: ' + caminho +
          ' — use /api/objeto/:nome/:metodo (registro em /api/objetos)' });
      return nucleo.tratar(req, env); // health, versão, dados, invoke
    } catch (e) {
      return json(e.status || 500, { erro: e.message || 'Erro interno' });
    }
  }

  return { tratar, registro, configurar, nucleo };
}

// Site + API no mesmo endereço (padrão nomeNN, sem Worker -api separado):
// páginas embutidas por rota, /api/* na API genérica e, opcionalmente,
// páginas não embutidas buscadas numa base de reserva (GitHub Pages).
// config.paginas: { index:'<html>', admin:'<html>', vendas:'<html>' }
// config.rotas:   { '/': 'index', '/vendas': 'vendas', ... }
// config.paginaReservaBase: 'https://...github.io/projeto' (opcional)
function criarManipuladorSite(config, deps) {
  const api = criarApiGenerica(config, deps);
  const paginas = config.paginas || {};
  const rotas = config.rotas || {};
  return async function tratar(req, env) {
    const caminho = new URL(req.url).pathname;
    if (caminho.startsWith('/api/')) return api.tratar(req, env);
    const chave = rotas[caminho] ||
      (caminho.startsWith('/admin') ? 'admin' : null) ||
      (caminho === '/' || caminho === '/index.html' ? 'index' : null);
    const html = chave ? paginas[chave] : null;
    if (html && (req.method === 'GET' || req.method === 'HEAD'))
      return new Response(req.method === 'HEAD' ? null : html, {
        headers: { 'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-cache' } });
    if (config.paginaReservaBase && req.method === 'GET' &&
        /\.(html|css|js|png|jpg|jpeg|svg|ico)$/.test(caminho)) {
      const r = await fetch(config.paginaReservaBase + caminho)
        .catch(() => null);
      if (r && r.ok) return new Response(r.body, { status: 200, headers: {
        'Content-Type': r.headers.get('Content-Type') ||
          'text/html; charset=utf-8', 'Cache-Control': 'no-cache' } });
    }
    return new Response('Não encontrado: ' + caminho + '\n' +
      (config.servico || 'site') + (config.urlSite ? ': ' + config.urlSite : ''),
      { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
  };
}


return { criarApiGenerica, criarManipuladorSite };
})();
const __config = {"servico":"logzz02","versao":"0.2.0","urlSite":"https://logzz02.linkportal.workers.dev/","tabelas":["produtos","links_afiliado","vendas","comissoes","configuracao_empresa","settings"],"publicas":["produtos"],"rotas":{"/":"index","/index.html":"index","/vendas":"vendas","/vendas/":"vendas","/vendas/index.html":"vendas","/admin":"admin","/admin-configuracoes.html":"admin"},"paginaReservaBase":"https://linkportal.github.io/logzz01"};
__config.paginas = {"index":"<!DOCTYPE html>\n<html lang=\"pt-BR\">\n<head>\n    <meta charset=\"UTF-8\">\n    <meta name=\"viewport\" content=\"width=device-width, initial-scale=1.0\">\n    <title>Logzz — Sistema de Afiliados, Produtores e Fornecedores</title>\n    <style>\n        * { margin: 0; padding: 0; box-sizing: border-box; }\n        body {\n            font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif;\n            line-height: 1.6;\n            color: #333;\n            background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);\n            min-height: 100vh;\n        }\n        .container {\n            max-width: 1200px;\n            margin: 0 auto;\n            padding: 0 20px;\n        }\n        header {\n            background: rgba(255,255,255,0.95);\n            padding: 1rem 0;\n            position: sticky;\n            top: 0;\n            z-index: 100;\n            box-shadow: 0 2px 10px rgba(0,0,0,0.1);\n        }\n        .nav {\n            display: flex;\n            justify-content: space-between;\n            align-items: center;\n            max-width: 1200px;\n            margin: 0 auto;\n            padding: 0 20px;\n        }\n        .logo {\n            font-size: 1.5rem;\n            font-weight: 800;\n            color: #667eea;\n            text-decoration: none;\n        }\n        .logo span { color: #764ba2; }\n        .nav-links {\n            display: flex;\n            gap: 2rem;\n            list-style: none;\n        }\n        .nav-links a {\n            text-decoration: none;\n            color: #555;\n            font-weight: 500;\n            transition: color 0.3s;\n        }\n        .nav-links a:hover { color: #667eea; }\n        .btn-primary {\n            background: #667eea;\n            color: white;\n            padding: 0.6rem 1.2rem;\n            border-radius: 6px;\n            text-decoration: none;\n            font-weight: 600;\n            transition: background 0.3s;\n        }\n        .btn-primary:hover { background: #5568d3; }\n\n        .hero {\n            text-align: center;\n            padding: 100px 20px;\n            color: white;\n        }\n        .hero h1 {\n            font-size: 3rem;\n            margin-bottom: 1rem;\n            line-height: 1.2;\n        }\n        .hero h1 span { color: #ffd700; }\n        .hero p {\n            font-size: 1.25rem;\n            margin-bottom: 2rem;\n            opacity: 0.95;\n            max-width: 700px;\n            margin-left: auto;\n            margin-right: auto;\n        }\n        .hero-actions {\n            display: flex;\n            gap: 1rem;\n            justify-content: center;\n            flex-wrap: wrap;\n        }\n        .btn-outline {\n            background: transparent;\n            color: white;\n            border: 2px solid white;\n            padding: 0.6rem 1.2rem;\n            border-radius: 6px;\n            text-decoration: none;\n            font-weight: 600;\n            transition: all 0.3s;\n        }\n        .btn-outline:hover {\n            background: white;\n            color: #667eea;\n        }\n\n        .features {\n            background: white;\n            padding: 80px 20px;\n        }\n        .section-title {\n            text-align: center;\n            font-size: 2rem;\n            margin-bottom: 3rem;\n            color: #333;\n        }\n        .section-title span { color: #667eea; }\n        .features-grid {\n            display: grid;\n            grid-template-columns: repeat(auto-fit, minmax(250px, 1fr));\n            gap: 2rem;\n            max-width: 1000px;\n            margin: 0 auto;\n        }\n        .feature-card {\n            background: #f8f9fa;\n            padding: 2rem;\n            border-radius: 12px;\n            text-align: center;\n            border: 1px solid #e9ecef;\n            transition: transform 0.3s;\n        }\n        .feature-card:hover { transform: translateY(-5px); }\n        .feature-icon { font-size: 2.5rem; margin-bottom: 1rem; display: block; }\n        .feature-card h3 { margin-bottom: 0.8rem; color: #667eea; }\n        .feature-card p { color: #666; font-size: 0.95rem; }\n\n        .cta {\n            background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);\n            padding: 80px 20px;\n            text-align: center;\n            color: white;\n        }\n        .cta h2 { font-size: 2.5rem; margin-bottom: 1rem; }\n        .cta p { font-size: 1.1rem; margin-bottom: 2rem; opacity: 0.95; }\n\n        footer {\n            background: rgba(255,255,255,0.9);\n            padding: 2rem 20px;\n            text-align: center;\n            color: #666;\n            font-size: 0.9rem;\n        }\n\n        @media (max-width: 768px) {\n            .hero h1 { font-size: 2rem; }\n            .nav-links { display: none; }\n            .hero-actions { flex-direction: column; align-items: center; }\n        }\n    </style>\n</head>\n<body>\n\n    <header>\n        <div class=\"nav\">\n            <a href=\"#\" class=\"logo\">Logzz<span>02</span></a>\n            <ul class=\"nav-links\">\n                <li><a href=\"#produtores\">Produtores</a></li>\n                <li><a href=\"#fornecedores\">Fornecedores</a></li>\n                <li><a href=\"#afiliados\">Afiliados</a></li>\n                <li><a href=\"login.html\">Entrar</a></li>\n                <li><a href=\"cadastro.html\">Cadastre-se</a></li>\n                <li><a href=\"admin-configuracoes.html\">Admin</a></li>\n            </ul>\n        </div>\n    </header>\n\n    <section class=\"hero\">\n        <h1>Venda mais com <span>Logzz</span></h1>\n        <p>Plataforma completa de afiliados para produtores, fornecedores e afiliados. Banco de dados na <strong>Neon</strong> e código no <strong>GitHub</strong>.</p>\n        <div class=\"hero-actions\">\n            <a href=\"#cadastro\" class=\"btn-primary\">Começar agora</a>\n            <a href=\"#recursos\" class=\"btn-outline\">Ver recursos</a>\n        </div>\n    </section>\n\n    <section id=\"recursos\" class=\"features\">\n        <h2 class=\"section-title\">Recursos para <span>todos</span></h2>\n        <div class=\"features-grid\">\n            <div class=\"feature-card\">\n                <span class=\"feature-icon\">🏭</span>\n                <h3>Produtores</h3>\n                <p>Cadastre seus produtos, gerencie estoque e acompanhe vendas em tempo real.</p>\n            </div>\n            <div class=\"feature-card\">\n                <span class=\"feature-icon\">🏢</span>\n                <h3>Fornecedores</h3>\n                <p>Disponibilize produtos para revenda e conecte-se com produtores e afiliados.</p>\n            </div>\n            <div class=\"feature-card\">\n                <span class=\"feature-icon\">🤝</span>\n                <h3>Afiliados</h3>\n                <p>Divulgue produtos e ganhe comissões por cada venda gerada pelo seu link.</p>\n            </div>\n            <div class=\"feature-card\">\n                <span class=\"feature-icon\">💳</span>\n                <h3>Pagamentos</h3>\n                <p>Integração com gateways de pagamento para receber comissões automaticamente.</p>\n            </div>\n            <div class=\"feature-card\">\n                <span class=\"feature-icon\">📊</span>\n                <h3>Relatórios</h3>\n                <p>Dashboards com vendas, cliques, conversões e comissões por período.</p>\n            </div>\n            <div class=\"feature-card\">\n                <span class=\"feature-icon\">🔐</span>\n                <h3>API Logzz</h3>\n                <p>Integre seus dados com a API oficial do Logzz para sincronizar produtos e vendas.</p>\n            </div>\n        </div>\n    </section>\n\n    <section class=\"cta\">\n        <h2>Pronto para começar?</h2>\n        <p>Crie sua conta grátis e comece a vender hoje mesmo.</p>\n        <a href=\"cadastro.html\" class=\"btn-primary\" style=\"background: #ffd700; color: #333;\">Criar conta grátis</a>\n    </section>\n\n    <footer>\n        <p>&copy; 2026 Logzz02 — Sistema de Afiliados, Produtores e Fornecedores. Site e API no Cloudflare (logzz02).</p>\n    </footer>\n\n</body>\n</html>","vendas":"﻿<!DOCTYPE html>\n<html lang=\"pt-BR\">\n<head>\n<meta charset=\"UTF-8\">\n<meta name=\"viewport\" content=\"width=device-width, initial-scale=1.0\">\n<title>Barbeador 3 em 1 - SoluÃ§Ã£o Completa de Higiene Masculina</title>\n<link href=\"https://fonts.googleapis.com/css2?family=Inter:wght@400;600;700;800&display=swap\" rel=\"stylesheet\">\n<style>\n  * { margin: 0; padding: 0; box-sizing: border-box; }\n  :root {\n    --primary: #e63946;\n    --primary-dark: #c1121f;\n    --accent: #f4a261;\n    --dark: #1d3557;\n    --light: #f8f9fa;\n    --white: #ffffff;\n    --gray: #6c757d;\n    --success: #2a9d8f;\n    --shadow: 0 4px 20px rgba(0,0,0,0.08);\n    --radius: 12px;\n  }\n  html { scroll-behavior: smooth; }\n  body {\n    font-family: 'Inter', sans-serif;\n    line-height: 1.6;\n    color: #222;\n    background: var(--light);\n    -webkit-font-smoothing: antialiased;\n  }\n  img { max-width: 100%; display: block; }\n\n  /* ===== Top Bar ===== */\n  .top-bar {\n    background: var(--primary);\n    color: var(--white);\n    text-align: center;\n    padding: 10px 16px;\n    font-weight: 700;\n    font-size: 1rem;\n    letter-spacing: 0.3px;\n    box-shadow: 0 2px 6px rgba(0,0,0,0.15);\n    animation: pulse 2.5s infinite;\n  }\n  @keyframes pulse {\n    0%,100%{opacity:1} 50%{opacity:0.92}\n  }\n  .top-bar b { color: #ffeaa7; }\n\n  /* ===== Header ===== */\n  header {\n    background: var(--white);\n    position: sticky;\n    top: 0;\n    z-index: 1000;\n    border-bottom: 1px solid #eee;\n  }\n  .header-inner {\n    max-width: 1100px;\n    margin: 0 auto;\n    padding: 14px 20px;\n    display: flex;\n    align-items: center;\n    justify-content: space-between;\n    gap: 16px;\n  }\n  .logo { font-weight: 800; font-size: 1.5rem; color: var(--dark); display: flex; align-items: center; gap: 8px; }\n  .logo span { color: var(--primary); }\n  nav a { margin-left: 24px; text-decoration: none; color: var(--gray); font-weight: 600; font-size: 0.95rem; }\n  nav a:hover { color: var(--primary); }\n  .btn-whatsapp {\n    background: #25d366;\n    color: var(--white);\n    padding: 10px 16px;\n    border-radius: 30px;\n    text-decoration: none;\n    font-weight: 700;\n    font-size: 0.9rem;\n    display: inline-flex;\n    align-items: center;\n    gap: 6px;\n    box-shadow: 0 3px 10px rgba(37,211,102,0.35);\n  }\n  .btn-whatsapp:hover { background: #1eb055; }\n\n  /* ===== Hero ===== */\n  .hero {\n    background: var(--white);\n    padding: 60px 20px 40px;\n    text-align: center;\n    position: relative;\n    overflow: hidden;\n  }\n  .hero .badge {\n    display: inline-flex;\n    align-items: center;\n    gap: 6px;\n    background: #fff3cd;\n    color: #856404;\n    padding: 6px 14px;\n    border-radius: 20px;\n    font-size: 0.85rem;\n    font-weight: 700;\n    margin-bottom: 16px;\n    border: 1px solid #ffeaa7;\n  }\n  h1 {\n    font-size: clamp(2rem, 5vw, 3rem);\n    font-weight: 800;\n    color: var(--dark);\n    margin-bottom: 16px;\n    line-height: 1.15;\n  }\n  h1 b { color: var(--primary); }\n  .subhead {\n    font-size: clamp(1rem, 2.5vw, 1.25rem);\n    color: var(--gray);\n    max-width: 700px;\n    margin: 0 auto 32px;\n    font-weight: 400;\n  }\n  .hero-grid {\n    display: grid;\n    grid-template-columns: 1fr 1fr;\n    gap: 30px;\n    align-items: center;\n    max-width: 1050px;\n    margin: 0 auto;\n  }\n  .hero-copy { text-align: left; }\n  .price-row {\n    display: flex;\n    align-items: center;\n    gap: 14px;\n    justify-content: flex-start;\n    margin: 24px 0 6px;\n  }\n  .price-old {\n    text-decoration: line-through;\n    color: var(--gray);\n    font-size: 1.15rem;\n    font-weight: 600;\n  }\n  .price-new {\n    font-size: 2rem;\n    font-weight: 800;\n    color: var(--primary);\n  }\n  .price-save {\n    font-size: 0.95rem;\n    color: var(--success);\n    font-weight: 700;\n    margin-top: 4px;\n  }\n  .cta-primary {\n    background: var(--primary);\n    color: var(--white);\n    border: none;\n    padding: 18px 32px;\n    font-size: 1.1rem;\n    font-weight: 800;\n    border-radius: var(--radius);\n    cursor: pointer;\n    margin-top: 10px;\n    box-shadow: 0 6px 16px rgba(230,57,70,0.35);\n    transition: transform 0.18s, background 0.18s;\n    width: 100%;\n    max-width: 340px;\n  }\n  .cta-primary:hover { background: var(--primary-dark); transform: translateY(-2px); }\n  .cta-primary:active { transform: translateY(0); }\n  .cta-note {\n    font-size: 0.85rem;\n    color: var(--gray);\n    margin-top: 10px;\n    display: block;\n    max-width: 340px;\n    margin-left: auto;\n    margin-right: auto;\n  }\n  .product-box {\n    background: var(--light);\n    border: 2px dashed #ccc;\n    border-radius: var(--radius);\n    padding: 40px 20px;\n    text-align: center;\n    color: var(--gray);\n    font-weight: 700;\n    font-size: 1.05rem;\n    position: relative;\n  }\n  .product-box img { border-radius: var(--radius); box-shadow: var(--shadow); }\n  .product-box.placeholder {\n    background-image: linear-gradient(135deg, #eef2f7 0%, #dde3ec 100%);\n    display: flex;\n    align-items: center;\n    justify-content: center;\n  }\n  .product-box.placeholder::before {\n    content: \"ðŸª’\";\n    font-size: 90px;\n    opacity: 0.45;\n  }\n  .trust-row {\n    display: flex;\n    gap: 16px;\n    justify-content: center;\n    margin-top: 34px;\n    flex-wrap: wrap;\n  }\n  .trust-item {\n    display: flex;\n    align-items: center;\n    gap: 8px;\n    background: #f1f8ff;\n    padding: 8px 16px;\n    border-radius: 20px;\n    font-size: 0.85rem;\n    color: #1d64c4;\n    font-weight: 700;\n    border: 1px solid #cde2ff;\n  }\n\n  /* ===== Section ===== */\n  section { padding: 56px 20px; }\n  .container { max-width: 1100px; margin: 0 auto; }\n  .section-head { text-align: center; margin-bottom: 40px; }\n  .section-head h2 {\n    font-size: clamp(1.7rem, 4vw, 2.2rem);\n    color: var(--dark);\n    margin-bottom: 12px;\n  }\n  .section-head b { color: var(--primary); }\n  .section-head p { color: var(--gray); font-size: 1.05rem; }\n\n  /* ===== Benefits ===== */\n  .benefits-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 20px; }\n  .benefit-card {\n    background: var(--white);\n    padding: 26px 22px;\n    border-radius: var(--radius);\n    box-shadow: var(--shadow);\n    border: 1px solid #eee;\n    text-align: center;\n  }\n  .benefit-icon {\n    font-size: 2.2rem; margin-bottom: 14px; display: block;\n  }\n  .benefit-card h3 { margin-bottom: 10px; color: var(--dark); font-size: 1.15rem; }\n  .benefit-card p { color: var(--gray); font-size: 0.95rem; }\n\n  /* ===== Kit ===== */\n  .kit-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(230px, 1fr)); gap: 16px; }\n  .kit-item {\n    background: var(--white);\n    border: 1px solid #eee;\n    border-radius: var(--radius);\n    padding: 20px;\n    text-align: center;\n    box-shadow: var(--shadow);\n    position: relative;\n  }\n  .kit-item::before { content: \"âœ”\"; position: absolute; top: 12px; right: 14px; color: var(--success); font-weight: 800; font-size: 1.2rem; }\n  .kit-item .num {\n    display: inline-block; width: 30px; height: 30px; background: var(--primary); color: #fff; border-radius: 50%; font-weight: 800; font-size: 0.9rem; line-height: 30px; margin-bottom: 14px;\n  }\n  .kit-item h4 { margin-bottom: 6px; color: var(--dark); font-size: 1.05rem; }\n  .kit-item p { color: var(--gray); font-size: 0.88rem; }\n\n  /* ===== Offer ===== */\n  .offer {\n    background: linear-gradient(135deg, var(--primary) 0%, var(--primary-dark) 100%);\n    color: #fff;\n    border-radius: var(--radius);\n    padding: 40px 24px;\n    text-align: center;\n    box-shadow: 0 8px 32px rgba(230,57,70,0.3);\n  }\n  .offer h2 { font-size: clamp(1.6rem, 4vw, 2rem); margin-bottom: 10px; font-weight: 800; }\n  .offer p { font-size: 1.05rem; opacity: 0.95; margin-bottom: 24px; }\n  .offer-price {\n    display: inline-flex;\n    align-items: baseline;\n    gap: 12px;\n    margin-bottom: 8px;\n  }\n  .offer-old { text-decoration: line-through; font-size: 1.5rem; opacity: 0.8; font-weight: 700; }\n  .offer-new { font-size: 3rem; font-weight: 800; color: #ffeaa7; }\n  .offer-save { font-size: 1.1rem; opacity: 0.9; font-weight: 700; margin-top: 4px; }\n  .cta-offer {\n    background: #ffeaa7;\n    color: var(--dark);\n    border: none;\n    padding: 18px 36px;\n    font-size: 1.15rem;\n    font-weight: 800;\n    border-radius: var(--radius);\n    cursor: pointer;\n    margin-top: 18px;\n    box-shadow: 0 6px 16px rgba(255,234,167,0.45);\n    transition: transform 0.18s, background 0.18s;\n    width: 100%;\n    max-width: 400px;\n  }\n  .cta-offer:hover { background: #ffe066; transform: translateY(-2px); }\n  .cta-offer:active { transform: translateY(0); }\n  .countdown {\n    margin-top: 14px;\n    font-size: 0.9rem;\n    opacity: 0.9;\n    font-weight: 700;\n  }\n\n  /* ===== Testimonials ===== */\n  .testimonials-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(290px, 1fr)); gap: 22px; }\n  .testimonial {\n    background: var(--white);\n    padding: 26px 22px;\n    border-radius: var(--radius);\n    box-shadow: var(--shadow);\n    border: 1px solid #eee;\n    position: relative;\n  }\n  .testimonial::before { content: '\"'; font-size: 3rem; color: #ffeaa7; position: absolute; top: 8px; left: 16px; opacity: 0.35; font-family: Georgia, serif; }\n  .stars { color: #f5b301; font-size: 1.1rem; margin-bottom: 10px; letter-spacing: 2px; }\n  .testimonial p { color: #444; font-size: 0.98rem; margin-bottom: 16px; font-style: italic; }\n  .customer { display: flex; align-items: center; gap: 12px; }\n  .customer img { width: 44px; height: 44px; border-radius: 50%; object-fit: cover; border: 2px solid var(--primary); }\n  .customer-info strong { display: block; color: var(--dark); font-size: 0.95rem; }\n  .customer-info span { color: var(--gray); font-size: 0.82rem; }\n\n  /* ===== Guarantee ===== */\n  .guarantee {\n    background: #f1f8ff;\n    border: 1px solid #cde2ff;\n    border-radius: var(--radius);\n    padding: 32px 24px;\n    text-align: center;\n    margin-top: 10px;\n  }\n  .guarantee h3 { color: #1d64c4; margin-bottom: 8px; font-size: 1.25rem; }\n  .guarantee p { color: #333; font-size: 1rem; }\n\n  /* ===== FAQ ===== */\n  .faq-grid { max-width: 800px; margin: 0 auto; }\n  .faq-item {\n    background: var(--white);\n    border: 1px solid #eee;\n    border-radius: var(--radius);\n    margin-bottom: 12px;\n    overflow: hidden;\n  }\n  .faq-q {\n    background: #f8f9fa;\n    padding: 18px 22px;\n    font-weight: 700;\n    color: var(--dark);\n    cursor: pointer;\n    display: flex;\n    justify-content: space-between;\n    align-items: center;\n    transition: background 0.2s;\n  }\n  .faq-q:hover { background: #eff2f6; }\n  .faq-a {\n    padding: 0 22px;\n    max-height: 0;\n    overflow: hidden;\n    transition: max-height 0.3s ease, padding 0.3s ease;\n    color: #555;\n    font-size: 0.95rem;\n  }\n  .faq-item.open .faq-a { padding: 16px 22px; max-height: 400px; }\n  .faq-toggle { font-size: 1.4rem; transition: transform 0.3s; }\n  .faq-item.open .faq-toggle { transform: rotate(180deg); }\n\n  /* ===== Sticky CTA Mobile ===== */\n  .sticky-cta {\n    position: fixed;\n    bottom: 0; left: 0; right: 0;\n    background: var(--white);\n    border-top: 1px solid #eee;\n    padding: 14px 18px 24px;\n    display: none;\n    z-index: 999;\n    box-shadow: 0 -4px 20px rgba(0,0,0,0.08);\n  }\n  .sticky-cta .price { font-weight: 800; color: var(--primary); font-size: 1.1rem; }\n  .sticky-cta .cta-sticky {\n    background: var(--primary); color: #fff; border: none; padding: 14px;\n    width: 100%; border-radius: 30px; font-weight: 800; font-size: 1rem;\n    cursor: pointer; box-shadow: 0 4px 12px rgba(230,57,70,0.35);\n  }\n\n  /* ===== Footer ===== */\n  footer {\n    background: var(--dark);\n    color: #9fb3d1;\n    padding: 40px 20px;\n    text-align: center;\n    border-top: 1px solid #2c4a73;\n  }\n  footer p { opacity: 0.8; font-size: 0.9rem; margin-bottom: 6px; }\n  footer .logo { color: #fff; margin-bottom: 16px; display: inline-block; }\n  .footer-note { font-size: 0.8rem; opacity: 0.6; margin-top: 20px; }\n\n  @media (max-width: 768px) {\n    .hero-grid { grid-template-columns: 1fr; }\n    .hero-copy { text-align: center; }\n    .price-row { justify-content: center; }\n    .cta-note, .cta-primary { margin-left: auto; margin-right: auto; }\n    nav { display: none; }\n    .sticky-cta { display: block; }\n    .top-bar { font-size: 0.9rem; padding: 8px 14px; }\n  }\n</style>\n</head>\n<body>\n\n  <!-- Top Bar -->\n  <div class=\"top-bar\">\n    ðŸšš <b>Pagamento na entrega mais frete grÃ¡tis hoje</b>\n  </div>\n\n  <!-- Header -->\n  <header>\n    <div class=\"header-inner\">\n      <div class=\"logo\">BARBEADOR<span>3EM1</span></div>\n      <nav>\n        <a href=\"#beneficios\">BenefÃ­cios</a>\n        <a href=\"#kit\">O que vem no Kit</a>\n        <a href=\"#depoimentos\">Depoimentos</a>\n        <a href=\"#oferta\">Oferta</a>\n      </nav>\n      <a href=\"https://wa.me/5511999999999\" class=\"btn-whatsapp\" target=\"_blank\">Fale no WhatsApp</a>\n    </div>\n  </header>\n\n  <!-- Hero -->\n  <section class=\"hero\">\n    <div class=\"badge\">â±ï¸ Oferta por tempo limitado</div>\n    <h1>Barbeador 3 em 1: <br>a soluÃ§Ã£o completa de higiene masculina em um sÃ³ aparelho</h1>\n    <p class=\"subhead\">Barba, cabelo e nariz aparados com precisÃ£o profissional. CabeÃ§as removÃ­veis e fÃ¡ceis de lavar, uso sem fio e resultado impecÃ¡vel em minutos.</p>\n\n    <div class=\"hero-grid\">\n      <div class=\"hero-copy\">\n        <div class=\"price-row\">\n          <span class=\"price-old\">De R$ 189,00</span>\n          <span class=\"price-new\">por apenas R$ 159,00</span>\n        </div>\n        <p class=\"price-save\">VocÃª economiza R$ 30,00 hoje</p>\n        <button class=\"cta-primary\" onclick=\"document.getElementById('oferta').scrollIntoView({behavior:'smooth'})\">\n          Aproveitar Oferta R$ 159,00\n        </button>\n        <span class=\"cta-note\">âœ“ Pagamento na entrega â€¢ âœ“ Frete grÃ¡tis â€¢ âœ“ 7 dias de garantia</span>\n      </div>\n\n      <div class=\"product-box\" title=\"Foto do produto\">\n        <img src=\"produto001/imagem01.png\" alt=\"Barbeador 3 em 1 - Kit completo de higiene masculina\" style=\"width:100%;max-width:420px;border-radius:16px;box-shadow:0 12px 40px rgba(0,0,0,0.18);\">\n        <div style=\"position:absolute;top:12px;right:12px;background:rgba(255,255,255,0.9);color:#e63946;padding:6px 10px;border-radius:20px;font-weight:800;font-size:0.85rem;border:1px solid #ffeaa7;\">Em Destaque</div>\n      </div>\n    </div>\n\n    <div class=\"trust-row\">\n      <div class=\"trust-item\">ðŸ”’ Pagamento Seguro na Entrega</div>\n      <div class=\"trust-item\">ðŸšš Frete GrÃ¡tis para todo o Brasil</div>\n      <div class=\"trust-item\">ðŸ›¡ï¸ 7 Dias de Garantia</div>\n    </div>\n  </section>\n\n  <!-- BenefÃ­cios -->\n  <section id=\"beneficios\">\n    <div class=\"container\">\n      <div class=\"section-head\">\n        <h2>Por que o Barbeador 3 em 1 Ã© a <b>melhor escolha</b> para vocÃª</h2>\n        <p>Diferente das mÃ¡quinas comuns, este kit resolve tudo de uma vez sÃ³, com praticidade e economia.</p>\n      </div>\n\n      <div class=\"benefits-grid\">\n        <div class=\"benefit-card\">\n          <span class=\"benefit-icon\">ðŸª’</span>\n          <h3>Barba, Cabelo e Nariz</h3>\n          <p>TrÃªs funÃ§Ãµes em um Ãºnico aparelho. VocÃª nÃ£o precisa comprar aparelhos separados.</p>\n        </div>\n        <div class=\"benefit-card\">\n          <span class=\"benefit-icon\">ðŸ§¼</span>\n          <h3>CabeÃ§as RemovÃ­veis</h3>\n          <p>Todas as cabeÃ§as sÃ£o fÃ¡ceis de retirar e lavar, garantindo higiene total apÃ³s cada uso.</p>\n        </div>\n        <div class=\"benefit-card\">\n          <span class=\"benefit-icon\">ðŸ”‹</span>\n          <p>Sem fio e portÃ¡til. Leve para onde quiser e use a qualquer hora, sem depender de tomada.</p>\n        </div>\n        <div class=\"benefit-card\">\n          <span class=\"benefit-icon\">âš¡</span>\n          <p>Motor potente com corte preciso e seguro, ideal para uso diÃ¡rio sem irritar a pele.</p>\n        </div>\n        <div class=\"benefit-card\">\n          <span class=\"benefit-icon\">ðŸŽ¯</span>\n          <p>Acabamento profissional em casa. Economize tempo e dinheiro com barbearias e salÃµes.</p>\n        </div>\n        <div class=\"benefit-card\">\n          <span class=\"benefit-icon\">ðŸ“¦</span>\n          <p>Kit completo pronto para presentear. Ideal para namorado, marido, pai ou amigo.</p>\n        </div>\n      </div>\n    </div>\n  </section>\n\n  <!-- Kit -->\n  <section id=\"kit\" style=\"background:var(--white);\">\n    <div class=\"container\">\n      <div class=\"section-head\">\n        <h2>O que vem no <b>Kit Completo</b></h2>\n        <p>Tudo o que o homem moderno precisa para manter a higiene em dia.</p>\n      </div>\n      <div class=\"kit-grid\">\n        <div class=\"kit-item\"><div class=\"num\">1</div><h4>Motor Principal</h4><p>Corpo ergonÃ´mico e potente para uso sem fio.</p></div>\n        <div class=\"kit-item\"><div class=\"num\">2</div><h4>CabeÃ§a de Barbeador</h4><p>Barba rente e precisa, com acabamento profissional.</p></div>\n        <div class=\"kit-item\"><div class=\"num\">3</div><h4>CabeÃ§a Aparador de Cabelo</h4><p>Corte e aparagem de cabelos com diferentes tamanhos.</p></div>\n        <div class=\"kit-item\"><div class=\"num\">4</div><h4>CabeÃ§a de Nariz e Ouvido</h4><p>Remove pÃªlos indesejados com seguranÃ§a e precisÃ£o.</p></div>\n        <div class=\"kit-item\"><div class=\"num\">5</div><h4>Cabo de Carregamento</h4><p>Recarregue facilmente e mantenha o aparelho sempre pronto.</p></div>\n      </div>\n    </div>\n  </section>\n\n  <!-- Depoimentos -->\n  <section id=\"depoimentos\">\n    <div class=\"container\">\n      <div class=\"section-head\">\n        <h2>O que nossos clientes <b>estÃ£o dizendo</b></h2>\n        <p>Reais resultados de homens que confiaram no Barbeador 3 em 1.</p>\n      </div>\n\n      <div class=\"testimonials-grid\">\n        <div class=\"testimonial\">\n          <div class=\"stars\">â˜…â˜…â˜…â˜…â˜…</div>\n          <p>\"Muito prÃ¡tico! Uso para barba, cabelo e atÃ© o nariz. CabeÃ§as lavÃ¡veis fazem toda a diferenÃ§a na higiene.\"</p>\n          <div class=\"customer\">\n            <img src=\"https://i.pravatar.cc/150?u=1\" alt=\"Carlos\">\n            <div class=\"customer-info\"><strong>Carlos M.</strong><span>SÃ£o Paulo, SP</span></div>\n          </div>\n        </div>\n        <div class=\"testimonial\">\n          <div class=\"stars\">â˜…â˜…â˜…â˜…â˜…</div>\n          <p>\"Chegou rÃ¡pido, pagamento na entrega e frete grÃ¡tis. Superou minhas expectativas. Recomendo!\"</p>\n          <div class=\"customer\">\n            <img src=\"https://i.pravatar.cc/150?u=2\" alt=\"Roberto\">\n            <div class=\"customer-info\"><strong>Roberto L.</strong><span>Rio de Janeiro, RJ</span></div>\n          </div>\n        </div>\n        <div class=\"testimonial\">\n          <div class=\"stars\">â˜…â˜…â˜…â˜…â˜…</div>\n          <p>\"Ideal para viagens. Levo na mochila e nÃ£o preciso mais de trÃªs aparelhos diferentes. Top!\"</p>\n          <div class=\"customer\">\n            <img src=\"https://i.pravatar.cc/150?u=3\" alt=\"Fernando\">\n            <div class=\"customer-info\"><strong>Fernando T.</strong><span>Belo Horizonte, MG</span></div>\n          </div>\n        </div>\n        <div class=\"testimonial\">\n          <div class=\"stars\">â˜…â˜…â˜…â˜…â˜…</div>\n          <p>\"Presenteei meu marido e ele amou. FÃ¡cil de usar, corta bem e Ã© simples de limpar.\"</p>\n          <div class=\"customer\">\n            <img src=\"https://i.pravatar.cc/150?u=4\" alt=\"Amanda\">\n            <div class=\"customer-info\"><strong>Amanda S.</strong><span>Curitiba, PR</span></div>\n          </div>\n        </div>\n      </div>\n    </div>\n  </section>\n\n  <!-- Garantia -->\n  <div class=\"container\">\n    <div class=\"guarantee\">\n      <h3>ðŸ›¡ï¸ 7 Dias de Garantia Incondicional</h3>\n      <p>Compre, use e se nÃ£o estiver satisfeito, devolvemos seu dinheiro sem burocracia.</p>\n    </div>\n  </div>\n\n  <!-- Oferta -->\n  <section id=\"oferta\" class=\"offer\">\n    <div class=\"container\">\n      <h2>Oferta Especial Hoje</h2>\n      <p>Leve o Kit Completo de Higiene Masculina por um preÃ§o imperdÃ­vel.</p>\n      <div class=\"offer-price\">\n        <span class=\"offer-old\">De R$ 189,00</span>\n        <span class=\"offer-new\">por apenas R$ 159,00</span>\n      </div>\n      <p class=\"offer-save\">Economia de R$ 30,00 + Frete GrÃ¡tis</p>\n      <button class=\"cta-offer\" onclick=\"document.getElementById('oferta').scrollIntoView({behavior:'smooth'}); alert('Redirecionando para o formulÃ¡rio de pedido com pagamento na entrega e frete grÃ¡tis.')\">\n        Sim, Quero o Meu Kit por R$ 159,00\n      </button>\n      <div class=\"countdown\">â° Oferta vÃ¡lida por tempo limitado. Garanta o seu agora!</div>\n    </div>\n  </section>\n\n  <!-- FAQ -->\n  <section style=\"background:var(--white);\">\n    <div class=\"container\">\n      <div class=\"section-head\">\n        <h2>Perguntas <b>Frequentes</b></h2>\n        <p>Tudo o que vocÃª precisa saber antes de comprar.</p>\n      </div>\n      <div class=\"faq-grid\">\n        <div class=\"faq-item\">\n          <div class=\"faq-q\">Como funciona o pagamento na entrega?<span class=\"faq-toggle\">â–¼</span></div>\n          <div class=\"faq-a\">VocÃª recebe o produto em casa e paga diretamente ao entregador, em dinheiro ou cartÃ£o, conforme a transportadora disponibilizar.</div>\n        </div>\n        <div class=\"faq-item\">\n          <div class=\"faq-q\">O frete Ã© realmente grÃ¡tis?<span class=\"faq-toggle\">â–¼</span></div>\n          <div class=\"faq-a\">Sim. Hoje estamos com frete grÃ¡tis para todo o Brasil na compra do Barbeador 3 em 1.</div>\n        </div>\n        <div class=\"faq-item\">\n          <div class=\"faq-q\">As cabeÃ§as sÃ£o fÃ¡ceis de lavar?<span class=\"faq-toggle\">â–¼</span></div>\n          <div class=\"faq-a\">Sim. Todas as cabeÃ§as sÃ£o removÃ­veis e podem ser lavadas em Ã¡gua corrente, garantindo higiene completa.</div>\n        </div>\n        <div class=\"faq-item\">\n          <div class=\"faq-q\">Qual Ã© o prazo de entrega?<span class=\"faq-toggle\">â–¼</span></div>\n          <div class=\"faq-a\">O prazo varia de acordo com a sua regiÃ£o, geralmente entre 5 e 12 dias Ãºteis apÃ³s a confirmaÃ§Ã£o do envio.</div>\n        </div>\n        <div class=\"faq-item\">\n          <div class=\"faq-q\">Tem garantia?<span class=\"faq-toggle\">â–¼</span></div>\n          <div class=\"faq-a\">Sim. VocÃª tem 7 dias de garantia incondicional. Se nÃ£o gostar, devolvemos seu dinheiro.</div>\n        </div>\n      </div>\n    </div>\n  </section>\n\n  <!-- CTA Sticky Mobile -->\n  <div class=\"sticky-cta\">\n    <span class=\"price\">por apenas R$ 159,00</span><br>\n    <button class=\"cta-sticky\" onclick=\"alert('Redirecionando para o checkout com pagamento na entrega e frete grÃ¡tis.')\">Comprar Agora</button>\n  </div>\n\n  <!-- Footer -->\n  <footer>\n    <div class=\"logo\">BARBEADOR<span>3EM1</span></div>\n    <p>SoluÃ§Ã£o Completa de Higiene Masculina</p>\n    <p>Pagamento na entrega â€¢ Frete grÃ¡tis â€¢ 7 dias de garantia</p>\n\n    <div class=\"footer-dados\" style=\"margin-top: 20px; padding-top: 20px; border-top: 1px solid #2c4a73; text-align: left; max-width: 600px; margin: 24px auto 0;\">\n      <p style=\"font-size: 0.85rem; color: #6c757d; font-weight: 700; margin-bottom: 6px;\">DADOS PARA NOTA FISCAL</p>\n      <p style=\"font-size: 0.82rem; color: #9fb3d1; margin-bottom: 3px;\"><strong>RazÃ£o Social:</strong> <span id=\"dados-razao-social\">Sua Empresa Ltda</span></p>\n      <p style=\"font-size: 0.82rem; color: #9fb3d1; margin-bottom: 3px;\"><strong>Nome Fantasia:</strong> <span id=\"dados-nome-fantasia\">Barbeador 3 em 1</span></p>\n      <p style=\"font-size: 0.82rem; color: #9fb3d1; margin-bottom: 3px;\"><strong>CNPJ:</strong> <span id=\"dados-cnpj\">00.000.000/0000-00</span></p>\n      <p style=\"font-size: 0.82rem; color: #9fb3d1; margin-bottom: 3px;\"><strong>EndereÃ§o:</strong> <span id=\"dados-endereco\">Rua das Flores, 123 â€” Centro â€” Sua Cidade/SP â€” CEP: 00000-000</span></p>\n      <p style=\"font-size: 0.82rem; color: #9fb3d1; margin-bottom: 3px;\"><strong>Telefone/WhatsApp:</strong> <span id=\"dados-telefone\">(11) 99999-9999</span></p>\n      <p style=\"font-size: 0.82rem; color: #9fb3d1; margin-bottom: 0;\"><strong>E-mail:</strong> <span id=\"dados-email\">contato@suaempresa.com.br</span></p>\n    </div>\n\n    <div class=\"footer-note\">Â© 2026 Barbeador 3 em 1. Todos os direitos reservados.</div>\n  </footer>\n\n  <script>\n    // FAQ toggle\n    document.querySelectorAll('.faq-q').forEach(q => {\n      q.addEventListener('click', () => {\n        const item = q.parentElement;\n        item.classList.toggle('open');\n      });\n    });\n\n    // Countdown simples (exemplo: 7 dias)\n    function updateCountdown() {\n      const end = new Date('Dec 24, 2026 23:59:59').getTime();\n      const now = new Date().getTime();\n      const diff = end - now;\n      const days = Math.floor(diff / (1000 * 60 * 60 * 24));\n      const el = document.querySelector('.countdown');\n      if (el) el.innerHTML = `â° Oferta vÃ¡lida por tempo limitado. Restam ${days > 0 ? days : 0} dias. Garanta o seu agora!`;\n    }\n    setInterval(updateCountdown, 1000);\n    updateCountdown();\\n  </script>\\n\\n  <!-- Carregar dados da empresa para nota fiscal -->\n    <script>\n      async function carregarDadosEmpresa() {\n        try {\n          const resposta = await fetch('http://192.168.15.10:3232/api/configuracao');\n          const dados = await resposta.json();\n          if (dados.empresa) {\n            const e = dados.empresa;\n            if (e.razao_social) document.getElementById('dados-razao-social').textContent = e.razao_social;\n            if (e.nome_fantasia) document.getElementById('dados-nome-fantasia').textContent = e.nome_fantasia;\n            if (e.cnpj) document.getElementById('dados-cnpj').textContent = e.cnpj;\n            if (e.endereco) document.getElementById('dados-endereco').textContent = e.endereco;\n            if (e.telefone) document.getElementById('dados-telefone').textContent = e.telefone;\n            if (e.email) document.getElementById('dados-email').textContent = e.email;\n          }\n        } catch (err) {\n          console.error('Erro ao carregar dados da empresa:', err);\n        }\n      }\n      carregarDadosEmpresa();\n    </script>\n  </body>\n</html>\n\n\n\n\n","admin":"<!doctype html>\n<html lang=\"pt-BR\"><head><meta charset=\"utf-8\">\n<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">\n<title>Admin — Configurações — Logzz02</title>\n<style>\nbody{font-family:system-ui,sans-serif;max-width:760px;margin:24px auto;padding:0 16px;color:#111}\n.cartao{border:1px solid #ccc;border-radius:10px;padding:16px;margin:14px 0}\n.estado{font-weight:600}.ok{color:#137333}.falta{color:#b3261e}\ninput{width:100%;padding:10px;margin:8px 0;box-sizing:border-box}\nbutton{padding:10px 18px;cursor:pointer}\n#msg{white-space:pre-wrap;border:1px solid #999;border-radius:8px;padding:12px;display:none;user-select:text}\na{color:#0b57d0}\n</style></head><body>\n<h1>Admin — Configurações — Logzz02</h1>\n<p>Cole cada chave na sua caixa e clique no Salvar dela, uma por vez.\nO valor fica guardado na tabela <b>Configurar</b> do banco deste projeto e\n<b>nunca aparece de volta na tela</b> — aqui só mostra “configurada” ou “não configurada”.</p>\n<p>O estado abaixo já vem do banco: chave <b>“Configurada ✓”</b> não\nprecisa ser colada de novo — cole só se for trocar o valor.</p>\n<p><label>Token do Admin (só para salvar ou aplicar; ver o estado não precisa):\n<input id=\"token\" type=\"password\" autocomplete=\"off\"></label>\n<button onclick=\"carregar()\">Abrir</button></p>\n<div id=\"msg\"></div><div id=\"lista\"></div>\n<div class=\"cartao\"><h3>Aplicar nas plataformas</h3>\n<p>Com as chaves A, B, D e E salvas, este botão grava os segredos no\nCloudflare automaticamente — você não precisa cadastrar nada lá na mão.</p>\n<button onclick=\"aplicar()\">Aplicar nas plataformas</button></div>\n<script>\nconst apiBase = new URLSearchParams(location.search).get('api')\n  || localStorage.getItem('api_configurar') || window.API_URL || '';\nif (apiBase) localStorage.setItem('api_configurar', apiBase);\nconst api = apiBase + '/api/configurar';\nconst cab = () => ({ 'Content-Type': 'application/json',\n  'X-Admin-Token': document.getElementById('token').value });\nfunction mostrar(texto, sucesso) {\n  const m = document.getElementById('msg');\n  m.style.display = 'block'; m.textContent = texto;\n  if (sucesso) setTimeout(() => { m.style.display = 'none'; }, 6000);\n  // erro fica fixo e selecionável, para copiar e colar de volta\n}\nasync function carregar() {\n  const r = await fetch(api, { headers: cab() });\n  const d = await r.json().catch(() => ({}));\n  if (!r.ok) return mostrar('Erro: ' + (d.erro || r.status), false);\n  if (d.exigeTokenParaSalvar) mostrar('Estado carregado do banco. ' +\n    'Para salvar ou aplicar, cole o Token do Admin (letra A) acima.', false);\n  document.getElementById('lista').innerHTML = d.chaves.map((c) => `\n    <div class=\"cartao\">\n      <h3>${c.letra}) ${c.nome}</h3>\n      <p>${c.rotulo}</p>\n      <p class=\"estado ${c.configurada ? 'ok' : 'falta'}\">${c.configurada ? 'Configurada ✓' : 'Não configurada'}</p>\n      <p><b>Onde pegar:</b> ${c.ondePegar} ${c.link ? `<a href=\"${c.link}\" target=\"_blank\" rel=\"noopener\">abrir</a>` : ''}</p>\n      <input id=\"campo-${c.nome}\" type=\"${c.segredo ? 'password' : 'text'}\" autocomplete=\"off\"\n             placeholder=\"${c.configurada ? 'Já configurada — cole só se for trocar' : 'Cole aqui o valor de ' + c.nome}\">\n      <button onclick=\"salvar('${c.nome}')\">Salvar ${c.letra})</button>\n    </div>`).join('');\n}\nasync function salvar(nome) {\n  const campo = document.getElementById('campo-' + nome);\n  const r = await fetch(api, { method: 'POST', headers: cab(),\n    body: JSON.stringify({ nome, valor: campo.value }) });\n  const d = await r.json().catch(() => ({}));\n  if (!r.ok) return mostrar('Erro: ' + (d.erro || r.status), false);\n  campo.value = ''; mostrar(d.mensagem, true); carregar();\n}\nasync function aplicar() {\n  const r = await fetch(api + '/aplicar', { method: 'POST', headers: cab(), body: '{}' });\n  const d = await r.json().catch(() => ({}));\n  mostrar(r.ok ? d.mensagem : 'Erro: ' + (d.erro || r.status), r.ok);\n}\ncarregar();\n</script></body></html>\n"};
__config.objetos = { Produtos: { listar: { publico: true, descricao: "Produtos do catálogo Logzz02 (Neon Logzz)", executar: async ({ sql, args }) => sql(
        'select id, nome, descricao, preco, preco_promocional, estoque,' +
        ' categoria, imagem_url, ativo, comissao_percentual' +
        ' from produtos order by id limit $1',
        [Math.min(Math.max(Number(args.limite) || 100, 1), 1000)]) } }, Vendas: { resumo: { publico: false, descricao: "Resumo de vendas e comissões (só Admin)", executar: async ({ sql }) => {
        const vendas = await sql(
          'select count(*)::int as total,' +
          ' coalesce(sum(valor),0) as valor_total,' +
          ' coalesce(sum(comissao_valor),0) as comissao_total from vendas',
          []);
        const comissoes = await sql(
          'select count(*)::int as total,' +
          ' coalesce(sum(valor),0) as valor_total from comissoes', []);
        return { vendas: vendas[0], comissoes: comissoes[0] };
      } } } };
const __tratar = __generica.criarManipuladorSite(__config, { criarApi: __nucleo.criarApi, criarConfigurar: __configurar.criarConfigurar, lojaSql: __configurar.lojaSql, sqlNeon: __neon.sqlNeon });
export default { fetch: (req, env) => __tratar(req, env) };
