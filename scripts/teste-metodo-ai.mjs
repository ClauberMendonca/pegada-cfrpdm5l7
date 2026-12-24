// Testes das regras AI-first em TypeScript (pocketbase/src/metodo-ai.ts),
// rodando o mesmo .js gerado que o PocketBase carrega. Sem servidor.
//   pnpm build:servidor && pnpm test:servidor
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const ai = require('../pocketbase/hooks/lib/gerado/metodo-ai.js')

test('proveniência: pessoa nas telas fica com origem app', () => {
  const r = ai.lerProveniencia({}, 'pessoa')
  assert.deepEqual(r, {
    ok: true,
    valor: { origem: 'app', executado_por: '', motivo: '', sessao: '' },
  })
})

test('proveniência: agente que não diz fica sem origem', () => {
  const r = ai.lerProveniencia({}, 'agente')
  assert.equal(r.ok, true)
  assert.equal(r.valor.origem, '')
})

test('proveniência: lê, apara e corta motivo e sessão', () => {
  const r = ai.lerProveniencia(
    {
      _origem: 'pessoa_disse',
      _executado_por: 'juntos',
      _motivo: '  ela pediu  ',
      _sessao: 'x'.repeat(300),
    },
    'agente',
  )
  assert.equal(r.valor.origem, 'pessoa_disse')
  assert.equal(r.valor.executado_por, 'juntos')
  assert.equal(r.valor.motivo, 'ela pediu')
  assert.equal(r.valor.sessao.length, 200)
})

test('proveniência: recusa origem e executor fora da lista', () => {
  assert.equal(ai.lerProveniencia({ _origem: 'achismo' }, 'agente').codigo, 'ORIGEM_INVALIDA')
  assert.equal(ai.lerProveniencia({ _executado_por: 'robo' }, 'agente').codigo, 'EXECUTOR_INVALIDO')
})

test('datas: só aceita data civil real', () => {
  assert.equal(ai.ehData('2027-02-28'), true)
  assert.equal(ai.ehData('2027-02-30'), false)
  assert.equal(ai.ehData('28/02/2027'), false)
})

test('espera: entrar marca desde hoje e guarda cobrar_em', () => {
  const r = ai.datasDaEspera(
    { waiting_since: '', follow_up_on: '' },
    true,
    '2027-01-10',
    '2026-12-21',
  )
  assert.deepEqual(r.valor, { waiting_since: '2026-12-21', follow_up_on: '2027-01-10' })
})

test('espera: continuar mantém o desde e cobrar_em omitido não muda', () => {
  const r = ai.datasDaEspera(
    { waiting_since: '2026-12-01', follow_up_on: '2026-12-15' },
    true,
    undefined,
    '2026-12-21',
  )
  assert.deepEqual(r.valor, { waiting_since: '2026-12-01', follow_up_on: '2026-12-15' })
})

test('espera: vazio limpa cobrar_em; sair da espera limpa tudo', () => {
  const atual = { waiting_since: '2026-12-01', follow_up_on: '2026-12-15' }
  assert.equal(ai.datasDaEspera(atual, true, '', '2026-12-21').valor.follow_up_on, '')
  assert.deepEqual(ai.datasDaEspera(atual, false, '2027-01-01', '2026-12-21').valor, {
    waiting_since: '',
    follow_up_on: '',
  })
})

test('espera: recusa data inválida e cobrar antes do início', () => {
  const vazio = { waiting_since: '', follow_up_on: '' }
  assert.equal(ai.datasDaEspera(vazio, true, '2027-13-01', '2026-12-21').codigo, 'DATA_INVALIDA')
  assert.equal(
    ai.datasDaEspera(vazio, true, '2026-12-20', '2026-12-21').codigo,
    'COBRAR_ANTES_DA_ESPERA',
  )
})

test('espera para cobrar quando a data chega', () => {
  assert.equal(ai.esperaParaCobrar('2026-12-21', '2026-12-21'), true)
  assert.equal(ai.esperaParaCobrar('2026-12-22', '2026-12-21'), false)
  assert.equal(ai.esperaParaCobrar('', '2026-12-21'), false)
})

// --- Regras do Painel de execução (pocketbase/src/execucao.ts) ---
const ex = require('../pocketbase/hooks/lib/gerado/execucao.js')

