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
