#!/usr/bin/env node
// Teste de ponta a ponta da API do Pegada contra um servidor PocketBase rodando.
// Uso:
//   PEGADA_URL=http://127.0.0.1:8090 PB_ADMIN_EMAIL=... PB_ADMIN_SENHA=... node scripts/teste-api.mjs
// Cria um dono de teste (via superusuário), percorre o método inteiro pela API
// (níveis 0, 1 e 2) e sai com código 1 se qualquer verificação falhar.
// Nunca rode contra o app publicado: ele cria e apaga registros.

const BASE = (process.env.PEGADA_URL || 'http://127.0.0.1:8090').replace(/\/$/, '')
const ADMIN_EMAIL = process.env.PB_ADMIN_EMAIL
const ADMIN_SENHA = process.env.PB_ADMIN_SENHA
const IA_ESPERADA = process.env.PEGADA_TESTE_IA || 'desligada' // 'desligada' | 'simulada'

if (!ADMIN_EMAIL || !ADMIN_SENHA) {
  console.error('Defina PB_ADMIN_EMAIL e PB_ADMIN_SENHA (superusuário do servidor de teste).')
  process.exit(2)
}

let falhas = 0
let total = 0
function confere(nome, cond, detalhe) {
  total++
  if (cond) {
    console.log('  ok   ' + nome)
  } else {
    falhas++
    console.log('  FALHA ' + nome + (detalhe ? ' → ' + JSON.stringify(detalhe).slice(0, 400) : ''))
  }
}

async function http(method, path, { token, body } = {}) {
  const headers = { 'content-type': 'application/json' }
  if (token) headers.authorization = token
  const res = await fetch(BASE + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) })
  let json = null
  const txt = await res.text()
  try {
    json = txt ? JSON.parse(txt) : null
  } catch {
    json = { _texto: txt.slice(0, 200) }
  }
  return { status: res.status, json }
}

// Acha o id do registro criado: a API responde { resultado: { <tipo>_id: "..." } }.
function acharId(resultado) {
  if (!resultado || typeof resultado !== 'object') return null
  for (const [k, v] of Object.entries(resultado)) {
    if (k.endsWith('_id') && typeof v === 'string' && v) return v
  }
  return null
}

const emDias = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10)

// Contas por convite, Minha conta e registro de acesso.
async function contas({ t, suToken, donoId, login2 }) {
  const U = '/api/collections/users'
  const C = '/backend/v1/pegada/conta'
  const cfg = await http('GET', C + '/config')
  confere('conta: config pública diz se há e-mail', cfg.status === 200 && typeof cfg.json?.email === 'boolean', cfg)
  const cadastroAberto = await http('POST', U + '/records', {
    body: { email: 'aberto-' + Date.now() + '@pegada.teste', password: 'uma-senha-bem-longa', passwordConfirm: 'uma-senha-bem-longa' },
  })
  confere('conta: cadastro público continua fechado', cadastroAberto.status >= 400, cadastroAberto)
  const semAdmin = await http('POST', C + '/convites', { token: t, body: { email: 'x@pegada.teste' } })
  confere('conta: quem não administra não convida', semAdmin.status === 403, semAdmin)
  // O superusuário do servidor de teste promove o dono de teste a administrador.
  const promove = await http('PATCH', U + '/records/' + donoId, { token: suToken, body: { role: 'admin' } })
  confere('conta: superusuário define quem administra', promove.status === 200 && promove.json?.role === 'admin', promove)
  const autoPromove = await http('PATCH', U + '/records/' + login2.json?.record?.id, {
    token: login2.json?.token,
    body: { role: 'admin' },
  })
  confere('conta: ninguém se promove a administrador', autoPromove.status >= 400, autoPromove)

  const emailConv = 'convidada-' + Date.now() + '@pegada.teste'
  const conv = await http('POST', C + '/convites', { token: t, body: { email: emailConv } })
  const linkConv = conv.json?.link || ''
  const tokenConv = linkConv.split('/convite/')[1] || ''
  confere('conta: admin cria convite e recebe o link uma vez', conv.status === 200 && tokenConv.length === 40, conv)
  const lista = await http('GET', C + '/convites', { token: t })
  const naLista = (lista.json?.convites || []).find((c) => c.email === emailConv)
  confere('conta: lista de convites não expõe o token', lista.status === 200 && naLista?.situacao === 'pendente' && !JSON.stringify(lista.json).includes(tokenConv), lista)
  const verConv = await http('GET', C + '/convite/' + tokenConv)
  confere('conta: convite válido mostra o e-mail convidado', verConv.status === 200 && verConv.json?.valido === true && verConv.json?.email === emailConv, verConv)
  const convFalso = await http('GET', C + '/convite/' + 'A'.repeat(40))
  confere('conta: token inventado não vale', convFalso.status === 200 && convFalso.json?.valido === false, convFalso)
  const senhaCurta = await http('POST', C + '/convite/' + tokenConv + '/aceitar', { body: { nome: 'Convidada', senha: 'curta', aceito_aviso: true } })
  confere('conta: senha curta é recusada', senhaCurta.status === 400, senhaCurta)
  const senhaComum = await http('POST', C + '/convite/' + tokenConv + '/aceitar', { body: { nome: 'Convidada', senha: '1234567890', aceito_aviso: true } })
  confere('conta: senha comum é recusada', senhaComum.status === 400, senhaComum)
  const semAviso = await http('POST', C + '/convite/' + tokenConv + '/aceitar', { body: { nome: 'Convidada', senha: 'cavalo-bateria-grampo' } })
  confere('conta: sem aceitar o aviso de privacidade não cria', semAviso.status === 400, semAviso)
  const senhaConv = 'cavalo-bateria-grampo'
  const aceita = await http('POST', C + '/convite/' + tokenConv + '/aceitar', {
    body: { nome: 'Convidada de Teste', senha: senhaConv, fuso: 'America/Sao_Paulo', aceito_aviso: true },
  })
  confere('conta: convite aceito cria a conta', aceita.status === 200 && aceita.json?.ok === true, aceita)
  const reuso = await http('POST', C + '/convite/' + tokenConv + '/aceitar', { body: { nome: 'Outra', senha: 'cavalo-bateria-grampo', aceito_aviso: true } })
  confere('conta: convite só vale uma vez', reuso.status === 400, reuso)
  const entra = await http('POST', U + '/auth-with-password', { body: { identity: emailConv, password: senhaConv } })
  const tc = entra.json?.token
  const idConv = entra.json?.record?.id
  confere('conta: a pessoa convidada entra com a senha que escolheu', entra.status === 200 && !!tc && entra.json?.record?.verified === true, entra)
  const vazio = await http('GET', '/api/collections/projects/records', { token: tc })
  confere('conta: conta nova começa vazia', vazio.status === 200 && (vazio.json?.items || []).length === 0, vazio)
  const capNova = await http('POST', '/backend/v1/pegada/op/capturar', { token: tc, body: { texto: 'Primeira captura da convidada' } })
  confere('conta: conta nova já usa o método', capNova.status === 200, capNova)

  // Minha conta
  const novoNome = await http('PATCH', U + '/records/' + idConv, { token: tc, body: { name: 'Convidada Renomeada' } })
  confere('minha conta: a pessoa troca o próprio nome', novoNome.status === 200 && novoNome.json?.name === 'Convidada Renomeada', novoNome)
  const trocaEmail = await http('PATCH', U + '/records/' + idConv, { token: tc, body: { email: 'trocado@pegada.teste' } })
  confere('minha conta: e-mail não muda sem confirmação', trocaEmail.status >= 400, trocaEmail)
  const semAtual = await http('PATCH', U + '/records/' + idConv, { token: tc, body: { password: 'outra-senha-bem-longa', passwordConfirm: 'outra-senha-bem-longa' } })
  confere('minha conta: trocar senha exige a senha atual', semAtual.status >= 400, semAtual)
  const fracaNova = await http('PATCH', U + '/records/' + idConv, { token: tc, body: { oldPassword: senhaConv, password: 'qwertyuiop', passwordConfirm: 'qwertyuiop' } })
  confere('minha conta: senha nova comum é recusada', fracaNova.status === 400, fracaNova)
  const senhaNova = 'girassol-martelo-vento'
  const troca = await http('PATCH', U + '/records/' + idConv, { token: tc, body: { oldPassword: senhaConv, password: senhaNova, passwordConfirm: senhaNova } })
  confere('minha conta: a pessoa troca a própria senha', troca.status === 200, troca)
  const tokenVelho = await http('GET', U + '/records/' + idConv, { token: tc })
  confere('minha conta: trocar a senha encerra a sessão antiga', tokenVelho.status >= 400, tokenVelho)
  const entra2 = await http('POST', U + '/auth-with-password', { body: { identity: emailConv, password: senhaNova } })
  const tc2 = entra2.json?.token
  confere('minha conta: a senha nova entra', entra2.status === 200 && !!tc2, entra2)
  const sair = await http('POST', C + '/sair-de-todos', { token: tc2 })
  const tc3 = sair.json?.token
  confere('minha conta: sair de todos devolve uma sessão nova', sair.status === 200 && !!tc3 && tc3 !== tc2, sair)
  const velho2 = await http('GET', U + '/records/' + idConv, { token: tc2 })
  const novo3 = await http('GET', U + '/records/' + idConv, { token: tc3 })
  confere('minha conta: as outras sessões caem e a atual continua', velho2.status >= 400 && novo3.status === 200, { velho: velho2.status, novo: novo3.status })

  // Registro de acesso
  await http('POST', U + '/auth-with-password', { body: { identity: emailConv, password: 'senha-errada-de-teste' } })
  const meus = await http('GET', '/api/collections/access_events/records?sort=-created&perPage=50', { token: tc3 })
  const tipos = (meus.json?.items || []).map((x) => x.kind)
  confere(
    'acesso: a pessoa vê as próprias entradas, falhas e trocas',
    ['conta_criada', 'entrada', 'senha_trocada', 'sessoes_encerradas', 'falha_entrada'].every((k) => tipos.includes(k)),
    tipos,
  )
  confere('acesso: o registro não guarda senha nem token', !JSON.stringify(meus.json).includes(senhaNova) && !JSON.stringify(meus.json).includes(tc3), null)
  const alheios = await http('GET', '/api/collections/access_events/records?perPage=200', { token: login2.json?.token })
  confere('acesso: ninguém lê o registro de outra pessoa', alheios.status === 200 && (alheios.json?.items || []).every((x) => x.user_id === login2.json?.record?.id), alheios)
  const todosNegado = await http('GET', C + '/acessos', { token: tc3 })
  const todos = await http('GET', C + '/acessos', { token: t })
  confere('acesso: só quem administra vê o registro de todos', todosNegado.status === 403 && todos.status === 200 && (todos.json?.acessos || []).length > 0, { negado: todosNegado.status, todos: todos.status })

  // Exportar, uso agregado e excluir conta
  const exp = await http('GET', C + '/exportar', { token: tc3 })
  const expTexto = JSON.stringify(exp.json || {})
  confere('conta: a pessoa exporta os próprios dados', exp.status === 200 && expTexto.includes('Primeira captura da convidada') && exp.json?.conta?.email === emailConv, { status: exp.status })
  confere('conta: a exportação não traz senha, token nem dados de outra pessoa', !expTexto.includes('tokenKey') && !expTexto.includes('token_hash') && !expTexto.includes('password') && !expTexto.includes(donoId), null)
  const usoNegado = await http('GET', C + '/uso', { token: tc3 })
  const uso = await http('GET', C + '/uso', { token: t })
  const usoDono = (uso.json?.uso || []).find((x) => x.id === donoId)
  const usoConv = (uso.json?.uso || []).find((x) => x.id === idConv)
  confere('uso: só quem administra vê as contagens', usoNegado.status === 403 && uso.status === 200, { negado: usoNegado.status, uso: uso.status })
  confere('uso: conta dias e operações por pessoa, sem conteúdo', usoDono?.operacoes_28 > 5 && usoDono?.dias_com_uso_7 === 1 && usoConv?.operacoes_28 >= 1 && !JSON.stringify(uso.json).includes('Primeira captura'), { dono: usoDono, conv: usoConv })
  {
    const emailSai = 'vai-sair-' + Date.now() + '@pegada.teste'
    const cv = await http('POST', C + '/convites', { token: t, body: { email: emailSai } })
    const tk = (cv.json?.link || '').split('/convite/')[1]
    const senhaSai = 'tijolo-nuvem-cadeira'
    await http('POST', C + '/convite/' + tk + '/aceitar', { body: { nome: 'Vai Sair', senha: senhaSai, aceito_aviso: true } })
    const ls = await http('POST', U + '/auth-with-password', { body: { identity: emailSai, password: senhaSai } })
    const ts = ls.json?.token
    await http('POST', '/backend/v1/pegada/op/capturar', { token: ts, body: { texto: 'Captura que vai embora' } })
    const semSenha = await http('POST', C + '/excluir', { token: ts, body: { senha: 'errada-errada', confirmo: 'EXCLUIR' } })
    const semPalavra = await http('POST', C + '/excluir', { token: ts, body: { senha: senhaSai } })
    confere('conta: excluir exige a senha e a confirmação', semSenha.status === 400 && semPalavra.status === 400, { senha: semSenha.status, palavra: semPalavra.status })
    const exclui = await http('POST', C + '/excluir', { token: ts, body: { senha: senhaSai, confirmo: 'EXCLUIR' } })
    const naoEntra = await http('POST', U + '/auth-with-password', { body: { identity: emailSai, password: senhaSai } })
    const sobras = await http('GET', '/api/collections/captures/records?filter=' + encodeURIComponent(`user_id="${ls.json?.record?.id}"`), { token: suToken })
    confere('conta: excluir apaga a conta e tudo o que era dela', exclui.status === 200 && naoEntra.status >= 400 && (sobras.json?.items || []).length === 0, { exclui: exclui.status, entra: naoEntra.status, sobras: sobras.json?.items?.length })
    const adminSai = await http('POST', C + '/excluir', { token: t, body: { senha: 'qualquer', confirmo: 'EXCLUIR' } })
    confere('conta: quem administra não se exclui por engano', adminSai.status === 400, adminSai)
  }

  // Desativar e reativar
  const pessoas = await http('GET', C + '/pessoas', { token: t })
  confere('conta: admin lista as pessoas sem conteúdo do método', pessoas.status === 200 && (pessoas.json?.pessoas || []).some((x) => x.id === idConv), pessoas)
  const desliga = await http('POST', C + '/pessoas/' + idConv + '/desativar', { token: t })
  const barrada = await http('POST', U + '/auth-with-password', { body: { identity: emailConv, password: senhaNova } })
  const sessaoCaiu = await http('GET', U + '/records/' + idConv, { token: tc3 })
  confere('conta: conta desativada não entra e perde a sessão', desliga.status === 200 && barrada.status >= 400 && sessaoCaiu.status >= 400, { desliga: desliga.status, barrada: barrada.status, sessao: sessaoCaiu.status })
  const religa = await http('POST', C + '/pessoas/' + idConv + '/reativar', { token: t })
  const volta = await http('POST', U + '/auth-with-password', { body: { identity: emailConv, password: senhaNova } })
  confere('conta: conta reativada volta a entrar com os dados guardados', religa.status === 200 && volta.status === 200, { religa: religa.status, volta: volta.status })
  const propria = await http('POST', C + '/pessoas/' + donoId + '/desativar', { token: t })
  confere('conta: admin não desativa a própria conta', propria.status === 400, propria)

  // E-mail: convite, recuperação de senha e troca de e-mail (só com a caixa de teste ligada)
  if (cfg.json?.email === true && process.env.PEGADA_TESTE_CAIXA) {
    const caixa = async (para, trecho) => {
      for (let i = 0; i < 20; i++) {
        const r = await fetch(process.env.PEGADA_TESTE_CAIXA).then((x) => x.json())
        const m = r.filter((x) => x.para.includes(para) && x.corpo.includes(trecho)).pop()
        if (m) return m.corpo
        await new Promise((ok) => setTimeout(ok, 250))
      }
      return ''
    }
    const emailC2 = 'por-email-' + Date.now() + '@pegada.teste'
    const conv2 = await http('POST', C + '/convites', { token: t, body: { email: emailC2 } })
    const cartaConv = await caixa(emailC2, '/convite/')
    confere('e-mail: o convite chega com o link', conv2.json?.email_enviado === true && cartaConv.includes(conv2.json?.link), { enviado: conv2.json?.email_enviado })

    const pede = await http('POST', U + '/request-password-reset', { body: { email: emailConv } })
    const inexistente = await http('POST', U + '/request-password-reset', { body: { email: 'ninguem-' + Date.now() + '@pegada.teste' } })
    confere('senha: o pedido responde igual exista ou não a conta', pede.status === 204 && inexistente.status === 204, { existe: pede.status, nao: inexistente.status })
    const carta = await caixa(emailConv, '/nova-senha/')
    const tokenReset = (carta.match(/\/nova-senha\/([A-Za-z0-9._-]+)/) || [])[1] || ''
    confere('senha: o link de nova senha chega por e-mail, em português', !!tokenReset && carta.includes('30 minutos'), carta.slice(0, 200))
    const resetFraco = await http('POST', U + '/confirm-password-reset', { body: { token: tokenReset, password: '1234567890', passwordConfirm: '1234567890' } })
    confere('senha: a senha nova pelo link também não pode ser comum', resetFraco.status === 400, resetFraco)
    const senhaReset = 'janela-tambor-abacate'
    const reset = await http('POST', U + '/confirm-password-reset', { body: { token: tokenReset, password: senhaReset, passwordConfirm: senhaReset } })
    const entraReset = await http('POST', U + '/auth-with-password', { body: { identity: emailConv, password: senhaReset } })
    confere('senha: a pessoa redefine pelo link e entra', reset.status === 204 && entraReset.status === 200, { reset: reset.status, entra: entraReset.status })
    const reusoReset = await http('POST', U + '/confirm-password-reset', { body: { token: tokenReset, password: 'outra-senha-bem-longa', passwordConfirm: 'outra-senha-bem-longa' } })
    confere('senha: o link só vale uma vez', reusoReset.status >= 400, reusoReset)

    const emailNovo = 'novo-' + Date.now() + '@pegada.teste'
    const pedeTroca = await http('POST', U + '/request-email-change', { token: entraReset.json?.token, body: { newEmail: emailNovo } })
    const cartaTroca = await caixa(emailNovo, '/confirmar-email/')
    const tokenTroca = (cartaTroca.match(/\/confirmar-email\/([A-Za-z0-9._-]+)/) || [])[1] || ''
    const confirma = await http('POST', U + '/confirm-email-change', { body: { token: tokenTroca, password: senhaReset } })
    const entraNovo = await http('POST', U + '/auth-with-password', { body: { identity: emailNovo, password: senhaReset } })
    confere('e-mail: a troca só vale depois de confirmar no endereço novo', pedeTroca.status === 204 && confirma.status === 204 && entraNovo.status === 200, { pede: pedeTroca.status, confirma: confirma.status, entra: entraNovo.status })
  }

  // Cabeçalhos de segurança
  const cab = await fetch(BASE + '/')
  confere(
    'servidor: telas saem com cabeçalhos de segurança',
    (cab.headers.get('content-security-policy') || '').includes("frame-ancestors 'none'") && cab.headers.get('x-content-type-options') === 'nosniff',
    { csp: cab.headers.get('content-security-policy') },
  )
}