test('execução: dias entre duas datas, atravessando mês e ano', () => {
  assert.equal(ex.diasEntre('2026-12-23', '2026-12-23'), 0)
  assert.equal(ex.diasEntre('2026-12-23', '2027-01-31'), 39)
  assert.equal(ex.diasEntre('2027-01-31', '2026-12-23'), -39)
})

test('execução: pontualidade compara o dia feito com o combinado', () => {
  assert.equal(ex.pontualidade('2026-12-20', '2026-12-22'), 'antes')
  assert.equal(ex.pontualidade('2026-12-22', '2026-12-22'), 'no_dia')
  assert.equal(ex.pontualidade('2026-12-23', '2026-12-22'), 'depois')
  assert.equal(ex.pontualidade('2026-12-23', ''), 'sem_data')
})

test('execução: estado do resultado pelo ritmo contra o prazo', () => {
  const base = { prazo: '2027-01-31', hoje: '2026-12-23', feitos: 2, abertos: 1, diasParado: 2 }
  assert.equal(ex.estadoDoResultado(base), 'no_ritmo')
  assert.equal(ex.estadoDoResultado({ ...base, diasParado: 15 }), 'parado')
  assert.equal(ex.estadoDoResultado({ ...base, feitos: 0, diasParado: null }), 'sem_inicio')
  assert.equal(ex.estadoDoResultado({ ...base, feitos: 0, abertos: 0, diasParado: null }), 'sem_avanco')
  assert.equal(ex.estadoDoResultado({ ...base, prazo: '2026-12-01' }), 'passou_do_prazo')
  assert.equal(ex.estadoDoResultado({ ...base, prazo: '' }), 'no_ritmo')
})

test('execução: responsabilidade em dia, esfriando ou sem cuidado', () => {
  assert.equal(ex.estadoDaResponsabilidade(0), 'em_dia')
  assert.equal(ex.estadoDaResponsabilidade(13), 'em_dia')
  assert.equal(ex.estadoDaResponsabilidade(14), 'esfriando')
  assert.equal(ex.estadoDaResponsabilidade(28), 'sem_cuidado')
  assert.equal(ex.estadoDaResponsabilidade(null), 'sem_cuidado')
})

test('execução: quadrinho da faixa de 12 semanas', () => {
  assert.equal(ex.semanaDaFaixa('2026-12-23', '2026-12-23'), 11)
  assert.equal(ex.semanaDaFaixa('2026-12-17', '2026-12-23'), 11)
  assert.equal(ex.semanaDaFaixa('2026-12-16', '2026-12-23'), 10)
  assert.equal(ex.semanaDaFaixa('2026-10-01', '2026-12-23'), 0)
  assert.equal(ex.semanaDaFaixa('2026-09-30', '2026-12-23'), -1)
  assert.equal(ex.semanaDaFaixa('2026-12-24', '2026-12-23'), -1)
})

test('execução: porcentagem sem divisão por zero', () => {
  assert.equal(ex.porCento(11, 14), 79)
  assert.equal(ex.porCento(0, 0), 0)
})

// --- Extrato de execução ---
test('extrato: mês, trimestre e ano civis com vizinhos para navegar', () => {
  assert.deepEqual(ex.periodoDoExtrato('mes', '2026-12-24'), {
    tipo: 'mes', de: '2026-12-01', ate: '2026-12-31', nome: 'dezembro de 2026', anterior: '2026-11-01', proximo: '2027-01-01',
  })
  assert.deepEqual(ex.periodoDoExtrato('trimestre', '2026-12-24'), {
    tipo: 'trimestre', de: '2026-10-01', ate: '2026-12-31', nome: '4º trimestre de 2026', anterior: '2026-07-01', proximo: '2027-01-01',
  })
  const ano = ex.periodoDoExtrato('ano', '2026-02-10')
  assert.equal(ano.de + ' ' + ano.ate + ' ' + ano.nome, '2026-01-01 2026-12-31 2026')
  assert.equal(ex.periodoDoExtrato('mes', '2028-02-29').ate, '2028-02-29')
  assert.equal(ex.periodoDoExtrato('qualquer', '2026-03-05').tipo, 'mes')
  assert.equal(ex.periodoDoExtrato('trimestre', '2027-01-15').anterior, '2026-10-01')
})

