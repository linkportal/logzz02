// logzz02 Worker 0.4.0 — gerado pelo framework-renato (api/servidor.cjs). Não edite aqui.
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
const __acesso = (() => {
// Acesso direto de desenvolvimento + interruptor de produção —
// padrão Renato (27/12/2026), igual em todos os projetos:
//
// 1) Durante o desenvolvimento existe sempre um botão "Acesso direto
//    (desenvolvimento)": entra sem senha e trabalha como Admin.
// 2) Na parte Admin fica o interruptor "Desenvolvimento acabou /
//    produção". O Renato liga quando for vender/produção: o acesso
//    direto some na hora (sessões de desenvolvimento param de valer)
//    e a senha/token passa a ser exigida.
// 3) O interruptor só muda com Admin de verdade (token Admin letra A
//    ou login de administrador com senha) — sessão de desenvolvimento
//    NÃO liga nem desliga, para ninguém travar o Renato fora nem
//    reabrir um projeto já em produção. Reversível só pelo Admin.
// 4) Segredo nunca enfraquece: salvar chave A–F, "Aplicar nas
//    plataformas", redefinir senha e gerenciar usuários continuam
//    exigindo token/senha real mesmo em desenvolvimento (quem chama
//    bloqueia essas rotas para a sessão de desenvolvimento), e valor
//    de chave nunca aparece na tela.
//
// Estado persistido na tabela `configurar` do projeto, chave
// MODO_PRODUCAO ('1' = produção, ausente/'0' = desenvolvimento,
// o padrão inicial). Não é segredo e não entra no catálogo A–F;
// nenhuma resposta devolve valor de chave.
//
// A sessão de desenvolvimento é um passe assinado (HMAC-SHA256 com
// material do servidor: ADMIN_TOKEN ou DATABASE_URL, que nunca saem
// daqui), válido por 12h, conferido a cada uso junto com o modo:
// ligou produção, o passe morre na hora. Vai no cabeçalho
// X-Acesso-Desenvolvimento ou no cookie acesso_desenvolvimento.
//
// Rotas (criarAcesso(...).tratar):
//   GET  /api/modo           -> { producao, desenvolvimento,
//                                 acessoDireto } (público, sem segredo)
//   POST /api/acesso-direto  -> só em desenvolvimento; devolve
//                               { ok, acesso, expiraEm } + cookie
//   POST /api/modo           -> { producao: true|false }, só Admin
//                               real (token ou autenticadoReal())
'use strict';

const CHAVE_MODO = 'MODO_PRODUCAO';
const CABECALHO = 'x-acesso-desenvolvimento';
const COOKIE = 'acesso_desenvolvimento';
const VALIDADE_MS = 12 * 60 * 60 * 1000;

function json(status, corpo, extra) {
  return new Response(JSON.stringify(corpo), {
    status,
    headers: Object.assign({
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers':
        'Content-Type, Authorization, X-Admin-Token, X-Acesso-Desenvolvimento, X-Requested-With',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    }, extra || {}),
  });
}
const erro = (status, msg) => Object.assign(new Error(msg), { status });

const b64url = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)))
  .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const deB64url = (s) => Uint8Array.from(
  atob(String(s).replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

function criarAcesso(opcoes) {
  const loja = opcoes.loja; // { listar(env)->Map, salvar(env,nome,valor) }
  const configurar = opcoes.configurar || null; // p/ conferir token A

  async function estado(env) {
    let producao = false;
    try {
      const bruto = await loja.listar(env);
      const v = String(bruto.get(CHAVE_MODO) || '').trim().toLowerCase();
      producao = v === '1' || v === 'true' || v === 'producao';
    } catch { producao = false; } // sem banco ainda = desenvolvimento
    return { producao, desenvolvimento: !producao, acessoDireto: !producao };
  }

  async function chaveAssinatura(env) {
    const material = (env && (env.ADMIN_TOKEN || env.DATABASE_URL)) || '';
    if (!material) return null;
    const hash = await crypto.subtle.digest('SHA-256',
      new TextEncoder().encode('acesso-desenvolvimento:' + material));
    return crypto.subtle.importKey('raw', hash,
      { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
  }

  async function emitir(env) {
    const modo = await estado(env);
    if (modo.producao) throw erro(403,
      'Projeto em produção: o acesso direto de desenvolvimento foi ' +
      'desligado. Entre com e-mail e senha (ou token Admin).');
    const chave = await chaveAssinatura(env);
    if (!chave) throw erro(503,
      'Servidor sem ADMIN_TOKEN/DATABASE_URL: acesso direto desligado');
    const expiraEm = Date.now() + VALIDADE_MS;
    const corpo = b64url(new TextEncoder().encode(JSON.stringify({
      tipo: 'desenvolvimento', exp: expiraEm,
      nonce: [...crypto.getRandomValues(new Uint8Array(8))]
        .map((b) => b.toString(16).padStart(2, '0')).join(''),
    })));
    const assinatura = await crypto.subtle.sign('HMAC', chave,
      new TextEncoder().encode(corpo));
    return { passe: corpo + '.' + b64url(assinatura), expiraEm };
  }

  function passeDaRequisicao(req) {
    const cab = req.headers.get(CABECALHO);
    if (cab) return cab.trim();
    for (const parte of (req.headers.get('cookie') || '').split(';')) {
      const i = parte.indexOf('=');
      if (i > 0 && parte.slice(0, i).trim() === COOKIE)
        return decodeURIComponent(parte.slice(i + 1).trim());
    }
    return '';
  }

  // Sessão de desenvolvimento válida AGORA (assinatura + prazo + modo).
  async function ehDesenvolvimento(req, env) {
    const passe = passeDaRequisicao(req);
    if (!passe) return false;
    const [corpo, assinatura] = passe.split('.');
    if (!corpo || !assinatura) return false;
    const chave = await chaveAssinatura(env);
    if (!chave) return false;
    let ok = false;
    try {
      ok = await crypto.subtle.verify('HMAC', chave,
        deB64url(assinatura), new TextEncoder().encode(corpo));
    } catch { return false; }
    if (!ok) return false;
    let dados = null;
    try {
      dados = JSON.parse(new TextDecoder().decode(deB64url(corpo)));
    } catch { return false; }
    if (!dados || dados.tipo !== 'desenvolvimento' ||
        !(dados.exp > Date.now())) return false;
    return !(await estado(env)).producao;
  }

  // Admin de verdade: token Admin válido (env ou letra A da
  // configurar) ou login de administrador com senha, conferido por
  // quem chama em autenticadoReal(req, env) -> boolean. Sessão de
  // desenvolvimento nunca conta aqui.
  async function ehAdminReal(req, env, autenticadoReal) {
    if (configurar) {
      const acesso = await configurar.estadoAcesso(req, env)
        .catch(() => null);
      if (acesso && acesso.tokenValido) return true;
    } else if (env.ADMIN_TOKEN) {
      const cab = req.headers.get('x-admin-token') ||
        (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
      if (cab !== '' && cab === env.ADMIN_TOKEN) return true;
    }
    if (typeof autenticadoReal === 'function')
      return Boolean(await autenticadoReal(req, env).catch(() => false));
    return false;
  }

  async function definir(req, env, producao, autenticadoReal) {
    if (!(await ehAdminReal(req, env, autenticadoReal)))
      throw erro(401,
        'O interruptor "desenvolvimento acabou / produção" só muda ' +
        'com Admin de verdade: cole o token Admin (letra A) ou entre ' +
        'com login de administrador. Acesso direto não muda o modo.');
    await loja.salvar(env, CHAVE_MODO, producao ? '1' : '0');
    return estado(env);
  }

  async function tratar(req, env, opcoesTratar) {
    const caminho = new URL(req.url).pathname.replace(/\/+$/, '') || '/';
    if (!['/api/modo', '/api/acesso-direto'].includes(caminho)) return null;
    try {
      if (req.method === 'OPTIONS') return json(204, {});
      if (caminho === '/api/modo' && req.method === 'GET')
        return json(200, Object.assign({ ok: true }, await estado(env)));
      if (caminho === '/api/acesso-direto' && req.method === 'POST') {
        const { passe, expiraEm } = await emitir(env);
        const seguro = new URL(req.url).protocol === 'https:' ? '; Secure' : '';
        return json(200, { ok: true, desenvolvimento: true,
          acesso: passe, expiraEm,
          mensagem: 'Acesso direto de desenvolvimento liberado. ' +
            'Salvar chaves, aplicar e o interruptor de produção ' +
            'continuam pedindo o token Admin.' }, {
          'Set-Cookie': COOKIE + '=' + passe +
            '; Path=/; HttpOnly; SameSite=Lax; Max-Age=' +
            Math.floor(VALIDADE_MS / 1000) + seguro });
      }
      if (caminho === '/api/modo' && req.method === 'POST') {
        const corpo = await req.json().catch(() => ({}));
        if (typeof corpo.producao !== 'boolean')
          throw erro(400, 'Informe { producao: true } para produção ' +
            'ou { producao: false } para voltar a desenvolvimento');
        const modo = await definir(req, env, corpo.producao,
          opcoesTratar && opcoesTratar.autenticadoReal);
        return json(200, Object.assign({ ok: true,
          mensagem: modo.producao
            ? 'Produção ligada: acesso direto desligado, senha/token ' +
              'exigidos. Para voltar, desligue aqui com o token Admin.'
            : 'Desenvolvimento ligado de novo: o botão de acesso ' +
              'direto voltou.' }, modo));
      }
      return json(405, { erro: 'Método não permitido em ' + caminho });
    } catch (e) {
      return json(e.status || 500, { erro: e.message || 'Erro interno' });
    }
  }

  return { estado, emitir, ehDesenvolvimento, ehAdminReal, definir,
    tratar, CHAVE_MODO, CABECALHO, COOKIE };
}


return { criarAcesso };
})();
const __backup = (() => {
// Backup do banco + código — padrão Renato (Motos03, 27/12/2026),
// igual em todos os projetos:
//
// - Exporta TODAS as tabelas de dados do Neon deste projeto, menos
//   `configurar`/`configuracoes` (chaves A–F nunca vão no arquivo;
//   recadastrar em Admin → Configurações) e menos credenciais:
//   colunas de senha/token (password, senha_hash etc.) ficam fora,
//   tabelas de sessão ficam fora e, na `settings`, chave com cara de
//   segredo fica fora.
// - Restaura por id (chave primária) SEM apagar nada: registro que já
//   existe é atualizado nos campos do arquivo (senha atual nunca é
//   sobrescrita), registro novo entra; usuário novo restaurado nasce
//   sem senha utilizável e precisa redefinir a senha.
// - A tela avisa quando o último backup passou de 7 dias (ou nunca
//   foi feito): a data fica em settings/backup_last_export.
// - "Baixar código (.zip)" aponta para o zip do repositório GitHub
//   (versão publicada), como no Motos03.
// - Acesso: quem chama decide em `autorizar(req, env)` — token Admin
//   de verdade OU acesso direto de desenvolvimento; em produção o
//   acesso direto não vale e só o token (ou login Admin) entra.
//
// Rotas (criarBackup(...).tratar):
//   POST /api/backup {action:'status'|'diagnose'} -> contagens,
//        último backup, vencido (>=7 dias), zip do código
//   POST /api/backup {action:'export'}  -> payload completo + resumo
//   POST /api/backup {action:'import', payload} -> restaura por id
//   GET  /api/backup/codigo -> redireciona para o zip do GitHub
// Uma consulta só por ação de leitura, para não estourar o limite de
// subrequests do Worker.
'use strict';

const TABELAS_FORA = ['configurar', 'configuracoes', 'sessoes', 'sessions'];
const COLUNA_CREDENCIAL =
  /^(password|senha|senha_hash|password_hash|token|access_token|refresh_token|secret|api_key|chave_secreta)$/i;
const CHAVE_SECRETA_SETTINGS =
  '(secret|token|senha|password|api[_-]?key|chave)';
const IDENT = /^[a-z_][a-z0-9_]*$/;
const SENHA_RESTAURADA = 'backup-sem-senha-redefinir';

function criarBackup(config) {
  const servico = config.servico || 'projeto';
  const sql = config.sql; // (env, query, params) -> rows
  const autorizar = config.autorizar;
  const tabelasFora = new Set([...TABELAS_FORA, ...(config.tabelasFora || [])]);
  const codigoZip = config.codigoZip || null;

  const erro = (status, msg) => Object.assign(new Error(msg), { status });
  function json(status, corpo) {
    return new Response(JSON.stringify(corpo), {
      status,
      headers: { 'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Headers':
          'Content-Type, Authorization, X-Admin-Token, X-Acesso-Desenvolvimento, X-Acesso-Direto',
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS' },
    });
  }

  // Estrutura atual do banco: tabelas de dados, colunas, chave
  // primária e dependências (FK) para restaurar na ordem certa.
  async function estrutura(env) {
    const colunas = await sql(env,
      'select table_name, column_name, data_type, is_nullable, ' +
      'column_default from information_schema.columns ' +
      "where table_schema = 'public' order by table_name, ordinal_position",
      []);
    const pks = await sql(env,
      'select tc.table_name, kcu.column_name from ' +
      'information_schema.table_constraints tc join ' +
      'information_schema.key_column_usage kcu on ' +
      'kcu.constraint_name = tc.constraint_name and ' +
      'kcu.table_schema = tc.table_schema where ' +
      "tc.constraint_type = 'PRIMARY KEY' and tc.table_schema = 'public' " +
      'order by tc.table_name, kcu.ordinal_position', []);
    const fks = await sql(env,
      'select tc.table_name as tabela, ccu.table_name as depende_de from ' +
      'information_schema.table_constraints tc join ' +
      'information_schema.constraint_column_usage ccu on ' +
      'ccu.constraint_name = tc.constraint_name and ' +
      'ccu.table_schema = tc.table_schema where ' +
      "tc.constraint_type = 'FOREIGN KEY' and tc.table_schema = 'public'",
      []).catch(() => []);
    const tabelas = new Map();
    for (const c of colunas) {
      if (!IDENT.test(c.table_name) || tabelasFora.has(c.table_name)) continue;
      if (!tabelas.has(c.table_name))
        tabelas.set(c.table_name, { nome: c.table_name, colunas: [], pk: [],
          dependeDe: new Set() });
      tabelas.get(c.table_name).colunas.push(c);
    }
    for (const p of pks)
      if (tabelas.has(p.table_name)) tabelas.get(p.table_name).pk.push(p.column_name);
    for (const f of fks)
      if (tabelas.has(f.tabela) && tabelas.has(f.depende_de) &&
          f.tabela !== f.depende_de)
        tabelas.get(f.tabela).dependeDe.add(f.depende_de);
    return tabelas;
  }

  const colunasExportaveis = (t) => t.colunas
    .map((c) => c.column_name)
    .filter((c) => IDENT.test(c) && !COLUNA_CREDENCIAL.test(c));
  const filtroSettings = (t) =>
    (t.nome === 'settings' && t.colunas.some((c) => c.column_name === 'key'))
      ? " where key !~* '" + CHAVE_SECRETA_SETTINGS + "'" : '';

  async function contagens(env, tabelas) {
    const lista = [...tabelas.values()];
    if (!lista.length) return [];
    const partes = lista.map((t) =>
      "select '" + t.nome + "' as tabela, count(*)::int as n from " +
      t.nome + filtroSettings(t));
    const rows = await sql(env, partes.join(' union all '), []);
    const mapa = new Map(rows.map((r) => [r.tabela, r.n]));
    return lista.map((t) => ({ table: t.nome, count: mapa.get(t.nome) || 0 }));
  }

  async function ultimoBackup(env, tabelas) {
    const t = tabelas.get('settings');
    if (!t || !t.colunas.some((c) => c.column_name === 'key') ||
        !t.colunas.some((c) => c.column_name === 'value')) return null;
    try {
      const rows = await sql(env,
        "select value from settings where key = 'backup_last_export'", []);
      if (!rows.length) return null;
      const v = typeof rows[0].value === 'string'
        ? JSON.parse(rows[0].value) : rows[0].value;
      return v && v.at ? { at: String(v.at), rows: Number(v.rows || 0),
        tables: Number(v.tables || 0) } : null;
    } catch { return null; }
  }

  async function registrarExportacao(env, tabelas, info) {
    const t = tabelas.get('settings');
    if (!t || !t.colunas.some((c) => c.column_name === 'key') ||
        !t.colunas.some((c) => c.column_name === 'value')) return;
    const tipo = t.colunas.find((c) => c.column_name === 'value').data_type;
    const cast = tipo === 'jsonb' || tipo === 'json' ? '::' + tipo : '';
    try {
      await sql(env,
        'insert into settings (key, value) values ' +
        "('backup_last_export', $1" + cast + ') on conflict (key) ' +
        'do update set value = excluded.value',
        [JSON.stringify(info)]);
    } catch { /* informativo: não impede o backup */ }
  }

  function situacao(ultimo) {
    const dias = ultimo
      ? Math.floor((Date.now() - new Date(ultimo.at).getTime()) / 86400000)
      : null;
    return { ultimo_backup: ultimo, dias_desde_ultimo: dias,
      vencido: dias === null || dias >= 7, aviso_dias: 7 };
  }

  async function diagnosticar(env) {
    const tabelas = await estrutura(env);
    const counts = await contagens(env, tabelas);
    return { ok: true, servico, versao: config.versao || null,
      tables: counts,
      total_rows: counts.reduce((s, t) => s + t.count, 0),
      total_tables: counts.length,
      fora_do_arquivo: [...tabelasFora],
      codigo_zip: codigoZip,
      ...situacao(await ultimoBackup(env, tabelas)) };
  }

  async function exportar(env) {
    const tabelas = await estrutura(env);
    const lista = [...tabelas.values()];
    if (!lista.length)
      throw erro(502, 'Nenhuma tabela de dados encontrada para backup.');
    const partes = lista.map((t) =>
      "select '" + t.nome + "' as tabela, coalesce(json_agg(row_to_json(x))," +
      "'[]'::json) as linhas from (select " +
      colunasExportaveis(t).join(', ') + ' from ' + t.nome +
      filtroSettings(t) + ') x');
    const rows = await sql(env, partes.join(' union all '), []);
    const tables = {};
    const summary = {};
    for (const r of rows) {
      tables[r.tabela] = r.linhas || [];
      summary[r.tabela] = tables[r.tabela].length;
    }
    const total = Object.values(summary).reduce((s, n) => s + n, 0);
    const payload = {
      app: servico + '-backup', version: 2,
      created_at: new Date().toISOString(),
      servico, versao_sistema: config.versao || null,
      origem: 'Neon do projeto ' + servico + ' (banco atual do site)',
      fora_do_arquivo: [
        'configurar/configuracoes (chaves A–F: recadastrar em Admin → Configurações)',
        'credenciais: colunas de senha/token e tabelas de sessão',
        'settings: chaves com cara de segredo',
      ],
      summary, tables,
    };
    await registrarExportacao(env, tabelas,
      { at: payload.created_at, rows: total, tables: lista.length });
    return { ok: true, payload, summary, errors: {}, total_rows: total,
      readable_tables: lista.length, total_tables: lista.length,
      codigo_zip: codigoZip };
  }

  // Ordem de restauração: quem é referenciado entra primeiro.
  function ordemRestauracao(tabelas, presentes) {
    const ordem = [];
    const feito = new Set();
    const visitar = (nome, pilha) => {
      if (feito.has(nome) || pilha.has(nome)) return;
      pilha.add(nome);
      const t = tabelas.get(nome);
      if (t) for (const dep of t.dependeDe)
        if (presentes.has(dep)) visitar(dep, pilha);
      pilha.delete(nome);
      feito.add(nome);
      ordem.push(nome);
    };
    for (const nome of [...presentes].sort()) visitar(nome, new Set());
    return ordem;
  }

  function prepararLinhas(t, linhas) {
    const cols = new Set(t.colunas.map((c) => c.column_name));
    const preparadas = [];
    let puladas = 0;
    for (const linhaBruta of linhas) {
      if (!linhaBruta || typeof linhaBruta !== 'object') { puladas++; continue; }
      const { dados, ...resto } = linhaBruta;
      const junto = { ...(dados && typeof dados === 'object' ? dados : {}),
        ...resto };
      if (t.nome === 'settings' && junto.key &&
          new RegExp(CHAVE_SECRETA_SETTINGS, 'i').test(String(junto.key))) {
        puladas++; continue;
      }
      const saida = {};
      const extras = {};
      for (const [k, v] of Object.entries(junto)) {
        if (COLUNA_CREDENCIAL.test(k)) continue; // senha nunca volta
        if (cols.has(k)) saida[k] = v;
        else extras[k] = v;
      }
      if (Object.keys(extras).length && cols.has('dados'))
        saida.dados = { ...(saida.dados && typeof saida.dados === 'object'
          ? saida.dados : {}), ...extras };
      if (t.pk.length && t.pk.some((c) => saida[c] === undefined ||
          saida[c] === null)) { puladas++; continue; }
      preparadas.push(saida);
    }
    return { preparadas, puladas };
  }

  async function restaurarTabela(env, t, linhas) {
    const { preparadas, puladas } = prepararLinhas(t, linhas);
    if (!preparadas.length)
      return { inserted: 0, updated: 0, skipped: puladas };
    const cols = new Map(t.colunas.map((c) => [c.column_name, c]));
    // Coluna de credencial obrigatória fora do arquivo: registro novo
    // nasce com senha inutilizável (redefinir depois); o update abaixo
    // nunca toca nela, então senha atual fica intacta.
    const paraInserir = preparadas.map((l) => {
      const copia = { ...l };
      for (const c of t.colunas)
        if (COLUNA_CREDENCIAL.test(c.column_name) &&
            c.is_nullable === 'NO' && !c.column_default &&
            copia[c.column_name] === undefined)
          copia[c.column_name] = SENHA_RESTAURADA;
      return copia;
    });
    let inserted = 0;
    if (t.pk.length) {
      const rows = await sql(env,
        'insert into ' + t.nome + ' select * from ' +
        'jsonb_populate_recordset(null::' + t.nome + ', $1::jsonb) ' +
        'on conflict (' + t.pk.join(', ') + ') do nothing returning ' +
        t.pk[0], [JSON.stringify(paraInserir)]);
      inserted = rows.length;
      const comuns = Object.keys(preparadas[0]).filter((c) =>
        !t.pk.includes(c) && cols.has(c) &&
        preparadas.every((l) => c in l));
      let updated = 0;
      if (comuns.length) {
        const sets = comuns.map((c) => c + ' = r.' + c).join(', ');
        const onde = t.pk.map((c) => t.nome + '.' + c + ' = r.' + c)
          .join(' and ');
        const rowsUp = await sql(env,
          'update ' + t.nome + ' set ' + sets + ' from ' +
          'jsonb_populate_recordset(null::' + t.nome + ', $1::jsonb) r ' +
          'where ' + onde + ' returning ' + t.nome + '.' + t.pk[0],
          [JSON.stringify(preparadas)]);
        updated = rowsUp.length;
      }
      return { inserted, updated, skipped: puladas };
    }
    const rows = await sql(env,
      'insert into ' + t.nome + ' select * from ' +
      'jsonb_populate_recordset(null::' + t.nome + ', $1::jsonb) ' +
      'returning *', [JSON.stringify(paraInserir)]);
    return { inserted: rows.length, updated: 0, skipped: puladas };
  }

  async function importar(env, payload) {
    const entrada = payload && payload.tables;
    if (!entrada || typeof entrada !== 'object')
      throw erro(400, 'Arquivo inválido: não parece um backup deste ' +
        'sistema (falta o bloco "tables").');
    const tabelas = await estrutura(env);
    const presentes = new Set(Object.keys(entrada)
      .filter((nome) => tabelas.has(nome) && Array.isArray(entrada[nome])));
    const ignoradas = Object.keys(entrada).filter((nome) => !presentes.has(nome));
    const results = {};
    let pendentes = ordemRestauracao(tabelas, presentes)
      .filter((nome) => entrada[nome].length);
    // Duas passadas: FK que faltava na primeira entra na segunda.
    for (let passada = 0; passada < 2 && pendentes.length; passada++) {
      const falharam = [];
      for (const nome of pendentes) {
        try {
          results[nome] = await restaurarTabela(env, tabelas.get(nome),
            entrada[nome]);
        } catch (e) {
          results[nome] = { inserted: 0, updated: 0, error: e.message };
          falharam.push(nome);
        }
      }
      pendentes = falharam;
    }
    return { ok: true, results, ignoradas,
      aviso: 'Restauração por id, sem apagar nada. Senhas não voltam: ' +
        'usuário novo restaurado precisa redefinir a senha e as chaves ' +
        'A–F se recadastram em Admin → Configurações.' };
  }

  async function tratar(req, env) {
    const caminho = new URL(req.url).pathname.replace(/\/+$/, '') || '/';
    if (caminho !== '/api/backup' && caminho !== '/api/backup/codigo' &&
        caminho !== '/api/backup/status') return null;
    try {
      if (req.method === 'OPTIONS') return json(204, {});
      if (caminho === '/api/backup/codigo') {
        if (!codigoZip) return json(404,
          { erro: 'Zip do código não configurado neste projeto.' });
        return new Response(null,
          { status: 302, headers: { Location: codigoZip } });
      }
      const autorizado = await autorizar(req, env);
      if (!autorizado)
        throw erro(401, 'Backup exige Admin: em desenvolvimento a tela ' +
          'abre sozinha com acesso direto; em produção, entre com o ' +
          'token do Admin (letra A) ou login de administrador.');
      if (caminho === '/api/backup/status' && req.method === 'GET')
        return json(200, await diagnosticar(env));
      if (req.method !== 'POST')
        return json(405, { erro: 'Use POST em /api/backup ' +
          '{action: status|diagnose|export|import}' });
      const corpo = await req.json().catch(() => ({}));
      if (corpo.action === 'status' || corpo.action === 'diagnose')
        return json(200, await diagnosticar(env));
      if (corpo.action === 'export') return json(200, await exportar(env));
      if (corpo.action === 'import')
        return json(200, await importar(env, corpo.payload));
      return json(400, { erro: 'Ação de backup inválida: use ' +
        'status, diagnose, export ou import.' });
    } catch (e) {
      return json(e.status || 500, { erro: e.message || 'Erro interno' });
    }
  }

  return { tratar, diagnosticar, exportar, importar };
}


return { criarBackup };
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
        'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Admin-Token, X-Acesso-Desenvolvimento',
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

  // Acesso direto de desenvolvimento (api/acesso.cjs): em modo
  // desenvolvimento o passe vale como Admin para dados; em produção
  // não vale nada. Salvar chave/aplicar/interruptor nunca aceitam o
  // passe — isso é do configurar.cjs/acesso.cjs, que só olham token.
  async function ehDesenvolvimento(req, env) {
    return config.acesso
      ? config.acesso.ehDesenvolvimento(req, env).catch(() => false)
      : false;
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
        const admin = ehAdmin(req, env) || await ehDesenvolvimento(req, env);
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

      if (!ehAdmin(req, env) && !(await ehDesenvolvimento(req, env)))
        exigirAdmin(req, env); // lança 401/503 com a mensagem padrão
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
//   GET  /api/modo                  -> { producao, desenvolvimento,
//                                       acessoDireto } (público)
//   POST /api/acesso-direto         -> passe sem senha, só em
//                                       desenvolvimento (acesso.cjs)
//   POST /api/modo {producao}       -> interruptor, só token Admin
//   POST /api/backup                -> backup do BD (api/backup.cjs):
//        status/diagnose/export/import; token Admin ou acesso
//        direto em desenvolvimento; sem configurar/credenciais
//   GET  /api/backup/codigo         -> zip do código (GitHub)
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
    criarAcesso: require('./acesso.cjs').criarAcesso,
    criarBackup: require('./backup.cjs').criarBackup,
  }; } catch { return {}; } // Worker embutido: deps vêm de fora
}

function criarApiGenerica(config, deps) {
  const d = Object.assign({}, dependenciasPadrao(), deps || {});
  if (!d.criarApi || !d.criarConfigurar || !d.lojaSql || !d.sqlNeon)
    throw new Error('api/generica.cjs: dependências do framework não ' +
      'carregadas (nucleo/configurar/neon) — no Worker passe deps');
  const sql = config.sqlImpl || d.sqlNeon;
  const loja = config.lojaConfigurar || d.lojaSql(sql);
  const configurar = d.criarConfigurar({
    loja,
    workerNome: config.workerNome || config.servico,
    catalogo: config.catalogo,
    fetchImpl: config.fetchImpl,
  });
  // Acesso direto de desenvolvimento + interruptor de produção
  // (padrão 27/12/2026, api/acesso.cjs). Sem criarAcesso nas deps
  // (Worker antigo), a API segue só com token, sem quebrar.
  const acesso = d.criarAcesso
    ? d.criarAcesso({ loja, configurar }) : null;
  const nucleo = d.criarApi(Object.assign({}, config,
    { sqlImpl: sql, acesso }));
  // Backup padrão Motos03 (api/backup.cjs): todas as tabelas de
  // dados menos configurar/credenciais, restaurar por id sem
  // apagar, aviso de 7 dias e zip do código. Acesso: token Admin
  // de verdade ou passe de desenvolvimento (produção = só token).
  const backup = d.criarBackup ? d.criarBackup({
    servico: config.servico, versao: config.versao,
    codigoZip: config.codigoZip, tabelasFora: config.backupTabelasFora,
    sql: (env, query, params) => sql(env, query, params || []),
    autorizar: async (req, env) => {
      const estado = await configurar.estadoAcesso(req, env)
        .catch(() => ({ tokenValido: false }));
      if (estado.tokenValido) return true;
      return acesso ? acesso.ehDesenvolvimento(req, env).catch(() => false)
        : false;
    },
  }) : null;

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
        'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Admin-Token, X-Acesso-Desenvolvimento',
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
    const acessoCfg = await configurar.estadoAcesso(req, env)
      .catch(() => ({ modo: 'estado', tokenExiste: true, tokenValido: false }));
    const desenvolvimento = !acessoCfg.tokenValido && acesso
      ? await acesso.ehDesenvolvimento(req, env).catch(() => false)
      : false;
    const admin = acessoCfg.tokenValido || desenvolvimento;
    if (!def.publico && !admin) {
      if (!acessoCfg.tokenExiste)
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
      env, req, args, admin, desenvolvimento,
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
      if (acesso) {
        const rModo = await acesso.tratar(req, env);
        if (rModo) return rModo;
      }
      const rCfg = await configurar.tratar(req, env);
      if (rCfg) return rCfg;
      if (backup) {
        const rBackup = await backup.tratar(req, env);
        if (rBackup) return rBackup;
      }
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

  return { tratar, registro, configurar, nucleo, acesso, backup };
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
const __config = {"servico":"logzz02","versao":"0.4.0","urlSite":"https://logzz02.linkportal.workers.dev/","codigoZip":"https://github.com/linkportal/logzz02/archive/refs/heads/main.zip","tabelas":["produtos","links_afiliado","vendas","comissoes","configuracao_empresa","settings"],"publicas":["produtos"],"rotas":{"/":"index","/index.html":"index","/vendas":"vendas","/vendas/":"vendas","/vendas/index.html":"vendas","/admin":"admin","/admin-configuracoes.html":"admin"},"paginaReservaBase":"https://linkportal.github.io/logzz01"};
__config.paginas = {"index":"<!DOCTYPE html>\n<html lang=\"pt-BR\">\n<head>\n    <meta charset=\"UTF-8\">\n    <meta name=\"viewport\" content=\"width=device-width, initial-scale=1.0\">\n    <title>Logzz — Sistema de Afiliados, Produtores e Fornecedores</title>\n    <style>\n        * { margin: 0; padding: 0; box-sizing: border-box; }\n        body {\n            font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif;\n            line-height: 1.6;\n            color: #333;\n            background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);\n            min-height: 100vh;\n        }\n        .container {\n            max-width: 1200px;\n            margin: 0 auto;\n            padding: 0 20px;\n        }\n        header {\n            background: rgba(255,255,255,0.95);\n            padding: 1rem 0;\n            position: sticky;\n            top: 0;\n            z-index: 100;\n            box-shadow: 0 2px 10px rgba(0,0,0,0.1);\n        }\n        .nav {\n            display: flex;\n            justify-content: space-between;\n            align-items: center;\n            max-width: 1200px;\n            margin: 0 auto;\n            padding: 0 20px;\n        }\n        .logo {\n            font-size: 1.5rem;\n            font-weight: 800;\n            color: #667eea;\n            text-decoration: none;\n        }\n        .logo span { color: #764ba2; }\n        .nav-links {\n            display: flex;\n            gap: 2rem;\n            list-style: none;\n        }\n        .nav-links a {\n            text-decoration: none;\n            color: #555;\n            font-weight: 500;\n            transition: color 0.3s;\n        }\n        .nav-links a:hover { color: #667eea; }\n        .btn-primary {\n            background: #667eea;\n            color: white;\n            padding: 0.6rem 1.2rem;\n            border-radius: 6px;\n            text-decoration: none;\n            font-weight: 600;\n            transition: background 0.3s;\n        }\n        .btn-primary:hover { background: #5568d3; }\n\n        .hero {\n            text-align: center;\n            padding: 100px 20px;\n            color: white;\n        }\n        .hero h1 {\n            font-size: 3rem;\n            margin-bottom: 1rem;\n            line-height: 1.2;\n        }\n        .hero h1 span { color: #ffd700; }\n        .hero p {\n            font-size: 1.25rem;\n            margin-bottom: 2rem;\n            opacity: 0.95;\n            max-width: 700px;\n            margin-left: auto;\n            margin-right: auto;\n        }\n        .hero-actions {\n            display: flex;\n            gap: 1rem;\n            justify-content: center;\n            flex-wrap: wrap;\n        }\n        .btn-outline {\n            background: transparent;\n            color: white;\n            border: 2px solid white;\n            padding: 0.6rem 1.2rem;\n            border-radius: 6px;\n            text-decoration: none;\n            font-weight: 600;\n            transition: all 0.3s;\n        }\n        .btn-outline:hover {\n            background: white;\n            color: #667eea;\n        }\n\n        .features {\n            background: white;\n            padding: 80px 20px;\n        }\n        .section-title {\n            text-align: center;\n            font-size: 2rem;\n            margin-bottom: 3rem;\n            color: #333;\n        }\n        .section-title span { color: #667eea; }\n        .features-grid {\n            display: grid;\n            grid-template-columns: repeat(auto-fit, minmax(250px, 1fr));\n            gap: 2rem;\n            max-width: 1000px;\n            margin: 0 auto;\n        }\n        .feature-card {\n            background: #f8f9fa;\n            padding: 2rem;\n            border-radius: 12px;\n            text-align: center;\n            border: 1px solid #e9ecef;\n            transition: transform 0.3s;\n        }\n        .feature-card:hover { transform: translateY(-5px); }\n        .feature-icon { font-size: 2.5rem; margin-bottom: 1rem; display: block; }\n        .feature-card h3 { margin-bottom: 0.8rem; color: #667eea; }\n        .feature-card p { color: #666; font-size: 0.95rem; }\n\n        .cta {\n            background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);\n            padding: 80px 20px;\n            text-align: center;\n            color: white;\n        }\n        .cta h2 { font-size: 2.5rem; margin-bottom: 1rem; }\n        .cta p { font-size: 1.1rem; margin-bottom: 2rem; opacity: 0.95; }\n\n        footer {\n            background: rgba(255,255,255,0.9);\n            padding: 2rem 20px;\n            text-align: center;\n            color: #666;\n            font-size: 0.9rem;\n        }\n\n        @media (max-width: 768px) {\n            .hero h1 { font-size: 2rem; }\n            .nav-links { display: none; }\n            .hero-actions { flex-direction: column; align-items: center; }\n        }\n    </style>\n</head>\n<body>\n\n    <header>\n        <div class=\"nav\">\n            <a href=\"#\" class=\"logo\">Logzz<span>02</span></a>\n            <ul class=\"nav-links\">\n                <li><a href=\"#produtores\">Produtores</a></li>\n                <li><a href=\"#fornecedores\">Fornecedores</a></li>\n                <li><a href=\"#afiliados\">Afiliados</a></li>\n                <li><a href=\"login.html\">Entrar</a></li>\n                <li><a href=\"cadastro.html\">Cadastre-se</a></li>\n                <li><a href=\"admin-configuracoes.html\">Admin</a></li>\n            </ul>\n        </div>\n    </header>\n\n    <section class=\"hero\">\n        <h1>Venda mais com <span>Logzz</span></h1>\n        <p>Plataforma completa de afiliados para produtores, fornecedores e afiliados. Banco de dados na <strong>Neon</strong> e código no <strong>GitHub</strong>.</p>\n        <div class=\"hero-actions\">\n            <a href=\"#cadastro\" class=\"btn-primary\">Começar agora</a>\n            <a href=\"#recursos\" class=\"btn-outline\">Ver recursos</a>\n        </div>\n    </section>\n\n    <section id=\"recursos\" class=\"features\">\n        <h2 class=\"section-title\">Recursos para <span>todos</span></h2>\n        <div class=\"features-grid\">\n            <div class=\"feature-card\">\n                <span class=\"feature-icon\">🏭</span>\n                <h3>Produtores</h3>\n                <p>Cadastre seus produtos, gerencie estoque e acompanhe vendas em tempo real.</p>\n            </div>\n            <div class=\"feature-card\">\n                <span class=\"feature-icon\">🏢</span>\n                <h3>Fornecedores</h3>\n                <p>Disponibilize produtos para revenda e conecte-se com produtores e afiliados.</p>\n            </div>\n            <div class=\"feature-card\">\n                <span class=\"feature-icon\">🤝</span>\n                <h3>Afiliados</h3>\n                <p>Divulgue produtos e ganhe comissões por cada venda gerada pelo seu link.</p>\n            </div>\n            <div class=\"feature-card\">\n                <span class=\"feature-icon\">💳</span>\n                <h3>Pagamentos</h3>\n                <p>Integração com gateways de pagamento para receber comissões automaticamente.</p>\n            </div>\n            <div class=\"feature-card\">\n                <span class=\"feature-icon\">📊</span>\n                <h3>Relatórios</h3>\n                <p>Dashboards com vendas, cliques, conversões e comissões por período.</p>\n            </div>\n            <div class=\"feature-card\">\n                <span class=\"feature-icon\">🔐</span>\n                <h3>API Logzz</h3>\n                <p>Integre seus dados com a API oficial do Logzz para sincronizar produtos e vendas.</p>\n            </div>\n        </div>\n    </section>\n\n    <section class=\"cta\">\n        <h2>Pronto para começar?</h2>\n        <p>Crie sua conta grátis e comece a vender hoje mesmo.</p>\n        <a href=\"cadastro.html\" class=\"btn-primary\" style=\"background: #ffd700; color: #333;\">Criar conta grátis</a>\n    </section>\n\n    <footer>\n        <p>&copy; 2026 Logzz02 — Sistema de Afiliados, Produtores e Fornecedores. Site e API no Cloudflare (logzz02).</p>\n    </footer>\n\n</body>\n</html>","vendas":"<!DOCTYPE html>\n<html lang=\"pt-BR\">\n<head>\n<meta charset=\"UTF-8\">\n<meta name=\"viewport\" content=\"width=device-width, initial-scale=1.0\">\n<title>Casa Prática — Aspirador de Pó Portátil e Progressiva Vegetal Creme | Pague na entrega</title>\n<meta name=\"description\" content=\"Aspirador de Pó Portátil por R$ 139,99 e Progressiva Vegetal Creme por R$ 150,00, com frete grátis e pagamento na entrega pelo checkout Logzz.\">\n<style>\n*{margin:0;padding:0;box-sizing:border-box}\n:root{--verde:#137547;--verde-escuro:#0d5c37;--escuro:#1d3557;--cinza:#5b6572;--fundo:#f6f8f7;--borda:#e2e8e4}\nbody{font-family:system-ui,-apple-system,\"Segoe UI\",Roboto,Arial,sans-serif;line-height:1.6;color:#222;background:var(--fundo)}\n.topo{background:var(--verde);color:#fff;text-align:center;padding:10px 16px;font-weight:700}\nheader{background:#fff;border-bottom:1px solid var(--borda)}\n.header-inner{max-width:1100px;margin:0 auto;padding:14px 20px;display:flex;justify-content:space-between;align-items:center;gap:16px}\n.logo{font-weight:800;font-size:1.4rem;color:var(--escuro)}.logo span{color:var(--verde)}\nnav a{margin-left:20px;color:var(--cinza);font-weight:600;text-decoration:none}\n.hero{background:#fff;text-align:center;padding:48px 20px 32px}\n.selo{display:inline-block;background:#fff3cd;color:#856404;border:1px solid #ffeaa7;border-radius:20px;padding:6px 14px;font-weight:700;font-size:.9rem;margin-bottom:16px}\nh1{font-size:clamp(1.9rem,5vw,2.8rem);color:var(--escuro);line-height:1.15;margin-bottom:14px}h1 b{color:var(--verde)}\n.sub{color:var(--cinza);font-size:clamp(1rem,2.5vw,1.2rem);max-width:720px;margin:0 auto}\n.confianca{display:flex;gap:12px;justify-content:center;flex-wrap:wrap;margin-top:26px}\n.confianca span{background:#eef7f1;color:var(--verde-escuro);border:1px solid #cfe8d8;border-radius:20px;padding:8px 16px;font-weight:700;font-size:.9rem}\nsection{padding:44px 20px}.container{max-width:1100px;margin:0 auto}\n.produtos{display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:24px}\n.produto{background:#fff;border:1px solid var(--borda);border-radius:16px;padding:28px 24px;box-shadow:0 4px 20px rgba(0,0,0,.06);display:flex;flex-direction:column}\n.tag{align-self:flex-start;background:#eef7f1;color:var(--verde-escuro);font-weight:700;font-size:.85rem;border-radius:20px;padding:4px 12px;margin-bottom:14px}\n.produto h2{color:var(--escuro);font-size:1.6rem;line-height:1.25;margin-bottom:10px}\n.produto p{color:var(--cinza);margin-bottom:14px}\n.produto ul{list-style:none;margin-bottom:18px}.produto li{padding:6px 0 6px 28px;position:relative}\n.produto li::before{content:\"✓\";position:absolute;left:0;color:var(--verde);font-weight:800}\n.preco{font-size:2.2rem;font-weight:800;color:var(--verde);line-height:1.1}\n.preco-nota{color:var(--cinza);font-size:.95rem;margin:4px 0 18px}\n.cta{display:block;text-align:center;background:var(--verde);color:#fff;text-decoration:none;font-weight:800;font-size:1.1rem;padding:16px 20px;border-radius:12px;margin-top:auto}\n.cta:hover{background:var(--verde-escuro)}\n.cta-nota{text-align:center;color:var(--cinza);font-size:.85rem;margin-top:10px}\n.como{background:#fff;border-top:1px solid var(--borda);border-bottom:1px solid var(--borda)}\n.como h2,.duvidas h2{text-align:center;color:var(--escuro);font-size:clamp(1.6rem,4vw,2.1rem);margin-bottom:28px}\n.passos{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:20px}\n.passo{text-align:center;padding:22px;border:1px solid var(--borda);border-radius:12px;background:var(--fundo)}\n.num{display:inline-block;width:36px;height:36px;line-height:36px;border-radius:50%;background:var(--verde);color:#fff;font-weight:800;margin-bottom:12px}\n.passo h3{color:var(--escuro);margin-bottom:8px}.passo p{color:var(--cinza);font-size:.95rem}\n.duvidas details{background:#fff;border:1px solid var(--borda);border-radius:12px;padding:16px 20px;margin-bottom:12px}\n.duvidas summary{font-weight:700;color:var(--escuro);cursor:pointer}\n.duvidas details p{color:var(--cinza);margin-top:10px}\nfooter{text-align:center;color:var(--cinza);font-size:.9rem;padding:28px 20px 40px}\n@media(max-width:640px){nav{display:none}.header-inner{justify-content:center}}\n</style>\n</head>\n<body>\n<div class=\"topo\">Frete grátis &middot; Você só paga quando o produto chegar</div>\n<header><div class=\"header-inner\"><div class=\"logo\">Casa <span>Prática</span></div>\n<nav><a href=\"#produtos\">Produtos</a><a href=\"#como-funciona\">Como funciona</a><a href=\"#duvidas\">Dúvidas</a></nav></div></header>\n<div class=\"hero\">\n<span class=\"selo\">Pagamento na entrega</span>\n<h1>Peça agora e <b>pague só na entrega</b></h1>\n<p class=\"sub\">Dois produtos com frete grátis e checkout da Logzz. Você faz o pedido online e paga quando receber, sem pagar nada adiantado aqui nesta página.</p>\n<div class=\"confianca\"><span>✓ Frete grátis</span><span>✓ Pague na entrega</span><span>✓ Checkout Logzz</span></div>\n</div>\n<section id=\"produtos\"><div class=\"container\"><div class=\"produtos\">\n<article class=\"produto\" id=\"aspirador\">\n<span class=\"tag\">Para a casa</span>\n<h2>Aspirador de Pó Portátil</h2>\n<p>Um aspirador portátil para a limpeza do dia a dia. Veja a descrição completa do produto no checkout da Logzz antes de confirmar.</p>\n<ul><li>Formato portátil, fácil de guardar</li><li>Frete grátis</li><li>Pagamento na entrega</li></ul>\n<div class=\"preco\">R$ 139,99</div>\n<p class=\"preco-nota\">1 unidade &middot; frete grátis &middot; pague na entrega</p>\n<a class=\"cta\" href=\"https://entrega.logzz.com.br/pay/memgnygdg/oxnro-1-unidade\" rel=\"noopener\">Pedir o Aspirador — pagar na entrega</a>\n<p class=\"cta-nota\">Você será levado ao checkout da Logzz para confirmar o pedido.</p>\n</article>\n<article class=\"produto\" id=\"progressiva\">\n<span class=\"tag\">Para o cabelo</span>\n<h2>Progressiva Vegetal Creme</h2>\n<p>Creme de progressiva vegetal para cuidar dos fios em casa, seguindo as orientações do fabricante no checkout e na embalagem.</p>\n<ul><li>Progressiva em creme, de origem vegetal</li><li>Frete grátis</li><li>Pagamento na entrega</li></ul>\n<div class=\"preco\">R$ 150,00</div>\n<p class=\"preco-nota\">Frete grátis &middot; pague na entrega</p>\n<a class=\"cta\" href=\"https://entrega.logzz.com.br/pay/memknl6wl/nova-oferta--01-prog-sem-entrega-garantida-1907\" rel=\"noopener\">Pedir a Progressiva — pagar na entrega</a>\n<p class=\"cta-nota\">Você será levado ao checkout da Logzz para confirmar o pedido.</p>\n</article>\n</div></div></section>\n<section class=\"como\" id=\"como-funciona\"><div class=\"container\">\n<h2>Como funciona</h2>\n<div class=\"passos\">\n<div class=\"passo\"><span class=\"num\">1</span><h3>Escolha o produto</h3><p>Clique no botão do produto que você quer. O pedido é feito no checkout da Logzz.</p></div>\n<div class=\"passo\"><span class=\"num\">2</span><h3>Confirme o pedido</h3><p>Preencha seus dados de entrega no checkout e confira o valor total antes de confirmar.</p></div>\n<div class=\"passo\"><span class=\"num\">3</span><h3>Pague na entrega</h3><p>O produto é entregue no endereço informado e o pagamento é feito na entrega, nas condições mostradas no checkout.</p></div>\n</div></div></section>\n<section class=\"duvidas\" id=\"duvidas\"><div class=\"container\">\n<h2>Dúvidas frequentes</h2>\n<details><summary>Preciso pagar alguma coisa agora?</summary><p>Não nesta página. O pedido é confirmado no checkout da Logzz e o pagamento é feito na entrega, nas condições apresentadas lá.</p></details>\n<details><summary>O frete é grátis mesmo?</summary><p>Sim, os dois produtos desta página estão com frete grátis. Confira sempre o valor total no checkout antes de confirmar o pedido.</p></details>\n<details><summary>Qual é o preço de cada produto?</summary><p>Aspirador de Pó Portátil: R$ 139,99 (1 unidade). Progressiva Vegetal Creme: R$ 150,00. Os dois com frete grátis e pagamento na entrega.</p></details>\n<details><summary>Onde vejo os detalhes completos do produto?</summary><p>No checkout da Logzz de cada produto, ao clicar no botão de pedido. Lá estão a descrição completa e as condições de entrega e de pagamento.</p></details>\n</div></section>\n<footer>\n<p>Casa Prática &middot; Pedidos e pagamento processados pela Logzz no checkout de cada produto.</p>\n<p>Confira preço, condições de entrega e de pagamento no checkout antes de confirmar.</p>\n</footer>\n</body>\n</html>\n","admin":"<!doctype html>\n<html lang=\"pt-BR\"><head><meta charset=\"utf-8\">\n<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">\n<title>Admin — Configurações — Logzz02</title>\n<style>\nbody{font-family:system-ui,sans-serif;max-width:760px;margin:24px auto;padding:0 16px;color:#111}\n.cartao{border:1px solid #ccc;border-radius:10px;padding:16px;margin:14px 0}\n.estado{font-weight:600}.ok{color:#137333}.falta{color:#b3261e}\ninput{width:100%;padding:10px;margin:8px 0;box-sizing:border-box}\nbutton{padding:10px 18px;cursor:pointer}\n#msg{white-space:pre-wrap;border:1px solid #999;border-radius:8px;padding:12px;display:none;user-select:text}\na{color:#0b57d0}\n</style></head><body>\n<h1>Admin — Configurações — Logzz02</h1>\n<p>Cole cada chave na sua caixa e clique no Salvar dela, uma por vez.\nO valor fica guardado na tabela <b>Configurar</b> do banco deste projeto e\n<b>nunca aparece de volta na tela</b> — aqui só mostra “configurada” ou “não configurada”.</p>\n<p>O estado abaixo já vem do banco: chave <b>“Configurada ✓”</b> não\nprecisa ser colada de novo — cole só se for trocar o valor.</p>\n<p><label>Token do Admin (só para salvar ou aplicar; ver o estado não precisa):\n<input id=\"token\" type=\"password\" autocomplete=\"off\"></label>\n<button onclick=\"carregar()\">Abrir</button></p>\n<div id=\"msg\"></div><div id=\"lista\"></div>\n\n<div class=\"cartao\" id=\"cartao-modo\"><h3>Desenvolvimento / Produção</h3>\n<p id=\"modo-texto\">Conferindo o modo…</p>\n<p><button id=\"acesso-direto\" hidden>Acesso direto (desenvolvimento) — entrar sem senha</button></p>\n<p><label><input type=\"checkbox\" id=\"interruptor-producao\" style=\"width:auto\">\n<b>Desenvolvimento acabou / produção</b> — ligue quando for vender:\no acesso direto some e a senha/token passa a ser exigida.</label></p>\n<p><small>O interruptor só muda com o Token do Admin (letra A) colado\nacima. Salvar chave e aplicar também continuam pedindo o token,\nmesmo em desenvolvimento.</small></p></div>\n<div class=\"cartao\" id=\"cartao-backup\"><h3>Backup</h3>\n<p id=\"backup-texto\">Conferindo o último backup…</p>\n<p><button id=\"backup-exportar\">Baixar backup do banco (.json)</button>\n<a href=\"https://github.com/linkportal/logzz02/archive/refs/heads/main.zip\"><button type=\"button\">Baixar código (.zip)</button></a></p>\n<p><label>Restaurar backup (.json) — entra por id, sem apagar nada:\n<input id=\"backup-arquivo\" type=\"file\" accept=\".json,application/json\"></label>\n<button id=\"backup-restaurar\">Restaurar</button></p>\n<p><small>Exporta todas as tabelas de dados, menos a Configurar\n(chaves A–F) e senhas/credenciais. Guarde o arquivo na pasta de\nbackup da sua máquina (letra F). Em desenvolvimento entra com o\nacesso direto; em produção, cole o Token do Admin acima.</small></p>\n<div id=\"backup-contagens\"></div></div>\n<div class=\"cartao\"><h3>Aplicar nas plataformas</h3>\n<p>Com as chaves A, B, D e E salvas, este botão grava os segredos no\nCloudflare automaticamente — você não precisa cadastrar nada lá na mão.</p>\n<button onclick=\"aplicar()\">Aplicar nas plataformas</button></div>\n<script>\nconst apiBase = new URLSearchParams(location.search).get('api')\n  || localStorage.getItem('api_configurar') || window.API_URL || '';\nif (apiBase) localStorage.setItem('api_configurar', apiBase);\nconst api = apiBase + '/api/configurar';\nconst cab = () => ({ 'Content-Type': 'application/json',\n  'X-Admin-Token': document.getElementById('token').value });\nfunction mostrar(texto, sucesso) {\n  const m = document.getElementById('msg');\n  m.style.display = 'block'; m.textContent = texto;\n  if (sucesso) setTimeout(() => { m.style.display = 'none'; }, 6000);\n  // erro fica fixo e selecionável, para copiar e colar de volta\n}\nasync function carregar() {\n  const r = await fetch(api, { headers: cab() });\n  const d = await r.json().catch(() => ({}));\n  if (!r.ok) return mostrar('Erro: ' + (d.erro || r.status), false);\n  if (d.exigeTokenParaSalvar) mostrar('Estado carregado do banco. ' +\n    'Para salvar ou aplicar, cole o Token do Admin (letra A) acima.', false);\n  document.getElementById('lista').innerHTML = d.chaves.map((c) => `\n    <div class=\"cartao\">\n      <h3>${c.letra}) ${c.nome}</h3>\n      <p>${c.rotulo}</p>\n      <p class=\"estado ${c.configurada ? 'ok' : 'falta'}\">${c.configurada ? 'Configurada ✓' : 'Não configurada'}</p>\n      <p><b>Onde pegar:</b> ${c.ondePegar} ${c.link ? `<a href=\"${c.link}\" target=\"_blank\" rel=\"noopener\">abrir</a>` : ''}</p>\n      <input id=\"campo-${c.nome}\" type=\"${c.segredo ? 'password' : 'text'}\" autocomplete=\"off\"\n             placeholder=\"${c.configurada ? 'Já configurada — cole só se for trocar' : 'Cole aqui o valor de ' + c.nome}\">\n      <button onclick=\"salvar('${c.nome}')\">Salvar ${c.letra})</button>\n    </div>`).join('');\n}\nasync function salvar(nome) {\n  const campo = document.getElementById('campo-' + nome);\n  const r = await fetch(api, { method: 'POST', headers: cab(),\n    body: JSON.stringify({ nome, valor: campo.value }) });\n  const d = await r.json().catch(() => ({}));\n  if (!r.ok) return mostrar('Erro: ' + (d.erro || r.status), false);\n  campo.value = ''; mostrar(d.mensagem, true); carregar();\n}\nasync function aplicar() {\n  const r = await fetch(api + '/aplicar', { method: 'POST', headers: cab(), body: '{}' });\n  const d = await r.json().catch(() => ({}));\n  mostrar(r.ok ? d.mensagem : 'Erro: ' + (d.erro || r.status), r.ok);\n}\ncarregar();\n</script>\n<script>\n// Modo desenvolvimento/produção (padrão 27/12/2026): acesso direto\n// sem senha em desenvolvimento; interruptor só com token Admin.\nconst baseModo = (new URLSearchParams(location.search).get('api')\n  || localStorage.getItem('api_configurar') || window.API_URL || '');\nasync function carregarModo() {\n  try {\n    const r = await fetch(baseModo + '/api/modo');\n    const d = await r.json();\n    document.getElementById('interruptor-producao').checked = !!d.producao;\n    document.getElementById('acesso-direto').hidden = !d.acessoDireto;\n    document.getElementById('modo-texto').textContent = d.producao\n      ? 'Modo PRODUÇÃO: acesso direto desligado, senha/token exigidos.'\n      : 'Modo DESENVOLVIMENTO: acesso direto sem senha liberado' +\n        (sessionStorage.getItem('acesso_desenvolvimento') ? ' (ativo nesta aba).' : '.');\n  } catch (e) { /* API antiga sem /api/modo: cartão fica neutro */ }\n}\ndocument.getElementById('acesso-direto').onclick = async () => {\n  const r = await fetch(baseModo + '/api/acesso-direto',\n    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });\n  const d = await r.json().catch(() => ({}));\n  if (!r.ok) return mostrar('Erro: ' + (d.erro || r.status), false);\n  sessionStorage.setItem('acesso_desenvolvimento', d.acesso);\n  mostrar(d.mensagem, true); carregarModo();\n};\ndocument.getElementById('interruptor-producao').onchange = async (ev) => {\n  const producao = ev.target.checked;\n  if (!confirm(producao\n    ? 'Ligar PRODUÇÃO? O acesso direto some na hora e a senha/token passa a ser exigida.'\n    : 'Voltar para DESENVOLVIMENTO? O botão de acesso direto sem senha volta.')) {\n    ev.target.checked = !producao; return;\n  }\n  const r = await fetch(baseModo + '/api/modo', { method: 'POST',\n    headers: cab(), body: JSON.stringify({ producao }) });\n  const d = await r.json().catch(() => ({}));\n  if (!r.ok) { ev.target.checked = !producao;\n    return mostrar('Erro: ' + (d.erro || r.status), false); }\n  if (producao) sessionStorage.removeItem('acesso_desenvolvimento');\n  mostrar(d.mensagem, true); carregarModo();\n};\ncarregarModo();\n</script>\n<script>\n// Backup padrão Motos03: status com aviso de 7 dias, exportar BD,\n// restaurar por id sem apagar e zip do código (botão acima).\nasync function chamarBackup(corpo) {\n  const montar = () => {\n    const h = { 'Content-Type': 'application/json' };\n    const token = document.getElementById('token').value;\n    if (token) h['X-Admin-Token'] = token;\n    const passe = sessionStorage.getItem('acesso_desenvolvimento');\n    if (passe) h['X-Acesso-Desenvolvimento'] = passe;\n    return h;\n  };\n  let r = await fetch(baseModo + '/api/backup', { method: 'POST',\n    headers: montar(), body: JSON.stringify(corpo) });\n  if (r.status === 401 && !sessionStorage.getItem('acesso_desenvolvimento')) {\n    const rp = await fetch(baseModo + '/api/acesso-direto',\n      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });\n    const dp = await rp.json().catch(() => ({}));\n    if (dp.acesso) {\n      sessionStorage.setItem('acesso_desenvolvimento', dp.acesso);\n      r = await fetch(baseModo + '/api/backup', { method: 'POST',\n        headers: montar(), body: JSON.stringify(corpo) });\n    }\n  }\n  const d = await r.json().catch(() => ({}));\n  if (!r.ok) throw new Error(d.erro || ('HTTP ' + r.status));\n  return d;\n}\nasync function carregarBackup() {\n  try {\n    const d = await chamarBackup({ action: 'status' });\n    const quando = d.ultimo_backup\n      ? new Date(d.ultimo_backup.at).toLocaleString('pt-BR') +\n        ' (' + d.ultimo_backup.rows + ' registros, ' +\n        d.ultimo_backup.tables + ' tabelas)'\n      : 'nenhum ainda';\n    document.getElementById('backup-texto').innerHTML =\n      '<b>Último backup:</b> ' + quando +\n      (d.vencido\n        ? ' — <span class=\"falta\"><b>vencido (passou de 7 dias ou nunca ' +\n          'foi feito): baixe um novo.</b></span>'\n        : ' — <span class=\"ok\">em dia.</span>');\n    document.getElementById('backup-contagens').innerHTML =\n      '<small>' + d.tables.map((t) => t.table + ': ' + t.count).join(' · ') +\n      ' — total ' + d.total_rows + ' registros em ' + d.total_tables +\n      ' tabelas (configurar e senhas fora).</small>';\n  } catch (e) {\n    document.getElementById('backup-texto').textContent =\n      'Backup: ' + e.message;\n  }\n}\ndocument.getElementById('backup-exportar').onclick = async () => {\n  try {\n    const d = await chamarBackup({ action: 'export' });\n    const blob = new Blob([JSON.stringify(d.payload, null, 2)],\n      { type: 'application/json' });\n    const a = document.createElement('a');\n    a.href = URL.createObjectURL(blob);\n    a.download = 'logzz02-backup-' +\n      new Date().toISOString().slice(0, 10) + '.json';\n    a.click();\n    URL.revokeObjectURL(a.href);\n    mostrar('Backup baixado: ' + d.total_rows + ' registros em ' +\n      d.total_tables + ' tabelas. Guarde na pasta da letra F.', true);\n    carregarBackup();\n  } catch (e) { mostrar('Erro no backup: ' + e.message, false); }\n};\ndocument.getElementById('backup-restaurar').onclick = async () => {\n  const arquivo = document.getElementById('backup-arquivo').files[0];\n  if (!arquivo) return mostrar('Escolha o arquivo .json do backup antes de restaurar.', false);\n  if (!confirm('Restaurar este backup? Entra por id e atualiza os ' +\n      'registros do arquivo, sem apagar nada. Senhas não voltam.')) return;\n  try {\n    const payload = JSON.parse(await arquivo.text());\n    const d = await chamarBackup({ action: 'import', payload });\n    const resumo = Object.entries(d.results).map(([t, r]) =>\n      t + ': +' + r.inserted + ' novos, ' + r.updated + ' atualizados' +\n      (r.error ? ' ERRO ' + r.error : '')).join('\\n');\n    mostrar('Restauração concluída.\\n' + resumo +\n      (d.ignoradas.length ? '\\nIgnoradas (fora do backup): ' +\n        d.ignoradas.join(', ') : ''), false);\n    carregarBackup();\n  } catch (e) { mostrar('Erro ao restaurar: ' + e.message, false); }\n};\ncarregarBackup();\n</script>\n<script>\n// Olhinho mostrar/ocultar senha — padrão Renato (27/12/2026):\n// todo campo de senha (login, token Admin, chave A–F, credencial)\n// ganha um botão de olho ao lado para conferir o que foi digitado/\n// colado. Mostra só o que a pessoa acabou de digitar na caixa —\n// valor já salvo nunca volta do servidor, então nunca aparece aqui.\n//\n// Uso: incluir este script na página (ou embutir o código) e pronto:\n// ele liga sozinho, inclusive em campos criados depois (telas que\n// desenham formulários por JavaScript), via MutationObserver.\n// Manual: window.Olhinho.ligar(raizOpcional).\n(function () {\n  'use strict';\n  var OLHO = '<svg viewBox=\"0 0 24 24\" width=\"18\" height=\"18\" fill=\"none\" ' +\n    'stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" ' +\n    'stroke-linejoin=\"round\" aria-hidden=\"true\">' +\n    '<path d=\"M1 12s4-7 11-7 11 7 11 7-4 7-11 7S1 12 1 12z\"/>' +\n    '<circle cx=\"12\" cy=\"12\" r=\"3\"/></svg>';\n  var OLHO_FECHADO = '<svg viewBox=\"0 0 24 24\" width=\"18\" height=\"18\" ' +\n    'fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" ' +\n    'stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\">' +\n    '<path d=\"M17.94 17.94A10.6 10.6 0 0 1 12 19c-7 0-11-7-11-7a17.6 ' +\n    '17.6 0 0 1 4.06-4.94M9.9 4.24A9.5 9.5 0 0 1 12 5c7 0 11 7 11 7a17.7 ' +\n    '17.7 0 0 1-2.16 3.19M14.12 14.12A3 3 0 1 1 9.88 9.88\"/>' +\n    '<line x1=\"1\" y1=\"1\" x2=\"23\" y2=\"23\"/></svg>';\n\n  function estilo() {\n    if (document.getElementById('olhinho-estilo')) return;\n    var s = document.createElement('style');\n    s.id = 'olhinho-estilo';\n    s.textContent =\n      '.campo-senha{position:relative;display:block;flex:1}' +\n      '.campo-senha>input{width:100%;box-sizing:border-box;padding-right:42px}' +\n      '.olhinho{position:absolute;right:4px;top:50%;transform:translateY(-50%);' +\n      'background:none;border:0;cursor:pointer;padding:6px;line-height:0;' +\n      'color:inherit;opacity:.75;border-radius:6px}' +\n      '.olhinho:hover{opacity:1}';\n    document.head.appendChild(s);\n  }\n\n  function ligarUm(campo) {\n    if (!campo || campo.dataset.olhinho) return;\n    campo.dataset.olhinho = '1';\n    estilo();\n    var caixa = document.createElement('span');\n    caixa.className = 'campo-senha';\n    campo.parentNode.insertBefore(caixa, campo);\n    caixa.appendChild(campo);\n    var botao = document.createElement('button');\n    botao.type = 'button';\n    botao.className = 'olhinho';\n    botao.innerHTML = OLHO;\n    botao.title = 'Mostrar senha';\n    botao.setAttribute('aria-label', 'Mostrar senha');\n    botao.onclick = function () {\n      var mostrar = campo.type === 'password';\n      campo.type = mostrar ? 'text' : 'password';\n      botao.innerHTML = mostrar ? OLHO_FECHADO : OLHO;\n      botao.title = mostrar ? 'Ocultar senha' : 'Mostrar senha';\n      botao.setAttribute('aria-label', botao.title);\n      campo.focus();\n    };\n    caixa.appendChild(botao);\n  }\n\n  function ligar(raiz) {\n    (raiz || document).querySelectorAll('input[type=\"password\"]')\n      .forEach(ligarUm);\n  }\n\n  function iniciar() {\n    ligar(document);\n    new MutationObserver(function () { ligar(document); })\n      .observe(document.body, { childList: true, subtree: true });\n  }\n  if (document.readyState === 'loading')\n    document.addEventListener('DOMContentLoaded', iniciar);\n  else iniciar();\n\n  window.Olhinho = { ligar: ligar };\n})();\n\n</script>\n</body></html>\n"};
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
const __tratar = __generica.criarManipuladorSite(__config, { criarApi: __nucleo.criarApi, criarConfigurar: __configurar.criarConfigurar, lojaSql: __configurar.lojaSql, sqlNeon: __neon.sqlNeon, criarAcesso: __acesso.criarAcesso, criarBackup: __backup.criarBackup });
export default { fetch: (req, env) => __tratar(req, env) };