// Resultado compartilhado, delegação e avisos: três pessoas, um resultado.
async function compartilhado({ suToken }) {
  const senha = 'Teste-' + Math.random().toString(36).slice(2) + '-9Z'
  const cria = async (apelido, nome) => {
    const email = apelido + '-' + Date.now() + '@pegada.teste'
    const c = await http('POST', '/api/collections/users/records', {
      token: suToken,
      body: { email, name: nome, password: senha, passwordConfirm: senha, verified: true, timezone: 'America/Sao_Paulo' },
    })
    // Sessão dada pelo superusuário de teste: não gasta o limite de tentativas de entrada.
    const l = await http('POST', '/api/collections/users/impersonate/' + c.json?.id, { token: suToken, body: { duration: 600 } })
    const token = l.json?.token
    return {
      id: c.json?.id,
      email,
      token,
      op: (nome, entrada = {}) => http('POST', '/backend/v1/pegada/op/' + nome, { token, body: entrada }),
      ler: (colecao, filtro = '') =>
        http('GET', '/api/collections/' + colecao + '/records?perPage=200' + (filtro ? '&filter=' + encodeURIComponent(filtro) : ''), { token }),
    }
  }
  const ana = await cria('ana', 'Ana Dona')
  const bia = await cria('bia', 'Bia Colega')
  const caio = await cria('caio', 'Caio de Fora')

  await ana.op('definir_proposito', { texto: 'Eu existo para construir coisas que duram.' })
  const respAna = acharId((await ana.op('criar_responsabilidade', { titulo: 'Segredo da Ana', contexto: 'trabalho', escolhida_por: 'mim' })).json?.resultado)
  const res = await ana.op('criar_resultado', { titulo: 'Loja no ar', prazo: emDias(45), contexto: 'trabalho', responsabilidade_id: respAna })
  const resId = acharId(res.json?.resultado)
  const estId = acharId((await ana.op('criar_estrategia', { resultado_id: resId, titulo: 'Lançar pequeno' })).json?.resultado)
  const avAna = acharId((await ana.op('criar_avanco', { titulo: 'Escolher a plataforma', tipo: 'acao', estrategia_id: estId })).json?.resultado)
  const avSolto = acharId((await ana.op('criar_avanco', { titulo: 'Coisa só da Ana', tipo: 'acao' })).json?.resultado)

  // --- convite ---
  const semConta = await ana.op('compartilhar_resultado', { resultado_id: resId, email: 'ninguem-' + Date.now() + '@pegada.teste' })
  confere('compartilhar: e-mail sem conta é recusado', semConta.status >= 400, semConta)
  const deFora = await bia.op('compartilhar_resultado', { resultado_id: resId, email: caio.email })
  confere('compartilhar: quem não é dono não convida', deFora.status >= 400, deFora)
  const convite = await ana.op('compartilhar_resultado', { resultado_id: resId, email: bia.email.toUpperCase() })
  const conviteId = convite.json?.resultado?.convite_id
  confere('compartilhar: a dona convida pelo e-mail', convite.status === 200 && conviteId, convite)
  const duplo = await ana.op('compartilhar_resultado', { resultado_id: resId, email: bia.email })
  confere('compartilhar: convite repetido é recusado', duplo.status >= 400, duplo)
  const antes = await bia.ler('projects')
  confere('compartilhar: convidada ainda não lê o resultado', antes.status === 200 && (antes.json?.items || []).length === 0, antes)
  const avisosBia = await bia.op('listar_avisos')
  confere(
    'avisos: o convite aparece para a convidada',
    avisosBia.json?.resultado?.novos === 1 && avisosBia.json?.resultado?.convites?.[0]?.resultado?.titulo === 'Loja no ar',
    avisosBia,
  )
  const alheioConv = await caio.op('responder_convite', { convite_id: conviteId, aceitar: true })
  confere('compartilhar: ninguém responde ao convite de outra pessoa', alheioConv.status >= 400, alheioConv)
  const respBia = acharId((await bia.op('criar_responsabilidade', { titulo: 'Renda da Bia', contexto: 'trabalho', escolhida_por: 'mim' })).json?.resultado)
  const porqueAlheio = await bia.op('responder_convite', { convite_id: conviteId, aceitar: true, responsabilidade_id: respAna })
  confere('compartilhar: o porquê tem de ser da própria pessoa', porqueAlheio.status >= 400, porqueAlheio)
  const aceita = await bia.op('responder_convite', { convite_id: conviteId, aceitar: true, responsabilidade_id: respBia })
  confere('compartilhar: a convidada aceita com o seu porquê', aceita.status === 200 && aceita.json?.resultado?.aceito === true, aceita)

  // --- leitura: o que é do resultado aparece; o que é da pessoa, não ---
  const projBia = await bia.ler('projects')
  confere('leitura: participante lê o resultado', (projBia.json?.items || []).some((p) => p.id === resId), projBia)
  const estBia = await bia.ler('strategies')
  confere('leitura: participante lê as estratégias', (estBia.json?.items || []).some((s) => s.id === estId), estBia)
  const actBia = await bia.ler('actions')
  const idsBia = (actBia.json?.items || []).map((a) => a.id)
  confere('leitura: participante lê os avanços do resultado e só eles', idsBia.includes(avAna) && !idsBia.includes(avSolto), actBia)
  const respsBia = await bia.ler('responsibilities')
  confere('leitura: responsabilidades da dona seguem invisíveis', (respsBia.json?.items || []).every((r) => r.id !== respAna), respsBia)
  const usersBia = await bia.ler('users')
  confere('leitura: participante não lê o propósito nem o cadastro da dona', !JSON.stringify(usersBia.json || {}).includes('coisas que duram'), usersBia)
  const mapaBia = await bia.op('ver_mapa')
  const noMapa = (mapaBia.json?.resultado?.resultados || []).find((r) => r.id === resId)
  confere(
    'mapa: o resultado entra no mapa da participante sob o porquê DELA',
    noMapa && noMapa.meu === false && noMapa.responsabilidade_id === respBia && noMapa.dono?.nome === 'Ana Dona' && !JSON.stringify(mapaBia.json).includes('Segredo da Ana'),
    mapaBia,
  )
  const mapaAna = await ana.op('ver_mapa')
  const noMapaAna = (mapaAna.json?.resultado?.resultados || []).find((r) => r.id === resId)
  confere('mapa: para a dona o resultado segue sob o porquê dela', noMapaAna?.responsabilidade_id === respAna && noMapaAna?.compartilhado === true && !JSON.stringify(mapaAna.json).includes('Renda da Bia'), mapaAna)
  const projCaio = await caio.ler('projects')
  const actCaio = await caio.ler('actions')
  const estCaio = await caio.ler('strategies')
  const vincCaio = await caio.ler('result_members')
  confere(
    'isolamento: quem não participa não lê nada do resultado',
    [projCaio, actCaio, estCaio, vincCaio].every((r) => r.status === 200 && (r.json?.items || []).length === 0),
    { projCaio, actCaio },
  )
  const direto = await http('GET', '/api/collections/projects/records/' + resId, { token: caio.token })
  confere('isolamento: nem pelo id', direto.status === 404, direto)
  const escritaDireta = await http('PATCH', '/api/collections/projects/records/' + resId, { token: bia.token, body: { title: 'invadido', member_ids: [bia.id, caio.id] } })
  confere('isolamento: participante não escreve direto no banco', escritaDireta.status >= 400, escritaDireta)
  const vincDireto = await http('POST', '/api/collections/result_members/records', { token: caio.token, body: { project_id: resId, user_id: caio.id, status: 'ativo' } })
  confere('isolamento: ninguém se inclui em um resultado', vincDireto.status >= 400, vincDireto)

  // --- trabalho lado a lado ---
  const editaRes = await bia.op('editar_resultado', { resultado_id: resId, titulo: 'outro' })
  confere('papéis: só a dona muda o estado e o prazo do resultado', editaRes.status >= 400, editaRes)
  const estNova = await bia.op('criar_estrategia', { resultado_id: resId, titulo: 'Vender para conhecidos' })
  const estNovaId = acharId(estNova.json?.resultado)
  confere('lado a lado: participante cria estratégia', estNova.status === 200 && estNovaId, estNova)
  const avBia = await bia.op('criar_avanco', { titulo: 'Listar dez conhecidos', tipo: 'acao', estrategia_id: estNovaId, para_hoje: true })
  const avBiaId = acharId(avBia.json?.resultado)
  confere('lado a lado: participante cria avanço com o SEU fio', avBia.status === 200 && avBia.json?.resultado?.fio?.responsabilidade?.id === respBia, avBia)
  const hojeAna = await ana.op('ver_fio_de_hoje')
  confere('hoje: o avanço da colega não entra no Hoje da dona', !JSON.stringify(hojeAna.json).includes('Listar dez conhecidos'), hojeAna)
  const listaAna = await ana.op('listar_avancos', { resultado_id: resId })
  const daBia = (listaAna.json?.resultado?.avancos || []).find((a) => a.id === avBiaId)
  confere(
    'lado a lado: a dona vê o avanço da colega, com o nome e sem o porquê dela',
    daBia?.responsavel?.nome === 'Bia Colega' && daBia?.fio?.responsabilidade?.id === respAna && !JSON.stringify(listaAna.json).includes('Renda da Bia'),
    listaAna,
  )
  const mexeAlheio = await ana.op('editar_avanco', { avanco_id: avBiaId, titulo: 'mexi' })
  confere('papéis: cada avanço é editado por quem está com ele', mexeAlheio.status >= 400, mexeAlheio)
  const est1 = await bia.ler('strategies', "id = '" + estId + "'")
  const versao = est1.json?.items?.[0]?.updated
  const edAna = await ana.op('editar_estrategia', { estrategia_id: estId, titulo: 'Lançar bem pequeno', versao })
  const edBia = await bia.op('editar_estrategia', { estrategia_id: estId, titulo: 'Lançar grande', versao })
  confere('sem conflito: edição sobre versão antiga da estratégia é recusada', edAna.status === 200 && edBia.status === 409, { edAna, edBia })

  // --- delegação ---
  const passaFora = await ana.op('passar_avanco', { avanco_id: avAna, pessoa_id: caio.id })
  confere('delegação: só para quem participa do resultado', passaFora.status >= 400, passaFora)
  const passaSolto = await ana.op('passar_avanco', { avanco_id: avSolto, pessoa_id: bia.id })
  confere('delegação: avanço sem resultado não se passa', passaSolto.status >= 400, passaSolto)
  const passa = await ana.op('passar_avanco', { avanco_id: avAna, pessoa_id: bia.id })
  confere('delegação: a dona passa um avanço', passa.status === 200 && passa.json?.resultado?.responsavel?.nome === 'Bia Colega', passa)
  const desfaz = await http('POST', '/backend/v1/pegada/desfazer/' + passa.json?.evento_id, { token: ana.token })
  confere('delegação: não se desfaz pelo botão, só devolvendo ou pegando de volta', desfaz.status >= 400, desfaz)
  const listaBia = await bia.op('listar_avancos', { resultado_id: resId, so_meus: true })
  const recebido = (listaBia.json?.resultado?.avancos || []).find((a) => a.id === avAna)
  confere('delegação: o avanço entra direto na lista de quem recebeu', recebido?.passado_por?.nome === 'Ana Dona', listaBia)
  const avisos2 = await bia.op('listar_avisos')
  confere('avisos: quem recebeu é avisado', (avisos2.json?.resultado?.avisos || []).some((a) => a.tipo === 'avanco_recebido' && a.avanco_id === avAna), avisos2)
  const semana = await ana.op('ver_resumo_semana')
  confere('delegação: o que passei aparece nas minhas esperas', (semana.json?.resultado?.passados_adiante || []).some((a) => a.id === avAna && a.com?.nome === 'Bia Colega'), semana)
  const devolve = await bia.op('devolver_avanco', { avanco_id: avAna, motivo: 'Sem acesso à conta' })
  confere('delegação: quem recebeu devolve com o motivo', devolve.status === 200, devolve)
  const avisosAna = await ana.op('listar_avisos')
  confere('avisos: a devolução chega com o motivo', (avisosAna.json?.resultado?.avisos || []).some((a) => a.tipo === 'avanco_devolvido' && a.texto.includes('Sem acesso')), avisosAna)
  const lidos = await ana.op('marcar_avisos_lidos')
  const avisosAna2 = await ana.op('listar_avisos')
  confere('avisos: marcar como lidos zera os novos', lidos.status === 200 && avisosAna2.json?.resultado?.novos === 0, avisosAna2)
  const criaPara = await ana.op('criar_avanco', { titulo: 'Fotografar os produtos', tipo: 'acao', resultado_id: resId, responsavel_id: bia.id })
  const avPara = acharId(criaPara.json?.resultado)
  const conclui = await bia.op('concluir_avanco', { avanco_id: avPara })
  const avisosAna3 = await ana.op('listar_avisos')
  confere(
    'delegação: criar já para a pessoa, e a conclusão avisa quem passou',
    criaPara.status === 200 && conclui.status === 200 && (avisosAna3.json?.resultado?.avisos || []).some((a) => a.tipo === 'avanco_concluido' && a.avanco_id === avPara),
    { criaPara, conclui },
  )
  const puxa = await ana.op('passar_avanco', { avanco_id: avBiaId, pessoa_id: ana.id })
  confere('delegação: a dona pega um avanço de volta', puxa.status === 200, puxa)
  await ana.op('passar_avanco', { avanco_id: avBiaId, pessoa_id: bia.id })

  // --- notas, tempo e histórico ---
  const nota = await http('POST', '/api/collections/progress_logs/records', { token: bia.token, body: { user_id: bia.id, project_id: resId, date: emDias(0), log_type: 'executei', text: 'Primeira venda feita' } })
  const notasAna = await ana.ler('progress_logs', "project_id = '" + resId + "'")
  confere('notas: a nota de quem participa aparece para a dona', nota.status === 200 && (notasAna.json?.items || []).some((n) => n.id === nota.json?.id), { nota, notasAna })
  const notaFora = await http('POST', '/api/collections/progress_logs/records', { token: caio.token, body: { user_id: caio.id, project_id: resId, date: emDias(0), log_type: 'executei', text: 'intruso' } })
  confere('notas: quem não participa não anota', notaFora.status >= 400, notaFora)
  const hist = await bia.op('ver_historico', { resultado_id: resId })
  const quem = new Set((hist.json?.resultado?.eventos || []).map((e) => e.pessoa))
  confere('histórico: o do resultado mostra quem fez o quê', quem.has('Ana Dona') && quem.has('Bia Colega'), hist)
  const histFora = await caio.op('ver_historico', { resultado_id: resId })
  confere('histórico: fechado para quem não participa', histFora.status >= 400, histFora)
  const gente = await ana.op('ver_participantes', { resultado_id: resId })
  confere(
    'participantes: a lista mostra papéis e avanços de cada pessoa',
    gente.json?.resultado?.sou_dono === true && (gente.json?.resultado?.pessoas || []).some((p) => p.papel === 'participa' && p.nome === 'Bia Colega' && p.avancos_abertos >= 1),
    gente,
  )
  const conhecidas = await bia.op('pessoas_conhecidas')
  confere('pessoas: só quem já divide um resultado comigo é sugerido', (conhecidas.json?.resultado?.pessoas || []).length === 1 && conhecidas.json?.resultado?.pessoas?.[0]?.nome === 'Ana Dona', conhecidas)
  const semLista = await caio.op('pessoas_conhecidas')
  confere('pessoas: não existe lista aberta de contas', (semLista.json?.resultado?.pessoas || []).length === 0, semLista)

  // --- excluir e sair ---
  const excluiComp = await ana.op('excluir', { elemento: 'resultado', id: resId })
  confere('excluir: resultado compartilhado não vai para a Lixeira', excluiComp.status >= 400, excluiComp)
  const excluiConta = await http('POST', '/backend/v1/pegada/conta/excluir', { token: ana.token, body: { senha, confirmo: 'EXCLUIR' } })
  confere('conta: quem divide um resultado seu não exclui a conta sem antes encerrar', excluiConta.status === 400, excluiConta)
  const sai = await bia.op('sair_do_resultado', { resultado_id: resId })
  confere('sair: a participante sai e os avanços voltam para a dona', sai.status === 200 && sai.json?.resultado?.avancos_que_voltaram >= 1, sai)
  const depois = await bia.ler('projects')
  const depoisAct = await bia.ler('actions')
  const depoisEst = await bia.ler('strategies')
  const depoisNotas = await bia.ler('progress_logs', "project_id = '" + resId + "'")
  confere(
    'sair: quem saiu perde o acesso na hora',
    [depois, depoisAct, depoisEst].every((r) => (r.json?.items || []).length === 0) && (depoisNotas.json?.items || []).every((n) => n.user_id === bia.id),
    { depois, depoisAct },
  )
  const orfas = await ana.ler('actions', "project_id = '" + resId + "'")
  confere('sair: nada fica órfão no resultado', (orfas.json?.items || []).length >= 3 && (orfas.json?.items || []).every((a) => a.user_id === ana.id), orfas)
  const escreveDepois = await bia.op('criar_avanco', { titulo: 'voltei', tipo: 'acao', resultado_id: resId })
  confere('sair: quem saiu não escreve mais', escreveDepois.status >= 400, escreveDepois)

  // --- tirar alguém e encerrar ---
  const conv2 = await ana.op('compartilhar_resultado', { resultado_id: resId, email: caio.email })
  const cancela = await ana.op('remover_participante', { resultado_id: resId, pessoa_id: caio.id })
  const tarde = await caio.op('responder_convite', { convite_id: conv2.json?.resultado?.convite_id, aceitar: true })
  confere('convite: cancelado deixa de valer', cancela.status === 200 && tarde.status >= 400, { cancela, tarde })
  const conv3 = await ana.op('compartilhar_resultado', { resultado_id: resId, pessoa_id: bia.id })
  confere('convite: quem já trabalhou comigo pode ser chamada de novo sem e-mail', conv3.status === 200, conv3)
  await bia.op('responder_convite', { convite_id: conv3.json?.resultado?.convite_id, aceitar: true })
  const tira = await ana.op('remover_participante', { resultado_id: resId, pessoa_id: bia.id })
  const projBia2 = await bia.ler('projects')
  confere('tirar: a pessoa tirada perde o acesso na hora', tira.status === 200 && (projBia2.json?.items || []).length === 0, { tira, projBia2 })
  const exclui = await ana.op('excluir', { elemento: 'resultado', id: resId })
  confere('excluir: sem ninguém, o resultado volta a poder ser excluído', exclui.status === 200, exclui)
  const volta = await ana.op('restaurar', { lixeira_id: exclui.json?.resultado?.lixeira_id })
  confere('restaurar: e volta inteiro da Lixeira', volta.status === 200, volta)
}