test('extrato: semanas corridas param em hoje e a regra de metade das semanas', () => {
  assert.equal(ex.semanasCorridas('2026-12-01', '2026-12-31', '2026-12-24'), 4)
  assert.equal(ex.semanasCorridas('2026-12-01', '2026-12-31', '2027-02-01'), 5)
  assert.equal(ex.semanasCorridas('2026-12-01', '2026-12-31', '2026-12-01'), 1)
  assert.equal(ex.semanasCorridas('2027-01-01', '2027-01-31', '2026-12-24'), 0)
  assert.equal(ex.cuidadaNoPeriodo(2, 4), true)
  assert.equal(ex.cuidadaNoPeriodo(1, 4), false)
  assert.equal(ex.cuidadaNoPeriodo(0, 0), false)
})

// --- Última etapa do Painel ---
test('distância: a semana começa na segunda', () => {
  assert.equal(ex.segundaDe('2026-12-24'), '2026-12-21')
  assert.equal(ex.segundaDe('2026-12-21'), '2026-12-21')
  assert.equal(ex.segundaDe('2026-12-27'), '2026-12-21')
  assert.equal(ex.segundaDe('2027-01-01'), '2026-12-28')
})

test('atenção: um ponto só, o mais sério primeiro', () => {
  const nada = { passou_do_prazo: [], prazo_sem_inicio: [], cobrancas_vencidas: [], passou_da_data: { total: 0, avancos: [] }, esquecidos: [] }
  assert.equal(ex.pontoDeAtencao(nada), null)
  const esq = { onde: { tipo: 'responsabilidade', id: 'r1', titulo: 'Casa' }, quantidade: 3, mais_velho_dias: 40 }
  const tudo = {
    passou_do_prazo: [{ id: 'a', numero: 4, titulo: 'Site no ar', dias: -3 }, { id: 'b', numero: 5, titulo: 'Loja', dias: -10 }],
    prazo_sem_inicio: [{ id: 'c', numero: 6, titulo: 'Gerente contratado', dias: 20 }],
    cobrancas_vencidas: [{ id: 'd', titulo: 'Orçamento', aguardando: 'Ana', dias: 2 }],
    passou_da_data: { total: 1, avancos: [{ id: 'e', titulo: 'Ligar', dias: 9 }] },
    esquecidos: [esq],
  }
  const p1 = ex.pontoDeAtencao(tudo)
  assert.equal(p1.tipo + ' ' + p1.id, 'passou_do_prazo b')
  assert.equal(p1.frase, 'O Resultado R5 "Loja" passou do prazo há 10 dias.')
  const p2 = ex.pontoDeAtencao({ ...tudo, passou_do_prazo: [] })
  assert.equal(p2.frase, 'O Resultado R6 "Gerente contratado" tem prazo em 20 dias e ainda não tem nenhum avanço feito.')
  assert.equal(ex.pontoDeAtencao({ ...nada, cobrancas_vencidas: tudo.cobrancas_vencidas }).tipo, 'cobranca_vencida')
  assert.equal(ex.pontoDeAtencao({ ...nada, passou_da_data: { total: 1, avancos: [{ id: 'e', titulo: 'Ligar', dias: 3 }] } }), null)
  assert.equal(ex.pontoDeAtencao({ ...nada, passou_da_data: tudo.passou_da_data }).tipo, 'passou_da_data')
  const p5 = ex.pontoDeAtencao({ ...nada, esquecidos: [esq] })
  assert.equal(p5.alvo + ' ' + p5.frase, 'responsabilidade Há 3 avanços sem data em "Casa", o mais antigo há 40 dias.')
})

// --- A pergunta da manhã (pocketbase/src/manha.ts) ---
const mn = require('../pocketbase/hooks/lib/gerado/manha.js')
const av = (id, titulo, mais = {}) => ({ id, numero: Number(id.slice(1)), titulo, ...mais })
const diaVazio = () => ({ data: '2026-12-31', principal: null, para_hoje: [], ficaram_de_antes: [], cobrar_hoje: [] })

test('manhã: sem principal, oferece o próximo passo de cada Resultado e depois o que já está em hoje', () => {
  const p = mn.perguntaDaManha(
    {
      ...diaVazio(),
      para_hoje: [av('a2', 'Ligar para o banco'), av('a5', 'Pagar a conta'), av('a6', 'Regar as plantas')],
      candidatos_a_principal: [
        { resultado: 'Correr 10 km', avanco: av('a1', 'Treinar 5 km') },
        { resultado: 'Sem avanço aberto', avanco: null },
        { resultado: 'Casa em ordem', avanco: av('a2', 'Ligar para o banco') },
      ],
    },
    null,
  )
  assert.equal(p.sobre, 'principal')
  assert.deepEqual(p.opcoes.map((o) => o.numero), [1, 2, 3, 4])
  assert.equal(p.opcoes[0].rotulo, 'AV1 "Treinar 5 km", para "Correr 10 km"')
  assert.deepEqual(p.opcoes[0].faca, [{ operacao: 'definir_avanco_principal', entrada: { avanco_id: 'a1' } }])
  assert.equal(p.opcoes[2].rotulo, 'AV5 "Pagar a conta"') // a2 não se repete
  assert.equal(p.opcoes[3].rotulo, 'Outro')
  assert.ok(p.opcoes[3].pergunte)
  assert.deepEqual(p.outras, [])
})

test('manhã: uma pergunta por vez, na ordem, e "pular" traz a seguinte', () => {
  const dia = {
    ...diaVazio(),
    principal: av('a1', 'Treinar 5 km'),
    cobrar_hoje: [av('a3', 'Orçamento do telhado', { aguardando: 'o pedreiro' })],
    ficaram_de_antes: [av('a4', 'Revisar o contrato', { quando: '2026-12-29' })],
  }
  const atencao = { tipo: 'passou_do_prazo', id: 'r1', alvo: 'resultado', frase: 'O Resultado R1 "Correr 10 km" passou do prazo há 2 dias.' }
  const p = mn.perguntaDaManha(dia, atencao)
  assert.equal(p.sobre, 'cobrar')
  assert.match(p.texto, /AV3 "Orçamento do telhado" \(o pedreiro\)/)
  assert.deepEqual(p.outras, ['ficou_de_antes', 'atencao'])
  assert.deepEqual(p.opcoes[0].faca, [
    { operacao: 'mudar_situacao_avanco', entrada: { avanco_id: 'a3', situacao: 'aberto' } },
    { operacao: 'editar_avanco', entrada: { avanco_id: 'a3', quando: '2026-12-31' } },
  ])
  // "amanhã" atravessa o ano
  assert.equal(p.opcoes[1].faca[0].entrada.cobrar_em, '2027-01-01')
  const p2 = mn.perguntaDaManha(dia, atencao, ['cobrar'])
  assert.equal(p2.sobre, 'ficou_de_antes')
  assert.match(p2.texto, /ficou de 29\/12/)
  assert.deepEqual(p2.opcoes.map((o) => o.rotulo), ['Fica para hoje', 'Amanhã', 'Sem data (Depois)', 'Esperando'])
  assert.deepEqual(p2.opcoes[2].faca, [{ operacao: 'editar_avanco', entrada: { avanco_id: 'a4', quando: '' } }])
  const p3 = mn.perguntaDaManha(dia, atencao, ['cobrar', 'ficou_de_antes'])
  assert.equal(p3.sobre, 'atencao')
  assert.deepEqual(p3.opcoes.map((o) => o.rotulo), ['Sim, hoje', 'Hoje não'])
  assert.equal(mn.perguntaDaManha(dia, atencao, ['cobrar', 'ficou_de_antes', 'atencao']), null)
})

test('manhã: vários que ficaram viram uma pergunta, com até três e uma escolha para todos', () => {
  const dia = {
    ...diaVazio(),
    principal: av('a1', 'Treinar 5 km'),
    ficaram_de_antes: [av('a2', 'A'), av('a3', 'B'), av('a4', 'C'), av('a5', 'D')],
  }
  const p = mn.perguntaDaManha(dia, null)
  assert.match(p.texto, /\(e mais 1\)/)
  assert.equal(p.opcoes[1].rotulo, 'Todos para amanhã')
  assert.deepEqual(p.opcoes[1].faca.map((f) => f.entrada.avanco_id), ['a2', 'a3', 'a4'])
  assert.equal(p.opcoes[3].rotulo, 'Um de cada vez')
})