async function main() {
  console.log('Pegada: teste da API em ' + BASE)

  // --- Servidor e catálogo ---
  const saude = await http('GET', '/api/health')
  confere('servidor responde /api/health', saude.status === 200, saude)
  const cat = await http('GET', '/backend/v1/pegada/operacoes')
  const nomes = (cat.json?.operacoes || []).map((o) => o.nome)
  confere('catálogo publica as operações do método', cat.status === 200 && nomes.length >= 30, { status: cat.status, n: nomes.length })
  const semLogin = await http('POST', '/backend/v1/pegada/op/capturar', { body: { texto: 'x' } })
  confere('escrita sem login é recusada', semLogin.status === 401 || semLogin.status === 403, semLogin)
  const site = await fetch(BASE + '/')
  confere('telas são servidas pelo mesmo servidor', site.status === 200 && (await site.text()).includes('<div id="root">'))
  const manifesto = await http('GET', '/manifest.webmanifest')
  confere('app instalável: manifesto publicado', manifesto.status === 200 && manifesto.json?.name === 'Pegada', manifesto)

  // --- Dono de teste ---
  const su = await http('POST', '/api/collections/_superusers/auth-with-password', {
    body: { identity: ADMIN_EMAIL, password: ADMIN_SENHA },
  })
  confere('login do superusuário', su.status === 200, su)
  const suToken = su.json?.token
  const email = 'dono-teste-' + Date.now() + '@pegada.teste'
  const senha = 'Teste-' + Math.random().toString(36).slice(2) + '-9Z'
  const cadastroPublico = await http('POST', '/api/collections/users/records', {
    body: { email, password: senha, passwordConfirm: senha },
  })
  confere('cadastro público está fechado', cadastroPublico.status >= 400, cadastroPublico)
  const criado = await http('POST', '/api/collections/users/records', {
    token: suToken,
    body: { email, password: senha, passwordConfirm: senha, verified: true, timezone: 'America/Sao_Paulo' },
  })
  confere('superusuário cria o dono', criado.status === 200, criado)
  const login = await http('POST', '/api/collections/users/auth-with-password', { body: { identity: email, password: senha } })
  confere('dono entra com e-mail e senha', login.status === 200, login)
  const t = login.json?.token
  const op = (nome, entrada = {}) => http('POST', '/backend/v1/pegada/op/' + nome, { token: t, body: entrada })

  // --- Propósito, Responsabilidade, Resultado, Estratégia ---
  const prop = await op('definir_proposito', { texto: 'Eu existo para cuidar de quem amo, para que todos cresçam com calma.' })
  confere('definir propósito', prop.status === 200 && prop.json?.ok, prop)
  const resp = await op('criar_responsabilidade', { titulo: 'Saúde da família', contexto: 'vida', escolhida_por: 'mim' })
  const respId = acharId(resp.json?.resultado)
  confere('criar responsabilidade', resp.status === 200 && respId, resp)
  const semPrazo = await op('criar_resultado', { titulo: 'Corrida de 10 km concluída' })
  confere('resultado sem prazo é recusado', semPrazo.status >= 400, semPrazo)
  const res = await op('criar_resultado', {
    titulo: 'Corrida de 10 km concluída',
    prazo: emDias(60),
    contexto: 'vida',
    responsabilidade_id: respId,
    como_sei: 'Termino a prova oficial',
  })
  const resId = acharId(res.json?.resultado)
  confere('criar resultado com prazo', res.status === 200 && resId, res)
  const est = await op('criar_estrategia', { resultado_id: resId, titulo: 'Treinar 3 vezes por semana', sinal_de_teste: 'Se em 4 semanas não correr 5 km, rever' })
  const estId = acharId(est.json?.resultado)
  confere('criar estratégia', est.status === 200 && estId, est)
  const edEst = await op('editar_estrategia', { estrategia_id: estId, titulo: 'Treinar 3 vezes por semana, cedo' })
  confere('editar estratégia', edEst.status === 200, edEst)

  // --- Avanços ---
  const av = await op('criar_avanco', { titulo: 'Correr 3 km no parque', tipo: 'acao', estrategia_id: estId, para_hoje: true })
  const avId = acharId(av.json?.resultado)
  confere('criar avanço ligado a estratégia', av.status === 200 && avId, av)
  const est2 = await op('criar_avanco', { titulo: 'Estudar planilhas de treino', tipo: 'estudo', resultado_id: resId })
  const estudoId = acharId(est2.json?.resultado)
  confere('criar avanço do tipo estudo', est2.status === 200 && estudoId, est2)
  const esperaSem = await op('criar_avanco', { titulo: 'Resposta do médico', tipo: 'espera' })
  confere('espera sem "aguardando" é recusada', esperaSem.status >= 400, esperaSem)
  const espera = await op('criar_avanco', { titulo: 'Resposta do médico', tipo: 'espera', aguardando: 'Dra. Ana' })
  confere('criar espera com "aguardando"', espera.status === 200, espera)
  const fioSemPrincipal = await op('ver_fio_de_hoje')
  confere('sem principal, o fio oferece o próximo passo de cada resultado ativo', (fioSemPrincipal.json?.resultado?.candidatos_a_principal || []).some((c) => c.resultado_id === resId && c.avanco?.id), fioSemPrincipal)
  const principal = await op('definir_avanco_principal', { avanco_id: avId })
  confere('definir avanço principal', principal.status === 200, principal)
  const paraHoje = await op('escolher_para_hoje', { avanco_id: estudoId, hoje: true })
  confere('escolher avanço para hoje', paraHoje.status === 200, paraHoje)
  const edAv = await op('editar_avanco', { avanco_id: avId, titulo: 'Correr 3 km no parque da cidade' })
  confere('editar avanço', edAv.status === 200, edAv)
  const situacao = await op('mudar_situacao_avanco', { avanco_id: avId, situacao: 'em_andamento' })
  confere('mudar situação do avanço', situacao.status === 200, situacao)

  const fio = await op('ver_fio_de_hoje')
  const fioTxt = JSON.stringify(fio.json || {})
  confere('fio de hoje mostra o porquê do avanço', fio.status === 200 && fioTxt.includes('Corrida de 10 km'), fio)

  // --- Avanço enxuto: uma data, três situações, dois tipos ---
  const estudoVisto = await op('ver_avanco', { avanco_id: estudoId })
  confere('tipo antigo (estudo) vira ação, com situação aberto', estudoVisto.json?.resultado?.tipo === 'acao' && estudoVisto.json?.resultado?.situacao === 'aberto', estudoVisto)
  const amanhaAv = await op('criar_avanco', { titulo: 'Comprar gel de corrida', resultado_id: resId, quando: emDias(1), nota: 'Loja da esquina' })
  const amanhaAvId = acharId(amanhaAv.json?.resultado)
  confere('criar avanço sem tipo, com quando e nota', amanhaAv.status === 200 && amanhaAv.json?.resultado?.tipo === 'acao' && amanhaAv.json?.resultado?.quando === emDias(1), amanhaAv)
  const fioAmanha = await op('ver_fio_de_hoje')
  confere('avanço de amanhã não entra em hoje', fioAmanha.status === 200 && !JSON.stringify(fioAmanha.json).includes('Comprar gel de corrida'), fioAmanha)
  const prinAmanha = await op('criar_avanco', { titulo: 'Principal de amanhã', quando: emDias(1), principal: true, resultado_id: resId })
  confere('principal só existe com a data de hoje', prinAmanha.status >= 400, prinAmanha)
  const ontemAv = await op('criar_avanco', { titulo: 'Ligar para o treinador', resultado_id: resId, quando: emDias(-1) })
  const ontemAvId = acharId(ontemAv.json?.resultado)
  const fioOntem = await op('ver_fio_de_hoje')
  confere('o que ficou de ontem aparece em ficaram_de_antes', (fioOntem.json?.resultado?.ficaram_de_antes || []).some((x) => x.id === ontemAvId), fioOntem)
  const paraDepois = await op('mudar_situacao_avanco', { avanco_id: ontemAvId, situacao: 'depois' })
  const depoisVisto = await op('ver_avanco', { avanco_id: ontemAvId })
  confere('Depois deixa o avanço aberto e sem data', paraDepois.status === 200 && depoisVisto.json?.resultado?.situacao === 'aberto' && !depoisVisto.json?.resultado?.quando, depoisVisto)
  const irEsperar = await op('mudar_situacao_avanco', { avanco_id: amanhaAvId, situacao: 'esperando', aguardando: 'a loja repor', cobrar_em: emDias(3) })
  const espVisto = await op('ver_avanco', { avanco_id: amanhaAvId })
  confere('Esperando guarda de quem e quando cobrar', irEsperar.status === 200 && espVisto.json?.resultado?.situacao === 'esperando' && espVisto.json?.resultado?.cobrar_em === emDias(3), espVisto)
  const prinEsp = await op('definir_avanco_principal', { avanco_id: amanhaAvId })
  confere('avanço em Esperando não vira principal', prinEsp.status >= 400, prinEsp)
  const voltouAberto = await op('mudar_situacao_avanco', { avanco_id: amanhaAvId, situacao: 'aberto' })
  confere('Esperando volta para aberto', voltouAberto.status === 200, voltouAberto)

  // --- O que ficou?, Rastro do Resultado e Levou quanto? ---
  const estudoSemRastro = await op('concluir_avanco', { avanco_id: estudoId })
  confere('concluir não exige mais o rastro', estudoSemRastro.status === 200, estudoSemRastro)
  await op('reabrir_avanco', { avanco_id: estudoId })
  const estudoOk = await op('concluir_avanco', { avanco_id: estudoId, o_que_ficou: 'Planilha de 8 semanas escolhida.', levou_minutos: 30 })
  confere('concluir guarda o que ficou e quanto levou', estudoOk.status === 200, estudoOk)
  const nota1 = await op('anotar', { resultado_id: resId, texto: 'Ideia: correr com o grupo de sábado.' })
  confere('anotar uma ideia no rastro do resultado', nota1.status === 200 && nota1.json?.resultado?.anotacao_id, nota1)
  const semLugar = await op('anotar', { texto: 'Solta' })
  confere('anotação sem lugar é recusada', semLugar.status >= 400, semLugar)
  const rastro = await op('ver_rastro', { resultado_id: resId })
  const linhas = rastro.json?.resultado?.rastro || []
  confere('rastro do resultado junta o que ficou dos avanços e as anotações', rastro.status === 200 && linhas.some((x) => x.origem === 'avanco' && /Planilha de 8 semanas/.test(x.texto) && x.levou_minutos === 30) && linhas.some((x) => x.origem === 'anotacao' && /grupo de sábado/.test(x.texto)), rastro)
  const rastroBusca = await op('ver_rastro', { resultado_id: resId, busca: 'sabado' })
  confere('rastro tem busca, sem ligar para acento', (rastroBusca.json?.resultado?.rastro || []).length === 1, rastroBusca)
  const rastroResp = await op('ver_rastro', { responsabilidade_id: respId })
  confere('rastro da responsabilidade soma o que vem dos resultados dela', (rastroResp.json?.resultado?.rastro || []).length >= 2, rastroResp)
  const semana0 = await op('ver_resumo_semana')
  const tempo = semana0.json?.resultado?.tempo
  confere('a semana soma o tempo pela lógica do método', tempo?.total_minutos === 30 && tempo?.sustentar === 30 && (tempo?.por_resultado || []).some((x) => x.id === resId && x.minutos === 30), semana0)
  const tiraNota = await op('remover_anotacao', { anotacao_id: nota1.json?.resultado?.anotacao_id })
  const rastro2 = await op('ver_rastro', { resultado_id: resId })
  confere('remover anotação tira do rastro', tiraNota.status === 200 && !(rastro2.json?.resultado?.rastro || []).some((x) => x.origem === 'anotacao'), rastro2)
  const fioCand = await op('ver_fio_de_hoje')
  confere('com principal escolhido não há candidatos', fioCand.json?.resultado?.principal && !fioCand.json?.resultado?.candidatos_a_principal, fioCand)
  const concl = await op('concluir_avanco', { avanco_id: avId })
  confere('concluir ação', concl.status === 200, concl)
  const reab = await op('reabrir_avanco', { avanco_id: avId })
  confere('reabrir avanço', reab.status === 200, reab)
  const canc = await op('cancelar_avanco', { avanco_id: avId, motivo: 'Chuva forte' })
  confere('cancelar avanço', canc.status === 200, canc)

  // --- Capturas ---
  const cap = await op('capturar', { texto: 'Comprar tênis novo' })
  const capId = acharId(cap.json?.resultado)
  confere('capturar', cap.status === 200 && capId, cap)
  const edCap = await op('editar_captura', { captura_id: capId, texto: 'Comprar tênis de corrida' })
  confere('editar captura', edCap.status === 200, edCap)
  const proc = await op('processar_captura', { captura_id: capId, destino: 'avanco', dados: { tipo: 'acao', resultado_id: resId } })
  confere('processar captura em avanço', proc.status === 200, proc)
  const cap2 = await op('capturar', { texto: 'Ideia solta' })
  const desc = await op('descartar_captura', { captura_id: acharId(cap2.json?.resultado) })
  confere('descartar captura', desc.status === 200, desc)
  const listCap = await op('listar_capturas', { status: 'todas' })
  confere('listar capturas', listCap.status === 200, listCap)

  // --- Captura importada vira item limpo ---
  const capImp = await op('capturar', { texto: '[Todoist · projeto Ação] Renovar o seguro do carro\nPrioridade Todoist: p2' })
  const procImp = await op('processar_captura', { captura_id: acharId(capImp.json?.resultado), destino: 'avanco', dados: { tipo: 'acao' } })
  const avImp = await op('ver_avanco', { avanco_id: procImp.json?.resultado?.avanco_id })
  const textoAvImp = JSON.stringify(avImp.json)
  confere(
    'captura importada: o avanço nasce com o título limpo e a origem na nota',
    procImp.status === 200 &&
      textoAvImp.includes('"Renovar o seguro do carro"') &&
      textoAvImp.includes('Prioridade Todoist: p2\\n\\nVeio de: Todoist · projeto Ação'),
    { proc: procImp.json, av: avImp.json },
  )
  const capRes = await op('capturar', { texto: '[Todoist · projeto Objetivo] Curso de milhas concluído\nDescrição: fazer as 12 aulas' })
  const procRes = await op('processar_captura', { captura_id: acharId(capRes.json?.resultado), destino: 'resultado', dados: { situacao: 'futuro' } })
  const resImpId = procRes.json?.resultado?.resultado_id
  const regRes = await http('GET', '/api/collections/projects/records/' + resImpId, { token: t })
  const refsRes = await op('listar_referencias', { elemento_tipo: 'resultado', elemento_id: resImpId })
  confere(
    'captura importada: o resultado vai direto para Depois, com título limpo e a nota anexa',
    procRes.status === 200 &&
      regRes.json?.title === 'Curso de milhas concluído' &&
      regRes.json?.status === 'futuro' &&
      JSON.stringify(refsRes.json).includes('Veio de: Todoist · projeto Objetivo'),
    { proc: procRes.json, reg: regRes.json, refs: refsRes.json },
  )
  const desfRes = await http('POST', '/backend/v1/pegada/desfazer/' + procRes.json?.evento_id, { token: t })
  const pendDepois = await op('listar_capturas', {})
  const refsDepois = await http('GET', '/api/collections/references/records?filter=' + encodeURIComponent(`element_id = "${resImpId}" && status = "ativa"`), { token: t })
  confere(
    'captura importada: desfazer devolve a captura para a Caixa e leva a nota junto',
    desfRes.status === 200 && JSON.stringify(pendDepois.json).includes('Curso de milhas concluído') && (refsDepois.json?.items || []).length === 0,
    { desf: desfRes.json, refs: refsDepois.json },
  )
  const capTit = await op('capturar', { texto: '[Todoist · projeto Ação] ligar seguradora\nPrioridade Todoist: p4' })
  const procTit = await op('processar_captura', { captura_id: acharId(capTit.json?.resultado), destino: 'avanco', dados: { titulo: 'Ligar para a seguradora', nota: 'Pedir a segunda via' } })
  const avTit = JSON.stringify((await op('ver_avanco', { avanco_id: procTit.json?.resultado?.avanco_id })).json)
  confere('captura importada: título e nota ditos por quem processa valem', avTit.includes('"Ligar para a seguradora"') && avTit.includes('Pedir a segunda via') && !avTit.includes('Veio de'), avTit)

  // --- Leituras ---
  const mapa = await op('ver_mapa')
  confere('ver mapa', mapa.status === 200 && JSON.stringify(mapa.json).includes('Saúde da família'), mapa)
  confere(
    'mapa traz avanços livres e os que sustentam cada responsabilidade',
    Array.isArray(mapa.json?.resultado?.avancos_livres) &&
      (mapa.json?.resultado?.responsabilidades || []).every((r) => Array.isArray(r.avancos)),
    mapa,
  )
  // --- Vontades: no mesmo nível da responsabilidade, logo abaixo do Propósito ---
  const vont = await op('criar_vontade', { titulo: 'Voltar a tocar violão', contexto: 'vida' })
  const vontId = vont.json?.resultado?.vontade_id
  confere('criar vontade', vont.status === 200 && vontId, vont)
  const vontSem = await op('criar_vontade', { titulo: 'Sem contexto' })
  confere('vontade exige contexto', vontSem.status >= 400, vontSem)
  const rv = await op('criar_resultado', { titulo: 'Tocar duas músicas inteiras até julho', prazo: '2027-07-01', vontade_id: vontId })
  const rvId = rv.json?.resultado?.resultado_id
  confere('resultado nasce de uma vontade', rv.status === 200 && rvId, rv)
  const dupla = await op('criar_resultado', { titulo: 'Origem dupla', prazo: '2027-07-01', vontade_id: vontId, responsabilidade_id: respId })
  confere('resultado não nasce de vontade e responsabilidade ao mesmo tempo', dupla.status >= 400, dupla)
  const livre = await op('criar_resultado', { titulo: 'Resultado livre até agosto', prazo: '2027-08-01' })
  const livreId = livre.json?.resultado?.resultado_id
  confere('resultado livre continua permitido', livre.status === 200 && livreId, livre)
  const avV = await op('criar_avanco', { titulo: 'Afinar o violão', tipo: 'acao', resultado_id: rvId, para_hoje: true })
  confere('avanço de resultado de vontade tem o fio com a vontade', avV.json?.resultado?.fio?.apoio === 'vontade' && /realizando a vontade/.test(avV.json?.resultado?.fio?.frase || ''), avV)
  const mapa2 = await op('ver_mapa')
  const vontades = mapa2.json?.resultado?.vontades || []
  confere('mapa traz as vontades', vontades.some((v) => v.titulo === 'Voltar a tocar violão'), mapa2)
  confere(
    'mapa traz vontade_id em cada resultado',
    (mapa2.json?.resultado?.resultados || []).find((r) => r.id === rvId)?.vontade_id === vontId,
    mapa2,
  )
  const religa = await op('editar_resultado', { resultado_id: rvId, responsabilidade_id: respId })
  confere('ligar o resultado a uma responsabilidade desliga a vontade', religa.status === 200, religa)
  const mapa3 = await op('ver_mapa')
  confere('resultado fica com uma origem só', (mapa3.json?.resultado?.resultados || []).find((r) => r.id === rvId)?.vontade_id === null, mapa3)
  const volta = await op('editar_resultado', { resultado_id: rvId, vontade_id: vontId })
  confere('religar a uma vontade', volta.status === 200, volta)
  // --- Avanço sem resultado ligado direto a uma vontade ---
  const avD = await op('criar_avanco', { titulo: 'Tocar dez minutos', tipo: 'acao', vontade_id: vontId })
  const avDId = avD.json?.resultado?.avanco_id
  confere(
    'avanço sem resultado se liga direto a uma vontade',
    avD.status === 200 && avD.json?.resultado?.fio?.apoio === 'vontade' && /para realizar a vontade/.test(avD.json?.resultado?.fio?.frase || '') && avD.json?.resultado?.fio?.sem_fio === false,
    avD,
  )
  const avDReg = await http('GET', '/api/collections/actions/records/' + avDId, { token: t })
  confere('o avanço guarda a vontade e herda o contexto dela', avDReg.json?.wish_id === vontId && avDReg.json?.context === 'vida', avDReg)
  const mapaD = await op('ver_mapa')
  confere(
    'mapa traz o avanço embaixo da vontade, e não entre os livres',
    (mapaD.json?.resultado?.vontades || []).find((v) => v.id === vontId)?.avancos?.some((a) => a.id === avDId) &&
      !(mapaD.json?.resultado?.avancos_livres || []).some((a) => a.id === avDId),
    mapaD,
  )
  const listaD = await op('listar_avancos', { vontade_id: vontId })
  confere('listar avanços por vontade', JSON.stringify(listaD.json).includes(avDId), listaD)
  const semFioD = await op('listar_avancos', { sem_fio: true })
  confere('avanço de vontade não conta como sem fio', !JSON.stringify(semFioD.json).includes(avDId), semFioD)
  const respD = await op('criar_responsabilidade', { titulo: 'Cuidar da casa', contexto: 'vida' })
  const respDId = acharId(respD.json?.resultado)
  const duplaD = await op('criar_avanco', { titulo: 'Origem dupla', tipo: 'acao', vontade_id: vontId, responsabilidade_id: respDId })
  confere('avanço não se liga a vontade e responsabilidade ao mesmo tempo', duplaD.status >= 400, duplaD)
  const trocaD = await op('ligar_avanco', { avanco_id: avDId, responsabilidade_id: respDId })
  const trocaReg = await http('GET', '/api/collections/actions/records/' + avDId, { token: t })
  confere('ligar a uma responsabilidade solta a vontade', trocaD.status === 200 && trocaReg.json?.responsibility_id === respDId && trocaReg.json?.wish_id === '', trocaReg)
  const voltaD = await op('ligar_avanco', { avanco_id: avDId, vontade_id: vontId })
  const voltaReg = await http('GET', '/api/collections/actions/records/' + avDId, { token: t })
  confere('ligar a uma vontade solta a responsabilidade', voltaD.status === 200 && voltaReg.json?.wish_id === vontId && voltaReg.json?.responsibility_id === '', voltaReg)
  const paraRes = await op('ligar_avanco', { avanco_id: avDId, resultado_id: livreId })
  const paraResReg = await http('GET', '/api/collections/actions/records/' + avDId, { token: t })
  confere('ligar a um resultado solta a vontade direta', paraRes.status === 200 && paraResReg.json?.wish_id === '' && paraResReg.json?.project_id === livreId, paraResReg)
  const soltaD = await op('ligar_avanco', { avanco_id: avDId, resultado_id: '', vontade_id: vontId })
  confere('sair do resultado e voltar para a vontade', soltaD.status === 200 && soltaD.json?.resultado?.fio?.apoio === 'vontade', soltaD)
  // A rotina (série recorrente) leva a vontade do avanço de origem no seu modelo.
  const avR = await op('criar_avanco', { titulo: 'Praticar escalas', tipo: 'acao', vontade_id: vontId, data_planejada: emDias(1) })
  const avRId = avR.json?.resultado?.avanco_id
  const avRReg = await http('GET', '/api/collections/actions/records/' + avRId, { token: t })
  const serie = await http('POST', '/backend/v1/recurrence/series', {
    token: t,
    body: {
      source_action_id: avRId,
      expected_source_updated: avRReg.json?.updated,
      rule: { version: 1, mode: 'calendar', start_date: emDias(1), timezone: 'America/Sao_Paulo', end: { kind: 'never' }, repeat: { unit: 'day', interval: 1 } },
    },
  })
  const tplR = serie.json?.series?.template || {}
  confere('a série recorrente guarda a vontade do avanço de origem', serie.status < 300 && tplR.wish_id === vontId && !tplR.responsibility_id, serie)
  const ativa = await http('POST', '/backend/v1/recurrence/series/' + serie.json?.series?.id + '/state', {
    token: t,
    body: { command: 'activate', expected_lifecycle_version: serie.json?.series?.lifecycle_version ?? 0, expected_source_updated: avRReg.json?.updated, expected_revision: serie.json?.series?.revision ?? 1 },
  })
  confere('a série com vontade é adotada sem divergir do avanço', ativa.status === 200, ativa)
  {
  // --- Repetição: o avanço vira rotina e a próxima vez nasce sozinha ---
  const reg = (id) => http('GET', '/api/collections/actions/records/' + id, { token: t })
  const rot = await op('criar_avanco', { titulo: 'Regar as plantas', tipo: 'acao', vontade_id: vontId })
  const rotId = rot.json?.resultado?.avanco_id
  const rep = await op('repetir_avanco', { avanco_id: rotId, frequencia: 'dia' })
  const rotReg = await reg(rotId)
  confere(
    'repetir um avanço sem data marca a primeira vez para hoje',
    rep.status === 200 && rep.json?.resultado?.repete?.ritmo === 'todo dia' && rotReg.json?.planned_date?.length === 10 && rotReg.json?.recurrence_ordinal === 1,
    rep,
  )
  const hojeRot = rotReg.json?.planned_date
  const conc = await op('concluir_avanco', { avanco_id: rotId })
  const prox = conc.json?.resultado?.proxima
  const proxReg = await reg(prox?.avanco_id)
  const amanha = new Date(Date.parse(hojeRot + 'T00:00:00Z') + 86400000).toISOString().slice(0, 10)
  confere(
    'concluir a vez cria a próxima no dia seguinte, com a mesma ligação',
    conc.status === 200 && prox?.quando === amanha && proxReg.json?.wish_id === vontId && proxReg.json?.recurrence_ordinal === 2 && proxReg.json?.title === 'Regar as plantas' && proxReg.json?.status === 'pronta',
    { conc, proxReg },
  )
  const verProx = await op('ver_avanco', { avanco_id: prox?.avanco_id })
  confere('ver o avanço diz o ritmo da repetição', JSON.stringify(verProx.json).includes('todo dia'), verProx)
  const desf = await http('POST', '/backend/v1/pegada/desfazer/' + conc.json?.evento_id, { token: t })
  const proxDesf = await reg(prox?.avanco_id)
  confere('desfazer a conclusão reabre a vez e cancela a próxima', desf.status === 200 && proxDesf.json?.status === 'cancelada' && (await reg(rotId)).json?.status === 'pronta', desf)
  const conc2 = await op('concluir_avanco', { avanco_id: rotId })
  const prox2 = conc2.json?.resultado?.proxima
  confere('concluir de novo cria outra próxima vez', conc2.status === 200 && prox2?.avanco_id && prox2.avanco_id !== prox?.avanco_id, conc2)
  const pula = await op('cancelar_avanco', { avanco_id: prox2?.avanco_id })
  const prox3 = pula.json?.resultado?.proxima
  const depois = new Date(Date.parse(amanha + 'T00:00:00Z') + 86400000).toISOString().slice(0, 10)
  confere('cancelar uma vez da rotina pula para a seguinte', pula.status === 200 && prox3?.quando === depois, pula)
  const troca = await op('repetir_avanco', { avanco_id: prox3?.avanco_id, frequencia: 'semana', a_cada: 2, dias_semana: [1, 4] })
  confere('trocar o ritmo de uma rotina', troca.status === 200 && /a cada 2 semanas, em segunda e quinta/.test(troca.json?.resultado?.repete?.ritmo || ''), troca)
  const mapaRot = await op('ver_mapa')
  confere('o mapa marca a vez aberta como rotina', (mapaRot.json?.resultado?.vontades || []).find((v) => v.id === vontId)?.avancos?.find((a) => a.id === prox3?.avanco_id)?.rotina === true, mapaRot)
  const para = await op('repetir_avanco', { avanco_id: prox3?.avanco_id, frequencia: 'nao' })
  const conc3 = await op('concluir_avanco', { avanco_id: prox3?.avanco_id })
  confere('parar a repetição: concluir não cria mais nada', para.status === 200 && conc3.status === 200 && !conc3.json?.resultado?.proxima, conc3)
  const uteis = await op('criar_avanco', { titulo: 'Ler o diário', tipo: 'acao', data_planejada: '2027-01-02' })
  const repUteis = await op('repetir_avanco', { avanco_id: uteis.json?.resultado?.avanco_id, frequencia: 'dias_uteis' })
  confere('dias úteis num sábado: a primeira vez vai para segunda', repUteis.status === 200 && repUteis.json?.resultado?.quando === '2027-01-04' && repUteis.json?.resultado?.repete?.ritmo === 'nos dias úteis', repUteis)
  const mensal = await op('criar_avanco', { titulo: 'Pagar o aluguel', tipo: 'acao', data_planejada: '2027-01-31' })
  await op('repetir_avanco', { avanco_id: mensal.json?.resultado?.avanco_id, frequencia: 'mes' })
  const concM = await op('concluir_avanco', { avanco_id: mensal.json?.resultado?.avanco_id })
  confere('rotina mensal no dia 31 cai no último dia de fevereiro', concM.json?.resultado?.proxima?.quando === '2027-02-28', concM)
  const ruim = await op('repetir_avanco', { avanco_id: rotId, frequencia: 'semana', dias_semana: [9] })
  confere('ritmo inválido é recusado', ruim.status >= 400, ruim)
  }
  const desligaD = await op('ligar_avanco', { avanco_id: avDId, vontade_id: '' })
  confere('desligar da vontade deixa o avanço livre', desligaD.status === 200 && desligaD.json?.resultado?.fio?.sem_fio === true, desligaD)
  // Excluir manda para a Lixeira, com o que está embaixo. De lá, restaura ou apaga de vez.
  const vx = await op('criar_vontade', { titulo: 'Vontade para excluir', contexto: 'vida' })
  const vxId = vx.json?.resultado?.vontade_id
  const rx = await op('criar_resultado', { titulo: 'Resultado para excluir até julho', prazo: '2027-07-01', vontade_id: vxId, situacao: 'futuro' })
  const rxId = rx.json?.resultado?.resultado_id
  const ex = await op('criar_estrategia', { resultado_id: rxId, titulo: 'Estratégia para excluir' })
  const exId = ex.json?.resultado?.estrategia_id
  const ax = await op('criar_avanco', { titulo: 'Avanço para excluir', tipo: 'acao', estrategia_id: exId })
  const axId = ax.json?.resultado?.avanco_id
  const ax2 = await op('criar_avanco', { titulo: 'Outro avanço para excluir', tipo: 'acao', resultado_id: rxId })
  const ax2Id = ax2.json?.resultado?.avanco_id
  const noMapa = async () => JSON.stringify((await op('ver_mapa', {})).json?.resultado || {})
  const conta = await op('ver_o_que_sai', { elemento: 'vontade', id: vxId })
  const ab = conta.json?.resultado?.abaixo || {}
  confere('contar o que sai junto com a vontade', ab.resultados === 1 && ab.estrategias === 1 && ab.avancos === 2, conta)
  const exA = await op('excluir', { elemento: 'avanco', id: ax2Id })
  confere('excluir um avanço manda para a Lixeira', exA.status === 200 && exA.json?.resultado?.lixeira_id, exA)
  const desf = await http('POST', '/backend/v1/pegada/desfazer/' + exA.json?.evento_id, { token: t })
  confere('exclusão não se desfaz pelo histórico', desf.status === 409, desf)
  const volta1 = await op('restaurar', { lixeira_id: exA.json?.resultado?.lixeira_id })
  const lido = await op('listar_avancos', { resultado_id: rxId })
  confere('restaurar devolve o avanço ao lugar dele', volta1.status === 200 && JSON.stringify(lido.json).includes(ax2Id), volta1)
  const exV = await op('excluir', { elemento: 'vontade', id: vxId })
  confere('excluir a vontade leva tudo abaixo', exV.status === 200 && exV.json?.resultado?.abaixo?.avancos === 2, exV)
  let txt = await noMapa()
  confere('o que foi excluído some do mapa', !txt.includes(vxId) && !txt.includes(rxId) && !txt.includes(exId) && !txt.includes(axId), null)
  confere('o que não estava embaixo continua', txt.includes(vontId) && txt.includes(rvId), null)
  const lix = await op('ver_lixeira', {})
  const item = (lix.json?.resultado?.itens || []).find((i) => i.id === exV.json?.resultado?.lixeira_id)
  confere('a Lixeira lista a vontade e o que foi junto', item?.elemento === 'vontade' && item?.abaixo?.resultados === 1, lix)
  const volta2 = await op('restaurar', { lixeira_id: item?.id })
  txt = await noMapa()
  confere('restaurar devolve a vontade com tudo abaixo', volta2.status === 200 && txt.includes(vxId) && txt.includes(rxId) && txt.includes(exId) && txt.includes(axId), volta2)
  const exR = await op('excluir', { elemento: 'resultado', id: rxId })
  const exV2 = await op('excluir', { elemento: 'vontade', id: vxId })
  const voltaR = await op('restaurar', { lixeira_id: exR.json?.resultado?.lixeira_id })
  txt = await noMapa()
  confere('resultado restaurado sem a vontade volta solto', voltaR.status === 200 && txt.includes(rxId) && !txt.includes(vxId), voltaR)
  await op('excluir', { elemento: 'resultado', id: rxId })
  const some = await op('esvaziar_lixeira', { ids: [exV2.json?.resultado?.lixeira_id] })
  confere('excluir de vez só o escolhido', some.status === 200 && some.json?.resultado?.excluidos === 1, some)
  const tudo = await op('esvaziar_lixeira', {})
  const vazia = await op('ver_lixeira', {})
  confere('esvaziar a Lixeira inteira', tudo.status === 200 && (vazia.json?.resultado?.itens || []).length === 0, tudo)
  const exDeNovo = await op('excluir', { elemento: 'vontade', id: vxId })
  confere('excluir o que já não existe responde não encontrado', exDeNovo.status === 404, exDeNovo)
  const edV = await op('editar_vontade', { vontade_id: vontId, titulo: 'Voltar a tocar violão, sem pressa' })
  confere('editar vontade', edV.status === 200, edV)
  const capV = await op('capturar', { texto: 'Quero aprender a velejar' })
  const procV = await op('processar_captura', { captura_id: acharId(capV.json?.resultado), destino: 'vontade', dados: { contexto: 'vida' } })
  confere('captura vira vontade', procV.status === 200 && JSON.stringify(procV.json).includes('vontade_id'), procV)
  const arqV = await op('arquivar_vontade', { vontade_id: vontId })
  confere('arquivar vontade', arqV.status === 200, arqV)
  const mapa4 = await op('ver_mapa')
  confere('vontade arquivada sai do mapa', !(mapa4.json?.resultado?.vontades || []).some((v) => v.id === vontId), mapa4)
  const volV = await op('arquivar_vontade', { vontade_id: vontId, reativar: true })
  confere('reativar vontade', volV.status === 200, volV)
  const semana = await op('ver_resumo_semana', { dias: 7 })
  confere('ver resumo da semana', semana.status === 200, semana)
  const bal = semana.json?.resultado?.balanco || {}
  confere(
    'o balanço divide o tempo entre vontades, responsabilidades e livres',
    ['vontades', 'responsabilidades', 'livres'].every((k) => typeof bal[k] === 'number'),
    bal,
  )
  // --- Painel de execução ---
  // O dia de hoje é o do fuso da pessoa, dito pelo servidor (não o do relógio UTC do teste).
  const hojeLa = (await op('ver_execucao')).json?.resultado?.hoje || emDias(0)
  const la = (n) => new Date(Date.parse(hojeLa + 'T12:00:00Z') + n * 86400000).toISOString().slice(0, 10)
  const pAntes = acharId((await op('criar_avanco', { titulo: 'Painel: sai antes', resultado_id: resId, quando: la(1) })).json?.resultado)
  const pRemarcado = acharId((await op('criar_avanco', { titulo: 'Painel: remarcado', resultado_id: resId, quando: la(0) })).json?.resultado)
  await op('editar_avanco', { avanco_id: pRemarcado, quando: la(3) })
  await op('concluir_avanco', { avanco_id: pAntes, levou_minutos: 20 })
  await op('concluir_avanco', { avanco_id: pRemarcado })
  await op('criar_avanco', { titulo: 'Painel: ficou para trás', resultado_id: resId, quando: '2020-01-01' })
  // --- Registro retroativo: concluir em um dia passado ---
  const retroId = acharId((await op('criar_avanco', { titulo: 'Retroativo: feito semana passada', resultado_id: resId, quando: la(-7) })).json?.resultado)
  const retroFuturo = await op('concluir_avanco', { avanco_id: retroId, concluido_em: la(2) })
  confere('concluir em dia futuro é recusado', retroFuturo.status !== 200 && JSON.stringify(retroFuturo.json || '').includes('CONCLUSAO_NO_FUTURO'), retroFuturo)
  const retroOk = await op('concluir_avanco', { avanco_id: retroId, concluido_em: la(-7), levou_minutos: 15 })
  confere('concluir em dia passado grava o dia pedido', retroOk.status === 200 && retroOk.json?.resultado?.concluido_em === la(-7), retroOk)
  const retroEdit = await op('editar_avanco', { avanco_id: retroId, concluido_em: la(-5) })
  confere('editar corrige o dia da conclusão de um avanço feito', retroEdit.status === 200, retroEdit)
  const retroAberto = acharId((await op('criar_avanco', { titulo: 'Retroativo: ainda aberto', resultado_id: resId })).json?.resultado)
  const retroRecusa = await op('editar_avanco', { avanco_id: retroAberto, concluido_em: la(-1) })
  confere('editar não aceita concluido_em em avanço aberto', retroRecusa.status !== 200, retroRecusa)
  await op('cancelar_avanco', { avanco_id: retroAberto })
  const exe = await op('ver_execucao', { dias: 30 })
  const pe = exe.json?.resultado || {}
  confere('ver a execução', exe.status === 200 && pe.periodo_dias === 30, exe)
  confere('o painel conta os avanços entregues e quem executou', pe.entregue?.avancos >= 2 && pe.entregue.por_quem.pessoa >= 2, pe.entregue)
  confere(
    'no combinado compara com a primeira data: um antes, um no dia, um remarcado',
    pe.no_combinado?.antes >= 1 && pe.no_combinado.no_dia >= 1 && pe.no_combinado.remarcados >= 1 && pe.no_combinado.percentual > 0,
    pe.no_combinado,
  )
  confere('o painel soma o tempo dito ao concluir', pe.tempo?.total_minutos >= 20, pe.tempo)
  const naLinha = (pe.resultados || []).find((r) => r.id === resId)
  confere(
    'o resultado ativo aparece na linha do tempo com as marcas dos avanços feitos',
    !!naLinha && naLinha.feitos.length >= 2 && naLinha.estado === 'no_ritmo' && naLinha.abertos_com_data.some((a) => a.vencido),
    naLinha,
  )
  confere(
    'o que passou da data pede atenção, com os dias',
    (pe.atencao?.passou_da_data?.avancos || []).some((a) => a.titulo === 'Painel: ficou para trás' && a.dias > 365),
    pe.atencao?.passou_da_data,
  )
  confere(
    'cada responsabilidade vem com a faixa de 12 semanas e um estado',
    Array.isArray(pe.responsabilidades) && pe.responsabilidades.every((r) => r.semanas.length === 12 && ['em_dia', 'esfriando', 'sem_cuidado'].includes(r.estado)),
    pe.responsabilidades,
  )
  // --- Última etapa do Painel: horas por área, um ponto de atenção e a pergunta da semana ---
  const areasDoTempo = pe.tempo?.por_area || []
  confere(
    'o painel divide as horas por área, e a soma bate com o total',
    areasDoTempo.length >= 1 &&
      areasDoTempo.reduce((n, a) => n + a.minutos, 0) === pe.tempo.total_minutos &&
      areasDoTempo.every((a) => ['vontade', 'responsabilidade', 'livre'].includes(a.tipo) && typeof a.titulo === 'string'),
    pe.tempo,
  )
  confere(
    'o painel escolhe um ponto de atenção só, com a frase pronta',
    !!pe.atencao?.principal && typeof pe.atencao.principal.frase === 'string' && pe.atencao.principal.frase.length > 10,
    pe.atencao?.principal,
  )
  const rotManha = (await op('ver_roteiro', { momento: 'manha' })).json?.resultado || {}
  confere(
    'o roteiro da manhã traz o mesmo ponto de atenção e manda dizer só ele',
    rotManha.atencao?.frase === pe.atencao?.principal?.frase && rotManha.passos.some((x) => x.includes('"atencao"')),
    rotManha.atencao,
  )
  confere('sem resposta, a distância vem vazia em 8 semanas', naLinha?.distancia?.esta_semana === null && naLinha.distancia.semanas.length === 8, naLinha?.distancia)
  const rotSemana = (await op('ver_roteiro', { momento: 'semana' })).json?.resultado || {}
  confere('a revisão da semana lista o resultado ativo para perguntar', (rotSemana.perguntar_distancia || []).some((r) => r.id === resId), rotSemana.perguntar_distancia)
  const dz = await op('dizer_distancia', { resultado_id: resId, resposta: 'mais_perto' })
  const dz2 = await op('dizer_distancia', { resultado_id: resId, resposta: 'mais_longe' })
  const comDist = ((await op('ver_execucao')).json?.resultado?.resultados || []).find((r) => r.id === resId)
  confere(
    'responder de novo na mesma semana troca a resposta, e ela aparece no painel',
    dz.status === 200 && dz2.status === 200 && comDist?.distancia?.esta_semana === 'mais_longe' && comDist.distancia.semanas[7] === 'mais_longe',
    comDist?.distancia,
  )
  const rotSemana2 = (await op('ver_roteiro', { momento: 'semana' })).json?.resultado || {}
  confere('respondido, o resultado sai da lista de perguntar', !(rotSemana2.perguntar_distancia || []).some((r) => r.id === resId), rotSemana2.perguntar_distancia)
  const dzRuim = await op('dizer_distancia', { resultado_id: resId, resposta: 'talvez' })
  confere('resposta fora das três é recusada', dzRuim.status >= 400, dzRuim)
  const dzLimpa = await op('dizer_distancia', { resultado_id: resId, resposta: '' })
  const semDist = ((await op('ver_execucao')).json?.resultado?.resultados || []).find((r) => r.id === resId)
  confere('resposta vazia apaga a da semana', dzLimpa.status === 200 && semDist?.distancia?.esta_semana === null, semDist?.distancia)
  const alc = await op('decidir_resultado', { resultado_id: resId, decisao: 'alcancado' })
  const exe2 = (await op('ver_execucao', { dias: 7 })).json?.resultado || {}
  const alcancado = (exe2.entregue?.resultados_alcancados || []).find((r) => r.id === resId)
  confere('resultado alcançado entra no painel com o dia e a folga contra o prazo', alc.status === 200 && !!alcancado && alcancado.alcancado_em === exe2.hoje, exe2.entregue)
  // --- Extrato de execução (com o resultado ainda alcançado) ---
  const ext = await op('ver_extrato', { periodo: 'ano' })
  const xe = ext.json?.resultado || {}
  confere('ver o extrato do ano', ext.status === 200 && xe.periodo?.tipo === 'ano' && xe.periodo.de.endsWith('-01-01'), ext)
  const xAlc = (xe.resultados?.alcancados || []).find((r) => r.id === resId)
  confere(
    'o extrato lista o resultado alcançado com folga, avanços e como sei',
    !!xAlc && xAlc.folga_dias > 0 && xAlc.avancos_ao_todo >= 2 && xAlc.como_sei === 'Termino a prova oficial',
    xe.resultados,
  )
  confere(
    'o extrato conta os avanços com a faixa de números e a pontualidade',
    xe.entregue?.avancos >= 2 && xe.entregue.numero_de >= 1 && xe.entregue.numero_ate >= xe.entregue.numero_de && xe.no_combinado?.com_data >= 2,
    xe.entregue,
  )
  confere(
    'cada responsabilidade vem com as semanas cuidadas no período',
    (xe.responsabilidades || []).length > 0 && xe.responsabilidades.every((r) => r.semanas >= 1 && r.semanas_cuidadas <= r.semanas),
    xe.responsabilidades,
  )
  const xTrab = (await op('ver_extrato', { periodo: 'ano', contexto: 'trabalho' })).json?.resultado || {}
  confere(
    'o recorte trabalho deixa de fora o que é da vida',
    !(xTrab.resultados?.alcancados || []).some((r) => r.id === resId) && xTrab.entregue?.avancos < xe.entregue.avancos,
    xTrab.entregue,
  )
  const xRuim = await op('ver_extrato', { referencia: 'ontem' })
  confere('extrato com referência inválida é recusado', xRuim.status >= 400, xRuim)
  const escreve = await op('escrever_resumo_do_extrato', { periodo: 'ano', texto: 'Ano de arranque: a corrida saiu antes do prazo.' })
  const xCom = (await op('ver_extrato', { periodo: 'ano' })).json?.resultado || {}
  confere(
    'a pessoa escreve o resumo e ele já vale como conferido',
    escreve.status === 200 && xCom.resumo?.texto.startsWith('Ano de arranque') && xCom.resumo.autor === 'pessoa' && xCom.resumo.conferido === true,
    xCom.resumo,
  )
  const xOutro = (await op('ver_extrato', { periodo: 'mes' })).json?.resultado || {}
  confere('o resumo é de um período só', xOutro.resumo === null, xOutro.resumo)
  await op('escrever_resumo_do_extrato', { periodo: 'ano', texto: '' })
  const xSem = (await op('ver_extrato', { periodo: 'ano' })).json?.resultado || {}
  confere('texto vazio apaga o resumo', xSem.resumo === null, xSem.resumo)
  const reabre = await op('decidir_resultado', { resultado_id: resId, decisao: 'sigo' })
  const exe3 = (await op('ver_execucao', { dias: 7 })).json?.resultado || {}
  confere(
    'resultado reaberto sai dos alcançados e volta para a linha do tempo',
    reabre.status === 200 && !(exe3.entregue?.resultados_alcancados || []).some((r) => r.id === resId) && (exe3.resultados || []).some((r) => r.id === resId),
    exe3.entregue,
  )
  const listAv = await op('listar_avancos', { resultado_id: resId })
  confere('listar avanços do resultado', listAv.status === 200, listAv)

  // --- Histórico e desfazer ---
  const hist = await op('ver_historico', { limite: 50 })
  const eventos = hist.json?.resultado?.eventos || hist.json?.resultado || []
  confere('histórico registra as mudanças', hist.status === 200 && JSON.stringify(eventos).length > 50, hist)
  const lista = Array.isArray(eventos) ? eventos : Object.values(eventos).find(Array.isArray) || []
  const desfazivel = lista.find((ev) => ev && (ev.pode_desfazer === true || ev.desfazivel === true)) || lista[0]
  if (desfazivel?.id) {
    const des = await http('POST', '/backend/v1/pegada/desfazer/' + desfazivel.id, { token: t })
    confere('desfazer o último evento', des.status === 200, des)
  } else {
    confere('desfazer o último evento (evento encontrado)', false, hist.json)
  }

  // --- Resultado: decisões ---
  const dec = await op('decidir_resultado', { resultado_id: resId, decisao: 'pausar', nota: 'Lesão leve' })
  confere('decidir resultado (pausar)', dec.status === 200, dec)
  const lote = await http('POST', '/backend/v1/pegada/lote', {
    token: t,
    body: { atomico: true, operacoes: [{ op: 'capturar', entrada: { texto: 'A' } }, { op: 'capturar', entrada: { texto: 'B' } }] },
  })
  confere('lote atômico de operações', lote.status === 200, lote)

  // --- Lote de capturas com origem, desfeito inteiro ---
  const textos = Array.from({ length: 12 }, (_, i) => '[Outro app · Lista] item ' + i)
  const impLote = await http('POST', '/backend/v1/pegada/lote', {
    token: t,
    body: { atomico: true, operacoes: textos.map((texto) => ({ op: 'capturar', entrada: { texto } })) },
  })
  const idsImp = (impLote.json?.resultados || []).map((r) => r.resultado?.captura_id).filter(Boolean)
  confere('lote: importar 12 capturas de uma vez', impLote.status === 200 && idsImp.length === 12, impLote)
  const descLote = await http('POST', '/backend/v1/pegada/lote', {
    token: t,
    body: { atomico: true, operacoes: idsImp.map((id) => ({ op: 'descartar_captura', entrada: { captura_id: id } })) },
  })
  confere('lote: descartar o grupo', descLote.status === 200 && Boolean(descLote.json?.lote_id), descLote)
  const pend1 = await op('listar_capturas', {})
  confere('lote: as descartadas saem das pendentes', !JSON.stringify(pend1.json).includes('[Outro app · Lista] item 3'), pend1)
  const voltaLote = await http('POST', '/backend/v1/pegada/desfazer-lote/' + descLote.json?.lote_id, { token: t })
  confere('lote: desfazer o lote inteiro', voltaLote.status === 200 && voltaLote.json?.desfeitos === 12, voltaLote)
  const pend2 = await op('listar_capturas', {})
  confere('lote: desfeito, voltam para a Caixa', JSON.stringify(pend2.json).includes('[Outro app · Lista] item 3'), pend2)
  await http('POST', '/backend/v1/pegada/lote', {
    token: t,
    body: { atomico: true, operacoes: idsImp.map((id) => ({ op: 'descartar_captura', entrada: { captura_id: id } })) },
  })

  // --- Histórico por período ---
  const histHoje = await op('ver_historico', { desde: emDias(0), limite: 5 })
  confere('histórico: "desde" hoje traz eventos e avisa que tem mais', histHoje.status === 200 && histHoje.json?.resultado?.eventos?.length === 5 && histHoje.json?.resultado?.tem_mais === true, histHoje)
  const histAmanha = await op('ver_historico', { desde: emDias(2) })
  confere('histórico: "desde" no futuro vem vazio', histAmanha.status === 200 && histAmanha.json?.resultado?.eventos?.length === 0 && histAmanha.json?.resultado?.tem_mais === false, histAmanha)
  const histRuim = await op('ver_historico', { desde: 'ontem' })
  confere('histórico: data inválida é recusada', histRuim.status >= 400, histRuim)

  // --- Histórico em linhas: o lote em uma linha, com filtro de quem fez ---
  const histLinhas = await op('ver_historico', { em_linhas: true, limite: 200 })
  const linhasH = histLinhas.json?.resultado?.linhas || []
  const linhaDoLote = linhasH.find((l) => l.lote === descLote.json?.lote_id)
  confere(
    'histórico em linhas: o lote de 12 é uma linha só',
    histLinhas.status === 200 && linhaDoLote?.tipo === 'lote' && linhaDoLote?.quantos === 12 && linhaDoLote?.resumo === 'Descartou 12 capturas' && linhaDoLote?.eventos?.length === 12,
    linhaDoLote || histLinhas,
  )
  confere('histórico em linhas: o lote desfeito diz quantos foram desfeitos', linhaDoLote?.desfeitos === 12, linhaDoLote)
  confere(
    'histórico em linhas: desfazer o lote também é uma linha',
    linhasH.some((l) => l.tipo === 'sequencia' && l.resumo === 'Desfez 12 mudanças'),
    linhasH.map((l) => l.resumo).slice(0, 8),
  )
  confere('histórico em linhas: menos linhas que eventos', linhasH.length < linhasH.reduce((n, l) => n + l.quantos, 0), linhasH.length)
  const histCorte = await op('ver_historico', { em_linhas: true, limite: 3 })
  const corte = histCorte.json?.resultado
  confere(
    'histórico em linhas: o limite não parte um lote ao meio',
    corte?.tem_mais === true && corte?.linhas?.[0]?.quantos === 12 && Boolean(corte?.ate_onde),
    corte,
  )
  const histAntes = await op('ver_historico', { em_linhas: true, limite: 200, antes: corte?.ate_onde })
  confere(
    'histórico em linhas: "antes" continua de onde parou',
    histAntes.status === 200 && (histAntes.json?.resultado?.linhas || []).every((l) => l.ate < corte?.ate_onde),
    histAntes.json?.resultado?.linhas?.[0],
  )
  const histAgentes = await op('ver_historico', { em_linhas: true, quem: 'agentes' })
  confere('histórico: "quem" agentes não traz o que a pessoa fez', histAgentes.status === 200 && (histAgentes.json?.resultado?.linhas || []).every((l) => l.quem === 'agente'), histAgentes)
  const histPessoa = await op('ver_historico', { quem: 'pessoa', limite: 20 })
  confere('histórico: "quem" pessoa traz só o que ela fez', histPessoa.json?.resultado?.eventos?.length > 0 && histPessoa.json.resultado.eventos.every((e) => e.quem !== 'agente'), histPessoa)
  const histQuemRuim = await op('ver_historico', { quem: 'todo mundo' })
  confere('histórico: "quem" inválido é recusado', histQuemRuim.status >= 400, histQuemRuim)

  // --- Esperando com dia de cobrar ---
  const paraEsperar = await op('criar_avanco', { titulo: 'Orçamento da obra', tipo: 'acao', para_hoje: true })
  const esperaId = acharId(paraEsperar.json?.resultado)
  confere('criar avanço para esperar', paraEsperar.status === 200 && Boolean(esperaId), paraEsperar)
  const semData = await op('mudar_situacao_avanco', { avanco_id: esperaId, situacao: 'aguardando', motivo: 'Pedreiro' })
  confere('esperando sem data: aceita e lembra de perguntar', semData.status === 200 && Boolean(semData.json?.resultado?.dica), semData)
  const dataRuim = await op('mudar_situacao_avanco', { avanco_id: esperaId, situacao: 'aguardando', cobrar_em: 'sexta' })
  confere('esperando: cobrar_em inválido é recusado', dataRuim.status >= 400, dataRuim)
  const comData = await op('mudar_situacao_avanco', { avanco_id: esperaId, situacao: 'aguardando', cobrar_em: emDias(3) })
  confere('esperando: grava o dia de cobrar', comData.status === 200 && comData.json?.resultado?.cobrar_em === emDias(3) && !comData.json?.resultado?.dica, comData)
  const fioAntes = await op('ver_fio_de_hoje')
  confere('esperando: sai do Hoje até o dia de cobrar', fioAntes.status === 200 && !JSON.stringify(fioAntes.json).includes('Orçamento da obra'), fioAntes)
  await op('mudar_situacao_avanco', { avanco_id: esperaId, situacao: 'aguardando', cobrar_em: emDias(0) })
  const fioDia = await op('ver_fio_de_hoje')
  const cobrarHoje = fioDia.json?.resultado?.cobrar_hoje || []
  confere('esperando: no dia volta em cobrar_hoje, uma vez só e com de quem', cobrarHoje.filter((a) => a.id === esperaId).length === 1 && cobrarHoje.some((a) => a.id === esperaId && a.aguardando === 'Pedreiro'), fioDia)
  const chegouOp = await op('mudar_situacao_avanco', { avanco_id: esperaId, situacao: 'pronta' })
  const verEspera = await op('ver_avanco', { avanco_id: esperaId })
  confere('esperando: ao chegar, a data de cobrar sai', chegouOp.status === 200 && JSON.stringify(verEspera.json).includes('"cobrar_em":""'), verEspera)
  await op('cancelar_avanco', { avanco_id: esperaId, motivo: 'teste' })
  const guiaNovo = await op('ver_guia')
  const textoGuia = JSON.stringify(guiaNovo.json)
  confere('guiaNovo orienta fonte, lote e dia de cobrar', textoGuia.includes('FONTE:') && textoGuia.includes('ORIGEM:') && textoGuia.includes('LOTE:') && textoGuia.includes('ESPERANDO:') && !/Muse/.test(textoGuia), guiaNovo.json)

  // --- Nível 1: IA embutida ---
  // Privacidade da IA: sem ler o aviso nada é enviado; desligada, também não.
  const pedido = { token: t, body: { tipo: 'resultado', texto: 'quero correr melhor' } }
  const semAviso = await http('POST', '/backend/v1/pegada/ia/sugerir', pedido)
  if (IA_ESPERADA === 'simulada') confere('IA não envia nada antes do aviso de privacidade', semAviso.status === 428, semAviso)
  await http('POST', '/backend/v1/pegada/ia/preferencia', { token: t, body: { aviso_visto: true, desligada: true } })
  const desligada = await http('POST', '/backend/v1/pegada/ia/sugerir', pedido)
  if (IA_ESPERADA === 'simulada') confere('IA desligada em Configurações recusa o pedido', desligada.status === 403, desligada)
  const pref = await http('POST', '/backend/v1/pegada/ia/preferencia', { token: t, body: { desligada: false } })
  confere('preferência da IA volta a ligada', pref.status === 200 && pref.json.desligada === false && pref.json.aviso_visto === true, pref)
  const ia = await http('POST', '/backend/v1/pegada/ia/sugerir', pedido)
  if (IA_ESPERADA === 'simulada') {
    confere('IA embutida devolve sugestão (servidor simulado)', ia.status === 200 && ia.json?.sugestao?.titulo, ia)
  } else {
    confere('IA embutida sem chave responde 503 honesto', ia.status === 503, ia)
  }

  // --- Nível 2: agentes por MCP ---
  const ag = await http('POST', '/backend/v1/pegada/agentes', { token: t, body: { nome: 'Agente de teste' } })
  const agToken = ag.json?.token
  confere('dono cria agente e recebe token', ag.status === 200 && /^pgd_/.test(agToken || ''), ag)
  const mcpInit = await fetch(BASE + '/backend/v1/pegada/mcp', {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: 'Bearer ' + agToken },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'teste', version: '1' } } }),
  })
  confere('MCP: initialize', mcpInit.status === 200)
  const mcpList = await fetch(BASE + '/backend/v1/pegada/mcp/' + agToken, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }),
  })
  const tools = (await mcpList.json())?.result?.tools || []
  confere('MCP: lista as ferramentas (token na URL)', mcpList.status === 200 && tools.length >= 10, { n: tools.length })
  const mcpCall = await fetch(BASE + '/backend/v1/pegada/mcp/' + agToken, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'capturar', arguments: { texto: 'Vinda do agente' } } }),
  })
  const callJson = await mcpCall.json()
  confere('MCP: agente captura', mcpCall.status === 200 && !callJson.error && !callJson.result?.isError, callJson)

  {
  // --- Agente que executa pela pessoa: escolhas diretas, confirmação para excluir ---
  const chamar = async (tok, name, args = {}) => {
    const r = await fetch(BASE + '/backend/v1/pegada/mcp', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + tok },
      body: JSON.stringify({ jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name, arguments: args } }),
    })
    const j = await r.json()
    return { erro: !!j.error || !!j.result?.isError, dados: j.result?.structuredContent, texto: j.result?.content?.[0]?.text }
  }
  confere('agente padrão não tem decidir_proposta nem excluir', !tools.some((x) => x.name === 'decidir_proposta' || x.name === 'excluir'), tools.map((x) => x.name))
  const manha = await chamar(agToken, 'ver_roteiro', { momento: 'manha' })
  confere('ver_roteiro da manhã traz os passos e o dia', !manha.erro && manha.dados?.resultado?.passos?.length >= 3 && !!manha.dados?.resultado?.dia?.data && manha.dados?.resultado?.comeco?.tem?.resultados === true, manha)
  // Uma pergunta só, com opções prontas: o que vier em "pergunta" dá para gravar sem adivinhar.
  const pm = manha.dados?.resultado?.pergunta
  confere(
    'roteiro da manhã: no máximo uma pergunta, com opções numeradas e o que gravar em cada uma',
    !manha.erro &&
      (pm === null ||
        (typeof pm?.texto === 'string' &&
          pm.opcoes.length >= 2 &&
          pm.opcoes.every((o, i) => o.numero === i + 1 && typeof o.rotulo === 'string' && Array.isArray(o.faca)) &&
          Array.isArray(pm.outras) &&
          !pm.outras.includes(pm.sobre))),
    pm,
  )
  if (pm) {
    const prox = await chamar(agToken, 'ver_roteiro', { momento: 'manha', pular: [pm.sobre].concat(pm.outras) })
    confere('roteiro da manhã: pulando todos os assuntos, não sobra pergunta', !prox.erro && prox.dados?.resultado?.pergunta === null, prox)
    const seg = await chamar(agToken, 'ver_roteiro', { momento: 'manha', pular: [pm.sobre] })
    confere(
      'roteiro da manhã: "pular" traz a pergunta seguinte',
      !seg.erro && (pm.outras.length ? seg.dados?.resultado?.pergunta?.sobre === pm.outras[0] : seg.dados?.resultado?.pergunta === null),
      seg,
    )
  }
  const noite = await chamar(agToken, 'ver_roteiro', { momento: 'noite' })
  confere('ver_roteiro da noite traz o que foi feito hoje', !noite.erro && Array.isArray(noite.dados?.resultado?.feitos_hoje), noite)
  const primeiro = await chamar(agToken, 'ver_roteiro', { momento: 'primeiro_uso' })
  confere('ver_roteiro do primeiro uso diz onde a pessoa está', !primeiro.erro && typeof primeiro.dados?.resultado?.comeco?.completo === 'boolean', primeiro)
  const ensina = await chamar(agToken, 'explicar', { conceito: 'resultado' })
  confere('explicar devolve o conceito com exemplos da própria pessoa', !ensina.erro && !!ensina.dados?.resultado?.o_que_e && ensina.dados?.resultado?.da_pessoa?.length > 0, ensina)
  const todosConceitos = await chamar(agToken, 'explicar', {})
  confere('explicar sem conceito lista todos', !todosConceitos.erro && todosConceitos.dados?.resultado?.conceitos?.length === 12, todosConceitos)
  const manual = await chamar(agToken, 'ver_manual')
  const mz = manual.dados?.resultado
  confere('ver_manual traz método, conceitos, roteiros, situações e o app', !manual.erro && mz?.metodo?.length > 5 && Object.keys(mz?.conceitos || {}).length === 12 && Object.keys(mz?.roteiros || {}).length === 7 && mz?.situacoes?.length > 8 && mz?.app?.lugares?.length === 4, manual)
  confere('ver_manual dá o endereço das telas', /^http.*\/mapa$/.test(mz?.app?.lugares?.[1]?.endereco || ''), mz?.app?.lugares)
  confere('MCP: ver_guia está entre as ferramentas', tools.some((x) => x.name === 'ver_guia'))

  // --- Insights de melhoria: o agente anota, a pessoa vê e descarta ---
  const ferrInsight = tools.find((x) => x.name === 'registrar_insight')
  confere('MCP: registrar_insight está entre as ferramentas e não se diz só leitura', !!ferrInsight && ferrInsight.annotations?.readOnlyHint === false, ferrInsight)
  const guiaIns = await chamar(agToken, 'ver_guia')
  confere('ver_guia ensina quando registrar um insight', guiaIns.dados?.resultado?.metodo?.some((l) => /registrar_insight/.test(l)), guiaIns.dados?.resultado?.metodo)
  const histAntes = await chamar(agToken, 'ver_historico', { limite: 1 })
  const ins = await chamar(agToken, 'registrar_insight', { tipo: 'metodo_confuso', area: 'metodo', texto: 'A pessoa não soube separar estratégia de avanço.', fala_da_pessoa: 'mas isso não é uma tarefa?', contexto: 'estratégia' })
  const insId = ins.dados?.resultado?.insight_id
  confere('agente registra um insight', !ins.erro && !!insId, ins)
  const insDeNovo = await chamar(agToken, 'registrar_insight', { tipo: 'metodo_confuso', texto: 'A pessoa não soube separar estratégia de avanço.' })
  confere('o mesmo insight não é anotado duas vezes', insDeNovo.dados?.resultado?.repetido === true && insDeNovo.dados?.resultado?.insight_id === insId, insDeNovo)
  const insRuim = await chamar(agToken, 'registrar_insight', { tipo: 'qualquer', texto: 'x' })
  confere('insight com tipo desconhecido é recusado com a regra', !!insRuim.erro, insRuim)
  const histDepois = await chamar(agToken, 'ver_historico', { limite: 1 })
  confere('insight não entra no Histórico', histAntes.dados?.resultado?.eventos?.[0]?.id === histDepois.dados?.resultado?.eventos?.[0]?.id, histDepois)
  const insLista = await chamar(agToken, 'listar_insights', { desde: '2020-01-01' })
  const insVisto = insLista.dados?.resultado?.insights?.find((x) => x.id === insId)
  confere('listar_insights devolve o insight com tipo, área, fala e agente', !!insVisto && insVisto.tipo === 'metodo_confuso' && insVisto.area === 'metodo' && /tarefa/.test(insVisto.fala_da_pessoa || '') && insVisto.agente === 'Agente de teste' && insLista.dados?.resultado?.por_tipo?.metodo_confuso >= 1, insLista)
  const insAgenteDescarta = await chamar(agToken, 'descartar_insight', { insight_id: insId })
  confere('agente não descarta insight', !!insAgenteDescarta.erro, insAgenteDescarta)
  const insDono = await http('POST', '/backend/v1/pegada/op/descartar_insight', { token: t, body: { insight_id: insId } })
  const insSemEle = await chamar(agToken, 'listar_insights', {})
  confere('a pessoa descarta o insight e ele sai da lista', insDono.status === 200 && !insSemEle.dados?.resultado?.insights?.some((x) => x.id === insId), insDono)

  // --- O ciclo dos insights: o que resolveu cada um ---
  const insResolverDescartado = await chamar(agToken, 'resolver_insight', { insight_id: insId, o_que_resolveu: 'x' })
  confere('insight descartado não entra no ciclo', !!insResolverDescartado.erro, insResolverDescartado)
  const ins2 = await chamar(agToken, 'registrar_insight', { tipo: 'travou', area: 'app', texto: 'A pessoa descartou as capturas uma a uma.', contexto: 'Caixa' })
  const ins2Id = ins2.dados?.resultado?.insight_id
  const insSemResposta = await chamar(agToken, 'resolver_insight', { insight_id: ins2Id })
  confere('resolver um insight pede o que resolveu', !!insSemResposta.erro, insSemResposta)
  const insResolvido = await chamar(agToken, 'resolver_insight', { insight_id: ins2Id, o_que_resolveu: 'A Caixa ganhou "Descartar as N desta lista".' })
  const vistoResolvido = insResolvido.dados?.resultado?.insight
  confere('agente marca o insight como resolvido, com o que resolveu e quem marcou', !insResolvido.erro && vistoResolvido?.situacao === 'resolvido' && /Descartar as N/.test(vistoResolvido?.resolvido_com || '') && vistoResolvido?.resolvido_por === 'Agente de teste' && !!vistoResolvido?.resolvido_em, insResolvido)
  const insAbertos = await chamar(agToken, 'listar_insights', {})
  confere('o resolvido sai da lista dos abertos e entra na conta', !insAbertos.dados?.resultado?.insights?.some((x) => x.id === ins2Id) && insAbertos.dados?.resultado?.resolvidos >= 1, insAbertos)
  const insResolvidos = await chamar(agToken, 'listar_insights', { situacao: 'resolvidos' })
  confere('listar_insights com situacao resolvidos traz o que resolveu', insResolvidos.dados?.resultado?.insights?.some((x) => x.id === ins2Id && /Descartar as N/.test(x.resolvido_com || '')) && insResolvidos.dados?.resultado?.insights?.every((x) => x.situacao === 'resolvido'), insResolvidos)
  const insTodos = await chamar(agToken, 'listar_insights', { situacao: 'todos' })
  confere('situacao todos não traz o descartado', insTodos.dados?.resultado?.insights?.some((x) => x.id === ins2Id) && !insTodos.dados?.resultado?.insights?.some((x) => x.id === insId), insTodos)
  const histResolver = await chamar(agToken, 'ver_historico', { limite: 1 })
  confere('resolver insight não entra no Histórico', histResolver.dados?.resultado?.eventos?.[0]?.id === histDepois.dados?.resultado?.eventos?.[0]?.id, histResolver)
  const insReaberto = await http('POST', '/backend/v1/pegada/op/resolver_insight', { token: t, body: { insight_id: ins2Id, reabrir: true } })
  const insDeVolta = await chamar(agToken, 'listar_insights', {})
  confere('a pessoa reabre o insight e ele volta aos abertos, sem a resposta', insReaberto.status === 200 && insDeVolta.dados?.resultado?.insights?.some((x) => x.id === ins2Id && x.resolvido_com === null), insReaberto)
  const insPelaPessoa = await http('POST', '/backend/v1/pegada/op/resolver_insight', { token: t, body: { insight_id: ins2Id, o_que_resolveu: 'Resolvido no app.' } })
  confere('a pessoa também marca como resolvido', insPelaPessoa.status === 200 && insPelaPessoa.json?.resultado?.insight?.resolvido_por === 'Você', insPelaPessoa)

  // --- Sinais de atrito: o app tira sozinho do Histórico ---
  const atAntes = await chamar(agToken, 'ver_atritos', {})
  confere('ver_atritos responde com o período e os sinais', !atAntes.erro && Array.isArray(atAntes.dados?.resultado?.sinais) && /^\d{4}-\d{2}-\d{2}$/.test(atAntes.dados?.resultado?.desde || ''), atAntes)
  const umAUm = []
  for (let i = 0; i < 6; i++) {
    const c = await http('POST', '/backend/v1/pegada/op/capturar', { token: t, body: { texto: 'Atrito, captura ' + i } })
    umAUm.push(acharId(c.json?.resultado))
  }
  for (const id of umAUm) await http('POST', '/backend/v1/pegada/op/descartar_captura', { token: t, body: { captura_id: id } })
  const atDepois = await chamar(agToken, 'ver_atritos', {})
  const sinalUmAUm = atDepois.dados?.resultado?.sinais?.find((x) => x.tipo === 'um_a_um' && x.operacao === 'descartar_captura')
  confere('descartar seis capturas uma a uma vira sinal de atrito, com a frase pronta', !!sinalUmAUm && sinalUmAUm.quantos >= 6 && sinalUmAUm.area === 'app' && /Você repetiu "/.test(sinalUmAUm.frase), atDepois)
  const atRuim = await chamar(agToken, 'ver_atritos', { desde: 'ontem' })
  confere('ver_atritos recusa data fora do formato', !!atRuim.erro, atRuim)
  const propoe = await chamar(agToken, 'criar_vontade', { titulo: 'Vontade proposta pelo agente', contexto: 'vida' })
  confere('agente que só propõe: a escolha fica pendente', !propoe.erro && propoe.dados?.pendente === true && propoe.dados?.proposta?.status === 'pendente', propoe)
  const negado = await chamar(agToken, 'excluir', { elemento: 'vontade', id: 'x' })
  confere('agente sem o escopo não exclui', negado.erro, negado)

  const TUDO = ['ler', 'capturar', 'avancos', 'escolher', 'excluir', 'compartilhar', 'confirmar', 'desfazer']
  const agEx = await http('POST', '/backend/v1/pegada/agentes', { token: t, body: { nome: 'Agente que executa', escopos: TUDO } })
  const exToken = agEx.json?.token
  confere('dono cria agente que executa por ele', agEx.status === 200 && agEx.json?.agente?.escopos?.length === TUDO.length, agEx)
  const guia = await chamar(exToken, 'ver_guia')
  confere('ver_guia diz o que o agente pode', !guia.erro && guia.dados?.resultado?.voce_pode?.confirmar_na_conversa === true && guia.dados?.resultado?.metodo?.length > 5, guia)
  // --- Extrato: o resumo do agente espera a conferência da pessoa ---
  const resAg = await chamar(exToken, 'escrever_resumo_do_extrato', { periodo: 'trimestre', texto: 'Trimestre de manutenção forte.' })
  const xAg = (await op('ver_extrato', { periodo: 'trimestre' })).json?.resultado || {}
  confere(
    'resumo escrito pelo agente fica a conferir',
    !resAg.erro && xAg.resumo?.autor === 'agente' && xAg.resumo.conferido === false && !!xAg.resumo.agente,
    xAg.resumo,
  )
  await op('escrever_resumo_do_extrato', { periodo: 'trimestre', texto: 'Trimestre de manutenção forte.' })
  const xConf = (await op('ver_extrato', { periodo: 'trimestre' })).json?.resultado || {}
  confere(
    'a pessoa confere e o resumo continua do agente',
    xConf.resumo?.conferido === true && xConf.resumo.autor === 'agente',
    xConf.resumo,
  )
  await chamar(exToken, 'escrever_resumo_do_extrato', { periodo: 'trimestre', texto: 'Trimestre reescrito.' })
  const xDeNovo = (await op('ver_extrato', { periodo: 'trimestre' })).json?.resultado || {}
  confere('agente reescreve e volta a pedir conferência', xDeNovo.resumo?.conferido === false, xDeNovo.resumo)
  const vont = await chamar(exToken, 'criar_vontade', { titulo: 'Vontade criada na conversa', contexto: 'vida' })
  const vontId = vont.dados?.resultado?.vontade_id
  confere('agente com "escolher" cria a vontade direto, com evento', !vont.erro && !!vontId && !!vont.dados?.evento_id && !vont.dados?.pendente, vont)
  const pedeExcluir = await chamar(exToken, 'excluir', { elemento: 'vontade', id: vontId })
  const pendId = pedeExcluir.dados?.proposta?.id
  confere('excluir por agente fica pendente, com o resumo do que sai', !pedeExcluir.erro && pedeExcluir.dados?.pendente === true && /Vontade criada na conversa/.test(pedeExcluir.dados?.proposta?.resumo || ''), pedeExcluir)
  const aindaExiste = await http('GET', '/api/collections/wishes/records/' + vontId, { token: t })
  confere('nada é excluído antes da confirmação', aindaExiste.status === 200, aindaExiste)
  const intruso = await http('POST', '/backend/v1/pegada/propostas/' + pendId + '/confirmar', { token: 'Bearer ' + agToken })
  confere('outro agente não confirma o pedido alheio', intruso.status === 403, intruso)
  const confirma = await chamar(exToken, 'decidir_proposta', { proposta_id: pendId, decisao: 'confirmar' })
  confere('agente confirma na conversa e a vontade vai para a Lixeira', !confirma.erro && confirma.dados?.proposta?.status === 'confirmada', confirma)
  const lixo = await chamar(exToken, 'ver_lixeira')
  const noLixo = (lixo.dados?.resultado?.itens || []).find((i) => i.titulo === 'Vontade criada na conversa')
  confere('agente vê a Lixeira', !!noLixo, lixo)
  const evConf = await http('GET', '/api/collections/audit_events/records?sort=-created&perPage=1&filter=' + encodeURIComponent("op = 'excluir'"), { token: t })
  confere('histórico registra o agente como autor da exclusão confirmada', evConf.json?.items?.[0]?.actor_type === 'agente' && evConf.json?.items?.[0]?.proposal_id === pendId, evConf)
  const volta = await chamar(exToken, 'restaurar', { lixeira_id: noLixo?.id })
  confere('agente restaura da Lixeira', !volta.erro, volta)
  const deVez = await chamar(exToken, 'esvaziar_lixeira', {})
  confere('excluir de vez continua só da pessoa', deVez.erro, deVez)
  const desfaz = await chamar(exToken, 'desfazer', { evento_id: vont.dados?.evento_id })
  confere('agente desfaz o que ele mesmo fez', !desfaz.erro, desfaz)

  // --- Base AI-first: proveniência no Histórico, avanço ligado a Vontade, Esperando com datas ---
  const ferramentaAvanco = tools.find((x) => x.name === 'criar_avanco')
  confere('ferramentas de escrita anunciam _origem, _motivo, _executado_por e _sessao', ['_origem', '_motivo', '_executado_por', '_sessao'].every((k) => !!ferramentaAvanco?.inputSchema?.properties?.[k]), ferramentaAvanco)
  const ferramentaLeitura = tools.find((x) => x.name === 'ver_mapa')
  confere('ferramentas de leitura não pedem proveniência', !ferramentaLeitura?.inputSchema?.properties?._origem, ferramentaLeitura)
  const vLer = await chamar(exToken, 'criar_vontade', { titulo: 'Ler mais livros', contexto: 'vida' })
  const vLerId = vLer.dados?.resultado?.vontade_id
  const avLer = await chamar(exToken, 'criar_avanco', {
    titulo: 'Ler o primeiro capítulo',
    tipo: 'estudo',
    vontade_id: vLerId,
    _origem: 'pessoa_disse',
    _motivo: 'ela pediu para começar hoje',
    _sessao: 'conversa-de-teste',
  })
  const avLerId = avLer.dados?.resultado?.avanco_id
  confere('avanço sem resultado nasce direto de uma vontade', !avLer.erro && avLer.dados?.resultado?.fio?.apoio === 'vontade' && /para realizar a vontade "Ler mais livros"/.test(avLer.dados?.resultado?.fio?.frase || '') && avLer.dados?.resultado?.fio?.sem_fio === false, avLer)
  const evLer = await http('GET', '/api/collections/audit_events/records/' + avLer.dados?.evento_id, { token: t })
  confere('o evento guarda origem, motivo e sessão', evLer.json?.origem === 'pessoa_disse' && evLer.json?.motivo === 'ela pediu para começar hoje' && evLer.json?.sessao === 'conversa-de-teste', evLer)
  const histLer = await chamar(exToken, 'ver_historico', { limite: 5 })
  const noHist = (histLer.dados?.resultado?.eventos || []).find((ev) => ev.id === avLer.dados?.evento_id)
  confere('ver_historico mostra a proveniência', noHist?.origem === 'pessoa_disse' && noHist?.motivo === 'ela pediu para começar hoje', histLer)
  const histSessao = await chamar(exToken, 'ver_historico', { em_linhas: true, sessao: 'conversa-de-teste' })
  const daSessao = histSessao.dados?.resultado?.linhas || []
  confere(
    'histórico em linhas: a linha do agente traz o nome dele, o motivo e a conversa',
    daSessao.length > 0 && daSessao.every((l) => l.sessao === 'conversa-de-teste' && l.quem === 'agente' && Boolean(l.agente)) && daSessao.some((l) => l.motivo === 'ela pediu para começar hoje'),
    histSessao,
  )
  const mapaLer = await chamar(exToken, 'ver_mapa')
  const vNoMapa = (mapaLer.dados?.resultado?.vontades || []).find((v) => v.id === vLerId)
  confere('mapa mostra o avanço dentro da vontade, fora dos livres', (vNoMapa?.avancos || []).some((a) => a.id === avLerId) && !(mapaLer.dados?.resultado?.avancos_livres || []).some((a) => a.id === avLerId), mapaLer)
  const semFioLer = await chamar(exToken, 'listar_avancos', { sem_fio: true })
  confere('avanço de vontade não conta como sem fio', !(semFioLer.dados?.resultado?.avancos || []).some((a) => a.id === avLerId), semFioLer)
  const duplaOrigem = await chamar(exToken, 'criar_avanco', { titulo: 'Origem dupla', tipo: 'acao', vontade_id: vLerId, responsabilidade_id: respId })
  confere('avanço não nasce de vontade e responsabilidade ao mesmo tempo', duplaOrigem.erro, duplaOrigem)
  const trocaLer = await chamar(exToken, 'ligar_avanco', { avanco_id: avLerId, responsabilidade_id: respId })
  confere('ligar a uma responsabilidade tira da vontade', !trocaLer.erro && trocaLer.dados?.resultado?.fio?.apoio === 'responsabilidade', trocaLer)
  // --- Ligação sugerida: o agente deduz o fio, a pessoa confirma ou troca ---
  confere('ligação que o agente não disse de quem é nasce como sugestão', avLer.dados?.resultado?.fio?.sugerido === true && /sugestão/.test(avLer.dados?.resultado?.dica || ''), avLer)
  const regLer = await http('GET', '/api/collections/actions/records/' + avLerId, { token: t })
  confere('o avanço guarda que a ligação é sugestão', regLer.json?.link_suggested === true, regLer)
  const fioSug = await chamar(exToken, 'ver_fio_de_hoje')
  confere('ver_fio_de_hoje traz as ligações a confirmar', (fioSug.dados?.resultado?.ligacoes_a_confirmar || []).some((a) => a.id === avLerId && a.ligacao_sugerida === true), fioSug)
  const listaSug = await chamar(exToken, 'listar_avancos', { ligacao_sugerida: true })
  confere('listar_avancos filtra as ligações sugeridas', (listaSug.dados?.resultado?.avancos || []).some((a) => a.id === avLerId) && (listaSug.dados?.resultado?.avancos || []).every((a) => a.ligacao_sugerida === true), listaSug)
  const confLer = await op('confirmar_ligacao', { avanco_id: avLerId })
  const regLer2 = await http('GET', '/api/collections/actions/records/' + avLerId, { token: t })
  confere('a pessoa confirma a ligação com uma operação', confLer.status === 200 && confLer.json?.resultado?.fio?.sugerido === false && !!confLer.json?.evento_id && regLer2.json?.link_suggested === false, confLer)
  const confDeNovo = await op('confirmar_ligacao', { avanco_id: avLerId })
  confere('confirmar o que já está confirmado não muda nada', confDeNovo.status === 200 && confDeNovo.json?.sem_mudancas === true, confDeNovo)
  const desfConf = await http('POST', '/backend/v1/pegada/desfazer/' + confLer.json?.evento_id, { token: t, body: {} })
  const regLer3 = await http('GET', '/api/collections/actions/records/' + avLerId, { token: t })
  confere('desfazer a confirmação devolve a sugestão', desfConf.status === 200 && regLer3.json?.link_suggested === true, desfConf)
  const trocaPessoa = await op('ligar_avanco', { avanco_id: avLerId, responsabilidade_id: respId })
  confere('trocar a ligação nas telas é escolha da pessoa: deixa de ser sugestão', trocaPessoa.status === 200 && trocaPessoa.json?.resultado?.fio?.apoio === 'responsabilidade' && trocaPessoa.json?.resultado?.fio?.sugerido === false, trocaPessoa)
  const religaAgente = await chamar(exToken, 'ligar_avanco', { avanco_id: avLerId, vontade_id: vLerId, ligacao: 'agente_deduziu' })
  confere('agente que troca a ligação por dedução volta a sugerir', !religaAgente.erro && religaAgente.dados?.resultado?.fio?.sugerido === true, religaAgente)
  const confAgente = await chamar(exToken, 'confirmar_ligacao', { avanco_id: avLerId, _origem: 'pessoa_disse' })
  confere('agente confirma a ligação depois do sim da pessoa', !confAgente.erro && confAgente.dados?.resultado?.fio?.sugerido === false, confAgente)
  const avDito = await chamar(exToken, 'criar_avanco', { titulo: 'Ler o segundo capítulo', vontade_id: vLerId, ligacao: 'pessoa_disse', _origem: 'pessoa_disse' })
  confere('ligação que a pessoa disse nasce confirmada', !avDito.erro && avDito.dados?.resultado?.fio?.sugerido === false && !avDito.dados?.resultado?.dica, avDito)
  const avSolto = await chamar(exToken, 'criar_avanco', { titulo: 'Comprar marcador de página' })
  confere('avanço livre não tem ligação para confirmar', !avSolto.erro && avSolto.dados?.resultado?.fio?.sem_fio === true && avSolto.dados?.resultado?.fio?.sugerido === false, avSolto)
  const ligRuim = await chamar(exToken, 'criar_avanco', { titulo: 'x', vontade_id: vLerId, ligacao: 'talvez' })
  confere('ligacao fora da lista é recusada', ligRuim.erro && /LIGACAO_INVALIDA/.test(ligRuim.texto || ''), ligRuim)
  const avTela = await op('criar_avanco', { titulo: 'Avanço criado na tela', vontade_id: vLerId })
  confere('avanço ligado nas telas nasce confirmado', avTela.status === 200 && avTela.json?.resultado?.fio?.sugerido === false, avTela)
  for (const id of [avDito.dados?.resultado?.avanco_id, avSolto.dados?.resultado?.avanco_id, avTela.json?.resultado?.avanco_id])
    if (id) await op('cancelar_avanco', { avanco_id: id })
  const origemRuim = await chamar(exToken, 'capturar', { texto: 'x', _origem: 'achismo' })
  confere('origem fora da lista é recusada', origemRuim.erro && /ORIGEM_INVALIDA/.test(origemRuim.texto || ''), origemRuim)
  const conclLer = await chamar(exToken, 'concluir_avanco', { avanco_id: avLerId, rastro: 'Gostei do começo.', _executado_por: 'pessoa', _origem: 'pessoa_disse' })
  const evConcl = await http('GET', '/api/collections/audit_events/records/' + conclLer.dados?.evento_id, { token: t })
  confere('concluir registra quem executou o trabalho', !conclLer.erro && evConcl.json?.executado_por === 'pessoa', evConcl)

  // --- O agente guia a configuração: escada, resultado e rodada ---
  const rotEscada = await chamar(exToken, 'ver_roteiro', { momento: 'escada' })
  confere('roteiro da escada traz passos, lacunas, o mapa resumido e a Caixa', !rotEscada.erro && rotEscada.dados?.resultado?.passos?.length >= 6 && Array.isArray(rotEscada.dados?.resultado?.lacunas) && Array.isArray(rotEscada.dados?.resultado?.mapa?.vontades) && typeof rotEscada.dados?.resultado?.capturas_pendentes === 'number', rotEscada)
  const rotRes = await chamar(exToken, 'ver_roteiro', { momento: 'resultado' })
  confere('roteiro do resultado traz as origens e quantos estão em movimento', !rotRes.erro && Array.isArray(rotRes.dados?.resultado?.origens?.vontades) && rotRes.dados?.resultado?.em_movimento?.limite === 7, rotRes)
  const resVago = await chamar(exToken, 'criar_resultado', { titulo: 'Melhorar a leitura', prazo: emDias(900), _origem: 'pessoa_disse' })
  const rodId = resVago.dados?.resultado?.resultado_id
  confere('resultado de prazo longo entra inteiro e volta com as perguntas de forma', !resVago.erro && !!rodId && resVago.dados?.resultado?.perguntas?.length === 3 && /verbo/.test(resVago.dados?.resultado?.perguntas?.[0] || ''), resVago)
  await chamar(exToken, 'editar_resultado', { resultado_id: rodId, titulo: 'Doze livros lidos', como_sei: 'Doze títulos na lista de lidos.', vontade_id: vLerId, _origem: 'pessoa_disse' })
  const mapaRod = await chamar(exToken, 'ver_mapa')
  const lac = mapaRod.dados?.resultado?.lacunas || []
  confere('mapa aponta o resultado sem avanço como primeira lacuna, com a frase para o agente', lac[0]?.tipo === 'resultado_sem_avanco' && lac.some((l) => l.id === rodId && /rodada/.test(l.diga_ao_agente)) && !lac.some((l) => l.id === rodId && l.tipo === 'resultado_sem_como_sei'), lac)
  const emMovAntes = mapaRod.dados?.resultado?.resultados_em_movimento
  const verRod = await chamar(exToken, 'ver_rodada', { resultado_id: rodId })
  confere('ver_rodada: primeira rodada, cabem cinco, com os passos e os dias até o prazo', !verRod.erro && verRod.dados?.resultado?.pode_propor === true && verRod.dados?.resultado?.cabem === 5 && verRod.dados?.resultado?.passos?.length >= 5 && verRod.dados?.resultado?.dias_ate_o_prazo >= 899, verRod)
  const seis = await chamar(exToken, 'criar_rodada', { resultado_id: rodId, proxima_parada: 'x', avancos: [1, 2, 3, 4, 5, 6].map((n) => ({ titulo: 'Passo ' + n })) })
  confere('rodada com seis avanços é recusada', seis.erro && /RODADA_TAMANHO/.test(seis.texto || ''), seis)
  const rod = await chamar(exToken, 'criar_rodada', {
    resultado_id: rodId,
    proxima_parada: 'Três primeiros livros escolhidos e o primeiro lido',
    avancos: [
      { titulo: 'Escolher os três primeiros livros', para_hoje: true },
      { titulo: 'Ler o primeiro livro', nota: 'Começar pelo mais curto.' },
      { titulo: 'Receber a indicação da Ana', aguardando: 'Ana', cobrar_em: emDias(3) },
    ],
  })
  const rodIds = rod.dados?.resultado?.avanco_ids || []
  confere('criar_rodada grava a parada e os três avanços em um evento só', !rod.erro && rodIds.length === 3 && !!rod.dados?.evento_id, rod)
  const evRod = await http('GET', '/api/collections/audit_events/records/' + rod.dados?.evento_id, { token: t })
  confere('o evento da rodada pertence ao resultado e guarda as quatro mudanças', evRod.json?.project_id === rodId && evRod.json?.changes?.length === 4, evRod)
  const mapaRod2 = await chamar(exToken, 'ver_mapa')
  const rNoMapa = (mapaRod2.dados?.resultado?.resultados || []).find((r) => r.id === rodId)
  confere('mapa mostra a próxima parada, conta o resultado em movimento e fecha a lacuna', rNoMapa?.proxima_parada === 'Três primeiros livros escolhidos e o primeiro lido' && rNoMapa?.avancos_abertos === 3 && mapaRod2.dados?.resultado?.resultados_em_movimento === emMovAntes + 1 && !(mapaRod2.dados?.resultado?.lacunas || []).some((l) => l.id === rodId), mapaRod2)
  const verRod2 = await chamar(exToken, 'ver_rodada', { resultado_id: rodId })
  confere('com três abertos, ver_rodada diz para não propor mais e lista a espera', verRod2.dados?.resultado?.pode_propor === false && verRod2.dados?.resultado?.cabem === 0 && verRod2.dados?.resultado?.esperando?.[0]?.aguardando === 'Ana', verRod2)
  const rodDeNovo = await chamar(exToken, 'criar_rodada', { resultado_id: rodId, proxima_parada: 'Outra', avancos: [{ titulo: 'Mais um' }] })
  confere('rodada nova é recusada enquanto a atual está aberta', rodDeNovo.erro && /RODADA_ABERTA/.test(rodDeNovo.texto || ''), rodDeNovo)
  await chamar(exToken, 'criar_avanco', { titulo: 'Quarto', tipo: 'acao', resultado_id: rodId, _origem: 'agente_deduziu' })
  await chamar(exToken, 'criar_avanco', { titulo: 'Quinto', tipo: 'acao', resultado_id: rodId, _origem: 'agente_deduziu' })
  const sexto = await chamar(exToken, 'criar_avanco', { titulo: 'Sexto', tipo: 'acao', resultado_id: rodId, _origem: 'agente_deduziu' })
  confere('sexto avanço por ideia do agente é recusado', sexto.erro && /RODADA_CHEIA/.test(sexto.texto || ''), sexto)
  const sextoPedido = await chamar(exToken, 'criar_avanco', { titulo: 'Sexto, a pedido', tipo: 'acao', resultado_id: rodId, _origem: 'pessoa_disse' })
  confere('o que a pessoa pediu entra mesmo com a rodada cheia', !sextoPedido.erro, sextoPedido)
  const sextoApp = await op('criar_avanco', { titulo: 'Sétimo, pelo app', tipo: 'acao', resultado_id: rodId })
  confere('a pessoa, no app, não tem limite de rodada', sextoApp.status === 200, sextoApp)
  const abertosRod = (await chamar(exToken, 'ver_rodada', { resultado_id: rodId })).dados?.resultado?.abertos || []
  let ultimo = null
  for (const a of abertosRod.slice(0, abertosRod.length - 1))
    ultimo = await chamar(exToken, 'concluir_avanco', { avanco_id: a.id, o_que_ficou: 'Feito.', _executado_por: 'pessoa' })
  confere('ao concluir o penúltimo, a resposta avisa que a rodada está no fim', ultimo?.dados?.resultado?.rodada?.no_fim === true && ultimo?.dados?.resultado?.rodada?.abertos === 1 && /ver_rodada/.test(ultimo?.dados?.resultado?.rodada?.proximo_passo || ''), ultimo)
  const verRod3 = await chamar(exToken, 'ver_rodada', { resultado_id: rodId })
  confere('rodada seguinte: pode propor e traz o que foi feito com as notas', verRod3.dados?.resultado?.pode_propor === true && verRod3.dados?.resultado?.cabem === 4 && verRod3.dados?.resultado?.feitos?.length >= 5 && verRod3.dados?.resultado?.feitos?.[0]?.o_que_ficou === 'Feito.', verRod3)
  const rodB = await chamar(exToken, 'criar_rodada', { resultado_id: rodId, proxima_parada: 'Segundo livro lido', avancos: [{ titulo: 'Ler o segundo livro' }] })
  const desfazRod = await chamar(exToken, 'desfazer', { evento_id: rodB.dados?.evento_id })
  const verRod4 = await chamar(exToken, 'ver_rodada', { resultado_id: rodId })
  confere('desfazer a rodada tira os avanços e devolve a parada anterior', !rodB.erro && !desfazRod.erro && verRod4.dados?.resultado?.abertos?.length === 1 && verRod4.dados?.resultado?.resultado?.proxima_parada === 'Três primeiros livros escolhidos e o primeiro lido', verRod4)

  // Limite de atenção: conta só o que está em movimento e vira pergunta.
  let emMov = (await chamar(exToken, 'ver_mapa')).dados?.resultado?.resultados_em_movimento
  const parado = await chamar(exToken, 'criar_resultado', { titulo: 'Resultado longo parado', prazo: emDias(1500), como_sei: 'x', vontade_id: vLerId, _origem: 'pessoa_disse' })
  const emMovComParado = (await chamar(exToken, 'ver_mapa')).dados?.resultado?.resultados_em_movimento
  confere('resultado ativo sem avanço aberto não conta no limite', !parado.erro && emMovComParado === emMov, { emMov, emMovComParado })
  let barrou = null
  for (let i = 0; i < 9 && !barrou; i++) {
    const novo = await chamar(exToken, 'criar_resultado', { titulo: 'Em movimento ' + i, prazo: emDias(30), como_sei: 'x', vontade_id: vLerId, _origem: 'pessoa_disse' })
    if (novo.erro) barrou = novo
    else await chamar(exToken, 'criar_avanco', { titulo: 'Passo de ' + i, tipo: 'acao', resultado_id: novo.dados?.resultado?.resultado_id, _origem: 'pessoa_disse' })
  }
  emMov = (await chamar(exToken, 'ver_mapa')).dados?.resultado?.resultados_em_movimento
  confere('com sete em movimento, o agente recebe a pergunta em vez de criar', emMov === 7 && barrou && /LIMITE_RESULTADOS/.test(barrou.texto || '') && /cede atenção/.test(barrou.texto || ''), { emMov, barrou })
  const oitavo = await chamar(exToken, 'criar_resultado', { titulo: 'Oitavo, por escolha', prazo: emDias(30), como_sei: 'x', vontade_id: vLerId, acima_do_limite: true, _origem: 'pessoa_disse' })
  confere('se a pessoa quer manter todos, o oitavo entra com aviso', !oitavo.erro && /por escolha da pessoa/.test(oitavo.dados?.resultado?.aviso || ''), oitavo)
  const nonoApp = await op('criar_resultado', { titulo: 'Nono, pelo app', prazo: emDias(30) })
  confere('no app a pessoa não é barrada: recebe o aviso', nonoApp.status === 200 && /em movimento/.test(nonoApp.json?.resultado?.aviso || ''), nonoApp)

  const espAg = await chamar(exToken, 'criar_avanco', { titulo: 'Retorno do fornecedor', tipo: 'espera', aguardando: 'Fornecedor' })
  const espAgId = espAg.dados?.resultado?.avanco_id
  const listaEsp = await chamar(exToken, 'listar_avancos', { tipo: 'espera' })
  const espVista = (listaEsp.dados?.resultado?.avancos || []).find((a) => a.id === espAgId)
  const desde = espVista?.esperando_desde || ''
  confere('espera nova marca desde quando espera', /^\d{4}-\d{2}-\d{2}$/.test(desde) && espVista?.cobrar_em === '', listaEsp)
  const antes = await chamar(exToken, 'editar_avanco', { avanco_id: espAgId, cobrar_em: '2020-01-01' })
  confere('cobrar antes do início da espera é recusado', antes.erro && /COBRAR_ANTES_DA_ESPERA/.test(antes.texto || ''), antes)
  const cobrar = await chamar(exToken, 'editar_avanco', { avanco_id: espAgId, cobrar_em: desde })
  confere('editar cobrar_em de uma espera', !cobrar.erro, cobrar)
  const diaCobrar = await chamar(exToken, 'ver_fio_de_hoje')
  confere('fio de hoje traz em cobrar_hoje a espera que chegou a hora', (diaCobrar.dados?.resultado?.cobrar_hoje || []).some((a) => a.id === espAgId && a.cobrar_em === desde), diaCobrar)
  const semanaEsp = await chamar(exToken, 'ver_resumo_semana')
  const naSemana = (semanaEsp.dados?.resultado?.esperas_abertas || []).find((a) => a.id === espAgId)
  confere('revisão mostra desde, cobrar_em e se já é hora', naSemana?.desde === desde && naSemana?.cobrar_em === desde && naSemana?.para_cobrar === true, semanaEsp)
  const acaoCobrar = await chamar(exToken, 'criar_avanco', { titulo: 'Ação com cobrança', tipo: 'acao', cobrar_em: emDias(3) })
  confere('cobrar_em só vale para espera', acaoCobrar.erro && /COBRAR_SEM_ESPERA/.test(acaoCobrar.texto || ''), acaoCobrar)
  const destrava = await chamar(exToken, 'mudar_situacao_avanco', { avanco_id: espAgId, situacao: 'pronta' })
  const listaDepois = await chamar(exToken, 'listar_avancos', { tipo: 'espera' })
  const depois = (listaDepois.dados?.resultado?.avancos || []).find((a) => a.id === espAgId)
  confere('sair da espera limpa as datas', !destrava.erro && depois?.esperando_desde === '' && depois?.cobrar_em === '', listaDepois)
  const voltaEsperar = await chamar(exToken, 'mudar_situacao_avanco', { avanco_id: espAgId, situacao: 'aguardando', motivo: 'Fornecedor', cobrar_em: emDias(10) })
  const listaVolta = await chamar(exToken, 'listar_avancos', { tipo: 'espera' })
  const volta2 = (listaVolta.dados?.resultado?.avancos || []).find((a) => a.id === espAgId)
  confere('voltar a esperar recomeça o desde e aceita cobrar_em', !voltaEsperar.erro && /^\d{4}-\d{2}-\d{2}$/.test(volta2?.esperando_desde || '') && volta2?.cobrar_em === emDias(10), listaVolta)

  // Sem "confirmar", o pedido espera a pessoa na Caixa do app.
  const menos = await http('POST', '/backend/v1/pegada/agentes/' + agEx.json?.agente?.id + '/escopos', { token: t, body: { escopos: TUDO.filter((x) => x !== 'confirmar') } })
  confere('dono muda o que o agente pode', menos.status === 200 && !menos.json?.agente?.escopos?.includes('confirmar'), menos)
  const v2 = await chamar(exToken, 'criar_vontade', { titulo: 'Vontade para excluir pelo app', contexto: 'vida' })
  const pede2 = await chamar(exToken, 'excluir', { elemento: 'vontade', id: v2.dados?.resultado?.vontade_id })
  const semPoder = await http('POST', '/backend/v1/pegada/propostas/' + pede2.dados?.proposta?.id + '/confirmar', { token: 'Bearer ' + exToken })
  confere('sem "confirmar", o agente não confirma o próprio pedido', semPoder.status === 403, semPoder)
  const donoConfirma = await http('POST', '/backend/v1/pegada/propostas/' + pede2.dados?.proposta?.id + '/confirmar', { token: t })
  confere('a pessoa confirma na Caixa e a exclusão acontece', donoConfirma.status === 200 && donoConfirma.json?.proposta?.status === 'confirmada', donoConfirma)
  await http('POST', '/backend/v1/pegada/agentes/' + agEx.json?.agente?.id + '/revogar', { token: t })
  }

  const revog = await http('POST', '/backend/v1/pegada/agentes/' + ag.json?.agente?.id + '/revogar', { token: t })
  confere('dono revoga o agente', revog.status === 200, revog)
  const aposRevog = await fetch(BASE + '/backend/v1/pegada/mcp/' + agToken, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 4, method: 'tools/list' }),
  })
  confere('token revogado deixa de funcionar', aposRevog.status === 401)

  // --- Isolamento entre donos ---
  const email2 = 'outro-' + Date.now() + '@pegada.teste'
  await http('POST', '/api/collections/users/records', {
    token: suToken,
    body: { email: email2, password: senha, passwordConfirm: senha, verified: true },
  })
  const login2 = await http('POST', '/api/collections/users/auth-with-password', { body: { identity: email2, password: senha } })
  const alheio = await http('POST', '/backend/v1/pegada/op/editar_resultado', {
    token: login2.json?.token,
    body: { resultado_id: resId, titulo: 'invadido' },
  })
  confere('outra pessoa não edita o resultado do dono', alheio.status >= 400, alheio)
  const leituraAlheia = await http('GET', '/api/collections/projects/records', { token: login2.json?.token })
  confere('outra pessoa não lê os registros do dono', leituraAlheia.status === 200 && (leituraAlheia.json?.items || []).length === 0, leituraAlheia)

  await compartilhado({ suToken })
  await contas({ t, suToken, donoId: login.json?.record?.id, login2 })

  console.log(`\n${total - falhas} de ${total} verificações passaram.`)
  process.exit(falhas ? 1 : 0)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