test('manhã: dia cheio pergunta o que sai; ponto de atenção já visto no dia não se repete', () => {
  const seis = [1, 2, 3, 4, 5, 6].map((n) => av('a' + n, 'Avanço ' + n))
  const p = mn.perguntaDaManha({ ...diaVazio(), principal: av('a9', 'P'), para_hoje: seis }, null)
  assert.equal(p.sobre, 'dia_cheio')
  assert.equal(p.opcoes[0].rotulo, 'AV6 "Avanço 6" vai para amanhã')
  assert.equal(p.opcoes[3].rotulo, 'Fica tudo como está')
  assert.deepEqual(p.opcoes[3].faca, [])
  const cinco = seis.slice(0, 5)
  assert.equal(mn.perguntaDaManha({ ...diaVazio(), principal: av('a9', 'P'), para_hoje: cinco }, null), null)
  const repetido = { tipo: 'passou_da_data', id: 'a4', alvo: 'avanco', frase: 'O avanço "X" passou da data há 9 dias.' }
  const dia = { ...diaVazio(), principal: av('a9', 'P'), ficaram_de_antes: [av('a4', 'X', { quando: '2026-12-22' })] }
  assert.equal(mn.perguntaDaManha(dia, repetido, ['ficou_de_antes']), null)
  const outro = mn.perguntaDaManha({ ...diaVazio(), principal: av('a9', 'P') }, repetido)
  assert.deepEqual(outro.opcoes[0].faca, [{ operacao: 'editar_avanco', entrada: { avanco_id: 'a4', quando: '2026-12-31' } }])
})

test('ligação: só a dedução do agente nasce como sugestão', () => {
  assert.deepEqual(ai.ligacaoSugerida('agente', undefined, true), { ok: true, valor: true })
  assert.equal(ai.ligacaoSugerida('agente', 'agente_deduziu', true).valor, true)
  assert.equal(ai.ligacaoSugerida('agente', 'pessoa_disse', true).valor, false)
  // nas telas quem liga é a pessoa; avanço livre não tem o que confirmar
  assert.equal(ai.ligacaoSugerida('pessoa', undefined, true).valor, false)
  assert.equal(ai.ligacaoSugerida('agente', undefined, false).valor, false)
  assert.equal(ai.ligacaoSugerida('agente', 'talvez', true).codigo, 'LIGACAO_INVALIDA')
})

// --- Captura limpa (pocketbase/src/captura.ts) ---
const cp = require('../pocketbase/hooks/lib/gerado/captura.js')

test('captura limpa: tira a origem do título e leva o resto para a nota', () => {
  const r = cp.limparCaptura('[Todoist · projeto Objetivo] Licença ANVISA [Ricardo]\nDescrição: Tirar o licenciamento.\nPrioridade Todoist: p1')
  assert.equal(r.origem, 'Todoist · projeto Objetivo')
  assert.equal(r.titulo, 'Licença ANVISA [Ricardo]')
  assert.equal(r.nota, 'Descrição: Tirar o licenciamento.\nPrioridade Todoist: p1\n\nVeio de: Todoist · projeto Objetivo')
})

test('captura limpa: só origem e título deixa na nota de onde veio', () => {
  const r = cp.limparCaptura('[Lembretes iPhone · lista Pessoal] Curso Pandeiro')
  assert.equal(r.titulo, 'Curso Pandeiro')
  assert.equal(r.nota, 'Veio de: Lembretes iPhone · lista Pessoal')
})

test('captura limpa: o que a pessoa escreveu direto não ganha nota', () => {
  assert.deepEqual(cp.limparCaptura('Comprar tênis de corrida'), {
    origem: '',
    titulo: 'Comprar tênis de corrida',
    resto: '',
    nota: '',
  })
})

test('captura limpa: várias linhas sem origem viram título e nota', () => {
  const r = cp.limparCaptura('\nLigar para o contador\n\nPerguntar do imposto\ne do prazo\n')
  assert.equal(r.titulo, 'Ligar para o contador')
  assert.equal(r.nota, 'Perguntar do imposto\ne do prazo')
})

test('captura limpa: caixa de lista e colchete sem texto depois não são origem', () => {
  assert.equal(cp.limparCaptura('[x] Pagar a conta').titulo, '[x] Pagar a conta')
  assert.equal(cp.limparCaptura('[Só colchetes]').titulo, '[Só colchetes]')
  assert.equal(cp.limparCaptura('[Só colchetes]').origem, '')
})

test('captura limpa: primeira linha longa é cortada no título e fica inteira na nota', () => {
  const longa = 'a'.repeat(260)
  const r = cp.limparCaptura('[App · Lista] ' + longa)
  assert.equal(r.titulo.length, 200)
  assert.ok(r.titulo.endsWith('…'))
  assert.ok(r.nota.startsWith(longa))
})

test('captura limpa: a nota respeita o limite e não perde a origem', () => {
  const r = cp.limparCaptura('[App · Lista] Título\n' + 'b'.repeat(4000), 3000)
  assert.ok(r.nota.length <= 3000)
  assert.ok(r.nota.endsWith('Veio de: App · Lista'))
})

// --- Histórico em linhas (pocketbase/src/historico.ts) ---
const hs = require('../pocketbase/hooks/lib/gerado/historico.js')

/** Um evento como ver_historico devolve; "seg" é quantos segundos antes do mais recente. */
const evento = (id, operacao, seg, extra = {}) => ({
  id,
  quem: 'pessoa',
  agente_id: null,
  operacao,
  resumo: operacao + ' ' + id,
  lote: null,
  proposta_id: null,
  desfaz: null,
  desfeito_em: null,
  quando: new Date(Date.UTC(2026, 11, 23, 14, 30, 0) - seg * 1000).toISOString().replace('T', ' '),
  origem: null,
  executado_por: null,
  motivo: null,
  sessao: null,
  ...extra,
})

test('histórico: um lote vira uma linha, mesmo com outra coisa no meio', () => {
  const doAgente = { quem: 'agente', agente_id: 'ag1', lote: 'L1', origem: 'importado', motivo: 'trazer do Todoist', sessao: 'Importar' }
  const linhas = hs.emLinhas([
    evento('a', 'capturar', 0, doAgente),
    evento('x', 'concluir_avanco', 1),
    evento('b', 'capturar', 2, doAgente),
    evento('c', 'capturar', 3, { ...doAgente, desfeito_em: '2026-12-23 15:00:00.000Z' }),
  ])
  assert.equal(linhas.length, 2)
  assert.equal(linhas[0].tipo, 'lote')
  assert.equal(linhas[0].lote, 'L1')
  assert.equal(linhas[0].resumo, 'Capturou 3 itens')
  assert.equal(linhas[0].quantos, 3)
  assert.equal(linhas[0].desfeitos, 1)
  assert.equal(linhas[0].quem, 'agente')
  assert.equal(linhas[0].motivo, 'trazer do Todoist')
  assert.equal(linhas[0].origem, 'importado')
  assert.equal(linhas[0].sessao, 'Importar')
  assert.deepEqual(linhas[0].eventos.map((e) => e.id), ['a', 'b', 'c'])
  assert.equal(linhas[0].de, linhas[0].eventos[2].quando)
  assert.equal(linhas[0].ate, linhas[0].eventos[0].quando)
  assert.equal(linhas[1].tipo, 'evento')
  assert.equal(linhas[1].resumo, 'concluir_avanco x')
})

test('histórico: lote misturado conta cada gesto, e motivos diferentes não viram um só', () => {
  const l = (id, op, seg, motivo) => evento(id, op, seg, { lote: 'L2', motivo })
  const linhas = hs.emLinhas([
    l('1', 'concluir_avanco', 0, 'feito ontem'),
    l('2', 'criar_avanco', 1, 'registro'),
    l('3', 'criar_avanco', 2, 'registro'),
  ])
  assert.equal(linhas.length, 1)
  assert.equal(linhas[0].resumo, '3 mudanças: criou 2 avanços e concluiu 1 avanço')
  assert.equal(linhas[0].motivo, null)
  assert.equal(linhas[0].motivos, 2)
})

test('histórico: o mesmo gesto repetido em seguida vira uma linha; dois não', () => {
  const linhas = hs.emLinhas([
    evento('d1', 'descartar_captura', 0),
    evento('d2', 'descartar_captura', 20),
    evento('d3', 'descartar_captura', 45),
    evento('d4', 'descartar_captura', 160),
    evento('e1', 'editar_avanco', 170),
    evento('e2', 'editar_avanco', 180),
  ])
  assert.deepEqual(linhas.map((l) => [l.tipo, l.quantos]), [['sequencia', 4], ['evento', 1], ['evento', 1]])
  assert.equal(linhas[0].resumo, 'Descartou 4 capturas')
  assert.equal(linhas[0].lote, null)
})

test('histórico: pausa longa, outra mão ou outra conversa quebram a sequência', () => {
  const pausa = hs.emLinhas([
    evento('a', 'descartar_captura', 0),
    evento('b', 'descartar_captura', 10),
    evento('c', 'descartar_captura', 10 + hs.INTERVALO_DA_SEQUENCIA_MS / 1000 + 1),
  ])
  assert.equal(pausa.length, 3)
  const maos = hs.emLinhas([
    evento('a', 'criar_avanco', 0, { quem: 'agente', agente_id: 'ag1', sessao: 'A' }),
    evento('b', 'criar_avanco', 5, { quem: 'agente', agente_id: 'ag1', sessao: 'A' }),
    evento('c', 'criar_avanco', 10, { quem: 'agente', agente_id: 'ag1', sessao: 'B' }),
    evento('d', 'criar_avanco', 15),
  ])
  assert.equal(maos.length, 4)
})

test('histórico: gesto sem frase própria usa o título da operação', () => {
  const linhas = hs.emLinhas(
    [0, 1, 2].map((i) => evento('n' + i, 'operacao_nova', i)),
    { operacao_nova: 'Operação nova' },
  )
  assert.equal(linhas[0].resumo, 'Operação nova, 3 vezes')
  assert.deepEqual(hs.emLinhas([]), [])
})

// --- Sinais de atrito (pocketbase/src/atrito.ts) ---
const at = require('../pocketbase/hooks/lib/gerado/atrito.js')

/** Um evento como o Histórico guarda; "seg" é quantos segundos depois do começo. */
const gesto = (id, operacao, seg, extra = {}) => ({
  id,
  quem: 'pessoa',
  agente_id: null,
  operacao,
  lote: null,
  desfaz: null,
  quando: new Date(Date.UTC(2026, 11, 23, 14, 0, 0) + seg * 1000).toISOString().replace('T', ' '),
  mudancas: [],
  ...extra,
})
const TITULOS = { descartar_captura: 'Descartar captura', criar_avanco: 'Criar avanço', processar_captura: 'Processar captura' }

test('atrito: o mesmo gesto, um a um, vira sinal; em lote ou em poucas vezes, não', () => {
  const umAUm = Array.from({ length: 63 }, (_, i) => gesto('d' + i, 'descartar_captura', i * 9))
  const sinais = at.sinaisDeAtrito(umAUm.slice().reverse(), TITULOS)
  assert.equal(sinais.length, 1)
  assert.equal(sinais[0].tipo, 'um_a_um')
  assert.equal(sinais[0].area, 'app')
  assert.equal(sinais[0].quantos, 63)
  assert.equal(sinais[0].minutos, 9)
  assert.equal(sinais[0].frase, 'Você repetiu "Descartar captura" 63 vezes em seguida, uma a uma, em 9 min')
  const emLote = umAUm.map((e) => ({ ...e, lote: 'L1' }))
  assert.deepEqual(at.sinaisDeAtrito(emLote, TITULOS), [])
  assert.deepEqual(at.sinaisDeAtrito(umAUm.slice(0, at.MINIMO_DO_UM_A_UM - 1), TITULOS), [])
  const comPausa = [0, 1, 2, 3, 4].map((i) => gesto('p' + i, 'descartar_captura', i * (at.INTERVALO_DO_UM_A_UM_MS / 1000 + 1)))
  assert.deepEqual(at.sinaisDeAtrito(comPausa, TITULOS), [])
})

test('atrito: o agente que repete um a um é sinal do agente', () => {
  const doAgente = [0, 1, 2, 3, 4, 5].map((i) => gesto('a' + i, 'criar_avanco', i * 5, { quem: 'agente', agente_id: 'ag1' }))
  const [s] = at.sinaisDeAtrito(doAgente, TITULOS)
  assert.equal(s.area, 'agente')
  assert.equal(s.frase, 'O agente repetiu "Criar avanço" 6 vezes em seguida, uma a uma, em 1 min, sem usar o lote')
})

test('atrito: item editado logo depois de nascer conta como correção, uma vez por item', () => {
  const nasce = (id, seg) =>
    gesto('c' + id, 'processar_captura', seg, { quem: 'agente', agente_id: 'ag1', lote: 'L9', mudancas: [{ c: 'actions', id, k: 'create', before: {}, after: { title: '[Todoist] x' } }] })
  const edita = (ev, id, seg, after = { title: 'x' }) => gesto(ev, 'editar_avanco', seg, { mudancas: [{ c: 'actions', id, k: 'update', before: {}, after }] })
  const sinais = at.sinaisDeAtrito(
    [
      nasce('a1', 0),
      nasce('a2', 1),
      nasce('a3', 2),
      edita('e1', 'a1', 60),
      edita('e1b', 'a1', 70, { context: 'nota' }),
      edita('e2', 'a2', 400, { title: 'y', context: 'nota' }),
      // tarde demais: já não é correção
      edita('e3', 'a3', at.JANELA_DA_CORRECAO_MS / 1000 + 30),
      // concluir não é corrigir
      gesto('f1', 'concluir_avanco', 80, { mudancas: [{ c: 'actions', id: 'a3', k: 'update', before: {}, after: { status: 'feita' } }] }),
    ],
    TITULOS,
  )
  assert.equal(sinais.length, 1)
  assert.equal(sinais[0].tipo, 'corrigido_logo')
  assert.equal(sinais[0].area, 'agente')
  assert.equal(sinais[0].quantos, 2)
  assert.equal(sinais[0].operacao, 'processar_captura')
  assert.deepEqual(sinais[0].campos, ['title', 'context'])
  assert.equal(sinais[0].frase, '2 itens criados pelo agente com "Processar captura" foram editados por você em até 10 min')
})

test('atrito: o que foi desfeito; um lote desfeito conta uma vez, e um engano da pessoa não conta', () => {
  const doAgente = { quem: 'agente', agente_id: 'ag1', lote: 'L3' }
  const sinais = at.sinaisDeAtrito(
    [
      gesto('c1', 'criar_avanco', 0, doAgente),
      gesto('c2', 'criar_avanco', 1, doAgente),
      gesto('u1', 'desfazer', 30, { desfaz: 'c1' }),
      gesto('u2', 'desfazer', 31, { desfaz: 'c2' }),
      gesto('m1', 'descartar_captura', 40),
      gesto('u3', 'desfazer', 50, { desfaz: 'm1' }),
    ],
    TITULOS,
  )
  assert.equal(sinais.length, 1)
  assert.equal(sinais[0].tipo, 'desfeito')
  assert.equal(sinais[0].quantos, 1)
  assert.equal(sinais[0].area, 'agente')
  assert.equal(sinais[0].frase, '"Criar avanço", feita pelo agente, foi desfeita 1 vez')
})

test('atrito: ligação sugerida que a pessoa trocou, contra as que ela só confirmou', () => {
  const decide = (id, seg, after) => gesto('l' + id, 'ligar_avanco', seg, { mudancas: [{ c: 'actions', id, k: 'update', before: { link_suggested: true }, after: { link_suggested: false, ...after } }] })
  const sinais = at.sinaisDeAtrito([decide('1', 0, {}), decide('2', 500, { project_id: 'p2', strategy_id: '' }), decide('3', 1000, {})], TITULOS)
  assert.equal(sinais.length, 1)
  assert.equal(sinais[0].tipo, 'ligacao_trocada')
  assert.equal(sinais[0].quantos, 1)
  assert.equal(sinais[0].de_quantas, 3)
  assert.equal(sinais[0].frase, 'De 3 ligações sugeridas pelo agente, você trocou 1')
  assert.deepEqual(at.sinaisDeAtrito([decide('1', 0, {})], TITULOS), [])
  assert.deepEqual(at.sinaisDeAtrito([]), [])
})
