#!/usr/bin/env node
// Teste de uso pelas telas, como uma pessoa usaria o Pegada num navegador.
// Percorre todas as telas: cria, edita, conclui, desfaz, descarta e confere que
// cada coisa aparece onde deve. Usa Playwright com o Chrome.
//
// Uso:
//   PEGADA_URL=https://... PEGADA_TESTE_EMAIL=... PEGADA_TESTE_SENHA=... node scripts/teste-telas.mjs
// Opcional: PEGADA_TESTE_TELA=celular (padrão) ou computador; PEGADA_TESTE_FOTOS=pasta;
// PEGADA_TESTE_TEMA=claro faz o navegador dizer que o sistema está no claro (padrão: escuro).
// Use sempre uma conta só de teste: o roteiro grava registros nela.
import { mkdirSync } from 'node:fs'

const BASE = (process.env.PEGADA_URL || 'http://127.0.0.1:8090').replace(/\/$/, '')
const EMAIL = process.env.PEGADA_TESTE_EMAIL
const SENHA = process.env.PEGADA_TESTE_SENHA
const TELA = process.env.PEGADA_TESTE_TELA || 'celular'
const FOTOS = process.env.PEGADA_TESTE_FOTOS || ''
const TEMA = process.env.PEGADA_TESTE_TEMA || 'escuro'
const CHROME = process.env.PEGADA_TESTE_CHROME || undefined
if (!EMAIL || !SENHA) {
  console.error('Defina PEGADA_TESTE_EMAIL e PEGADA_TESTE_SENHA (conta só de teste).')
  process.exit(2)
}

let playwright
try {
  playwright = await import('playwright')
} catch {
  playwright = await import(process.env.PLAYWRIGHT_MODULE || '/opt/node-tools/node_modules/playwright/index.mjs')
}
const { chromium } = playwright

const marca = Date.now().toString(36).slice(-5)
const T = (s) => `${s} ${marca}`
const nomes = {
  proposito: T('Eu existo para cuidar de quem amo, para que todos cresçam com calma.'),
  resp: T('Saúde da família'),
  resp2: T('Casa em ordem'),
  vontade: T('Voltar a tocar violão'),
  resultadoDaVontade: T('Tocar uma música inteira de cor'),
  resultado: T('Corrida de 10 km concluída'),
  estrategia: T('Treinar 3 vezes por semana'),
  acao: T('Correr 3 km no parque'),
  estudo: T('Estudar planilhas de treino'),
  captura: T('Comprar tênis de corrida'),
  captura2: T('Ideia solta para descartar'),
  importada: T('Curso de milhas concluído'),
  lista: T('Mercado'),
  direto: T('Comprar meias de corrida'),
}

let falhas = 0
let total = 0
const erros = []
function confere(nome, cond, detalhe) {
  total++
  if (cond) console.log('  ok    ' + nome)
  else {
    falhas++
    console.log('  FALHA ' + nome + (detalhe ? ' → ' + String(detalhe).slice(0, 300) : ''))
  }
}
async function passo(nome, fn) {
  try {
    await fn()
  } catch (err) {
    total++
    falhas++
    console.log('  FALHA ' + nome + ' → ' + String(err.message || err).split('\n')[0].slice(0, 300))
    if (FOTOS) await page.screenshot({ path: `${FOTOS}/falha-${total}.png`, fullPage: true }).catch(() => {})
  }
}

const browser = await chromium.launch({ executablePath: CHROME, args: ['--no-sandbox'] })
const viewport = TELA === 'computador' ? { width: 1280, height: 900 } : { width: 390, height: 844 }
const page = await browser.newPage({ colorScheme: TEMA === 'claro' ? 'light' : 'dark', viewport, isMobile: TELA !== 'computador', hasTouch: TELA !== 'computador' })
page.setDefaultTimeout(15000)
page.on('pageerror', (e) => erros.push('erro na página: ' + e.message))
page.on('console', (m) => {
  if (m.type() === 'error' && !/Failed to load resource: the server responded with a status of 4\d\d/.test(m.text()))
    erros.push('console: ' + m.text())
})
if (FOTOS) mkdirSync(FOTOS, { recursive: true })

const dialogo = () => page.locator('[role=dialog]').last()
const texto = async (sel = 'body') => (await page.locator(sel).first().innerText()).replace(/\s+/g, ' ')
const ir = async (rota) => {
  await page.goto(BASE + rota)
  await page.waitForLoadState('networkidle').catch(() => {})
  await page.waitForTimeout(600)
}
const foto = async (nome) => {
  if (FOTOS) await page.screenshot({ path: `${FOTOS}/${nome}.png`, fullPage: true })
}
// Select do Radix: clica no gatilho e escolhe a opção pelo texto.
async function escolher(gatilho, opcao) {
  await gatilho.click()
  await page.getByRole('option', { name: opcao }).first().click()
  await page.waitForTimeout(200)
}
// Liga um interruptor (Switch) sem desligá-lo se já vier ligado.
async function ligar(sw) {
  if ((await sw.getAttribute('aria-checked')) !== 'true') await sw.click()
  await page.waitForTimeout(150)
}
// Novo avanço: o que não é uma das quatro decisões fica em "Mais detalhes".
async function maisDetalhes(d) {
  const b = d.getByRole('button', { name: /Mais detalhes/ }).first()
  if ((await b.getAttribute('aria-expanded')) !== 'true') await b.click()
  await page.waitForTimeout(200)
}
// Novo avanço: marca "Hoje" sem desmarcar se já vier marcado.
async function paraHoje(d) {
  const b = d.getByRole('group', { name: 'Quando' }).getByRole('button', { name: 'Hoje', exact: true })
  if ((await b.getAttribute('aria-pressed')) !== 'true') await b.click()
  await page.waitForTimeout(150)
}
const botao = (nome, raiz = page) => raiz.getByRole('button', { name: nome }).first()
const esperaSumir = async () => {
  await page.locator('[role=dialog]').first().waitFor({ state: 'detached', timeout: 8000 }).catch(() => {})
  await page.waitForTimeout(500)
}

console.log(`Pegada: teste de uso pelas telas em ${BASE} (${TELA}), marca ${marca}`)

// 1. Entrar
await passo('entrar', async () => {
  await ir('/')
  await page.fill('input[type=email]', EMAIL)
  await page.fill('input[type=password]', SENHA)
  await page.click('button[type=submit]')
  await page.getByRole('link', { name: 'Hoje' }).first().waitFor()
  confere('entrar com e-mail e senha', true)
})

// 2. Propósito
await passo('propósito', async () => {
  await ir('/mapa/proposito')
  await page.fill('#proposito', nomes.proposito)
  await botao('Salvar').click()
  await page.waitForTimeout(1200)
  await ir('/mapa')
  confere('propósito salvo aparece no Mapa', (await texto()).includes(nomes.proposito))
})

// Mapa: o campo "Adicionar" embaixo de cada item cria o filho do tipo certo.
const adicionarEm = async (raiz, em, { tipo, especie, prazo, texto: titulo, contexto }) => {
  const aberto = raiz.locator('form[data-adicionar-aberto]').filter({ has: page.getByLabel(new RegExp(` em ${em}$`)) })
  if (!(await aberto.count())) await raiz.getByRole('button', { name: `Adicionar em ${em}`, exact: true }).last().click()
  const form = raiz.locator('form[data-adicionar-aberto]').last()
  if (tipo) await form.getByRole('group', { name: 'O que adicionar' }).getByRole('button', { name: tipo, exact: true }).click()
  if (especie) await form.getByLabel('Tipo de avanço').selectOption({ label: especie })
  if (prazo) await form.getByLabel('Prazo do resultado').fill(prazo)
  if (contexto && (await form.getByRole('group', { name: 'Vida ou Trabalho' }).count()))
    await form.getByRole('group', { name: 'Vida ou Trabalho' }).getByRole('button', { name: contexto, exact: true }).click()
  await form.locator('input[type=text]').fill(titulo)
  await form.locator('input[type=text]').press('Enter')
  await raiz.getByText(titulo).first().waitFor()
  await page.waitForTimeout(400)
  return form
}
const arvore = () => page.locator('[data-mapa]')
const noDoMapa = (tipo, titulo) => arvore().locator(`[data-${tipo}]`).filter({ hasText: titulo }).last()
const ficha = () => page.locator('[data-ficha]')

// 3. Responsabilidades: nascem no ramo Responsabilidades do Mapa
await passo('responsabilidades', async () => {
  await ir('/mapa')
  const ramo = arvore().locator('[data-ramo="responsabilidades"]')
  for (const nome of [nomes.resp, nomes.resp2]) await adicionarEm(ramo, 'Responsabilidades', { texto: nome, contexto: 'vida' })
  const t = await texto('main')
  confere('criar duas responsabilidades sem sair do Mapa', t.includes(nomes.resp) && t.includes(nomes.resp2))
  await foto('mapa-responsabilidades')
})

// 3b. Vontade: nasce no ramo Vontades, ganha um resultado e pode ser arquivada
await passo('vontade', async () => {
  await ir('/mapa')
  await adicionarEm(arvore().locator('[data-ramo="vontades"]'), 'Vontades', { texto: nomes.vontade, contexto: 'vida' })
  confere('criar uma vontade sem sair do Mapa', (await noDoMapa('vontade', nomes.vontade).count()) === 1)
  await adicionarEm(noDoMapa('vontade', nomes.vontade), nomes.vontade, { prazo: '2027-06-30', texto: nomes.resultadoDaVontade })
  confere('criar resultado embaixo da vontade', (await noDoMapa('vontade', nomes.vontade).innerText()).includes(nomes.resultadoDaVontade))
  await noDoMapa('vontade', nomes.vontade).getByRole('link', { name: new RegExp(nomes.resultadoDaVontade) }).first().click()
  // O nome da vontade chega um instante depois da ficha: espera por ele.
  await ficha().locator('[data-zona="para-que"]').getByText(nomes.vontade).waitFor().catch(() => {})
  confere('ficha do resultado diz a vontade que ele realiza', (await ficha().locator('[data-zona="para-que"]').innerText()).includes(nomes.vontade))
  await botao('Concluir resultado', ficha()).click()
  await botao('Reativar', ficha()).waitFor()
  await ficha().locator('[data-zona="para-que"]').getByRole('link').first().click()
  await ficha().getByRole('heading', { name: nomes.vontade }).waitFor()
  confere('ficha da vontade lista o resultado dela', (await ficha().locator('[data-zona="como"]').innerText()).includes(nomes.resultadoDaVontade))
  await botao('Editar', ficha()).click()
  await dialogo().locator('#vontade-descricao').fill('Porque me faz bem.')
  await botao('Salvar', dialogo()).click()
  await esperaSumir()
  confere('editar a vontade', (await ficha().innerText()).includes('Porque me faz bem.'))
  await botao('Arquivar', ficha()).click()
  await botao('Reativar', ficha()).waitFor()
  confere('arquivar a vontade', true)
  await foto('ficha-vontade')
})

// 4. Resultado: nasce embaixo da responsabilidade que ele sustenta
await passo('resultado', async () => {
  await ir('/mapa')
  const form = await adicionarEm(noDoMapa('responsabilidade', nomes.resp), nomes.resp, { prazo: '2027-03-31', texto: nomes.resultado })
  confere('o campo do resultado já começa a frase', (await form.innerText()).includes('Até'))
  confere('criar resultado com prazo, embaixo da responsabilidade', (await noDoMapa('responsabilidade', nomes.resp).innerText()).includes(nomes.resultado))
})

let enderecoDoResultado = ''
const abrirResultado = async () => {
  if (enderecoDoResultado) await ir(enderecoDoResultado)
  else {
    await ir('/mapa')
    await arvore().getByRole('link', { name: new RegExp(nomes.resultado) }).first().click()
    await page.waitForURL(/\/mapa\/resultado\//)
    enderecoDoResultado = new URL(page.url()).pathname
  }
  await ficha().locator('[data-zona="item"]').waitFor()
  await page.waitForTimeout(500)
}

// 5. Ficha do resultado: três zonas, editar, estratégia, avanço, nota
await passo('editar resultado', async () => {
  await abrirResultado()
  const zonas = await ficha().locator('[data-zona]').evaluateAll((els) => els.map((e) => e.getAttribute('data-zona')).join(','))
  confere('a ficha tem três zonas: para quê, item e como', zonas === 'para-que,item,como', zonas)
  confere('a zona de cima diz a que o resultado serve', (await ficha().locator('[data-zona="para-que"]').innerText()).includes(nomes.resp))
  confere('a aba do navegador mostra o nome do item', (await page.title()) === `${nomes.resultado} · Pegada`, await page.title())
  await ficha().getByRole('button', { name: 'Editar', exact: true }).first().click()
  const d = dialogo()
  const prazo = await d.locator('input[id$=project-deadline]').inputValue()
  confere('ficha abre com o prazo gravado', prazo === '2027-03-31', prazo)
  await d.locator('input[id$=completion-condition]').fill('Termino a prova oficial em menos de 1 hora')
  await botao('Atualizar Resultado', d).click()
  await esperaSumir()
  confere('editar a ficha do resultado', (await texto('main')).includes('menos de 1 hora'))
})

await passo('estratégia', async () => {
  await abrirResultado()
  const form = await adicionarEm(ficha(), nomes.resultado, { tipo: 'Estratégia', texto: nomes.estrategia })
  confere('o campo da estratégia já começa a frase', (await form.innerText()).includes('Por meio de'))
  confere('criar estratégia na ficha do resultado', (await ficha().innerText()).includes(nomes.estrategia))
})

await passo('avanço embaixo da estratégia', async () => {
  await ir('/mapa')
  await adicionarEm(noDoMapa('estrategia', nomes.estrategia), nomes.estrategia, { texto: nomes.estudo })
  confere('criar avanço embaixo da estratégia, no Mapa', (await noDoMapa('estrategia', nomes.estrategia).innerText()).includes(nomes.estudo))
  await arvore().getByRole('button', { name: `Fazer hoje: ${nomes.estudo}` }).click()
  await arvore().getByRole('button', { name: `Tirar de Hoje: ${nomes.estudo}` }).waitFor()
  confere('o ponto ao lado do avanço escolhe para hoje', true)
})

// Os toques do Hoje, na linha do avanço: no Mapa e na ficha do resultado
await passo('toques rápidos no Mapa e na ficha', async () => {
  await ir('/mapa')
  const noMapa = arvore().locator('[data-avanco]').filter({ hasText: nomes.estudo }).last()
  await noMapa.getByRole('button', { name: `Toques rápidos: ${nomes.estudo}` }).click()
  const toques = await noMapa.locator('[data-toques-do-avanco]').innerText()
  confere(
    'a linha do avanço no Mapa abre os toques do Hoje',
    /Amanhã/.test(toques) && /Esperando/.test(toques) && /Depois/.test(toques) && /Repetir todo dia/.test(toques) && /Repetir toda semana/.test(toques),
    toques,
  )
  await noMapa.getByRole('button', { name: 'Amanhã', exact: true }).click()
  await arvore().getByRole('button', { name: `Fazer hoje: ${nomes.estudo}` }).waitFor()
  confere('Amanhã, no Mapa, tira o avanço de Hoje com um toque', /para \d/.test(await noMapa.innerText()), await noMapa.innerText())
  await foto('mapa-toques')
  await abrirResultado()
  const naFicha = ficha().locator('[data-avanco]').filter({ hasText: nomes.estudo }).last()
  await naFicha.getByRole('button', { name: `Toques rápidos: ${nomes.estudo}` }).click()
  await foto('ficha-toques')
  await naFicha.getByRole('button', { name: 'Esperando', exact: true }).click()
  await naFicha.getByLabel('De quem ou do quê você está esperando?').fill('a planilha do treinador')
  await botao('Marcar espera', naFicha).click()
  await naFicha.getByText('esperando a planilha do treinador').waitFor()
  confere('Esperando, na ficha, pede de quem e marca a espera', true)
  // Volta como estava, para o resto do roteiro: aberto e em Hoje.
  await naFicha.getByRole('button', { name: `Toques rápidos: ${nomes.estudo}` }).click()
  await naFicha.getByRole('button', { name: 'Chegou', exact: true }).click()
  await naFicha.getByText('esperando a planilha do treinador').waitFor({ state: 'detached' })
  confere('Chegou devolve o avanço a aberto', true)
  await ir('/mapa')
  await arvore().getByRole('button', { name: `Fazer hoje: ${nomes.estudo}` }).click()
  await arvore().getByRole('button', { name: `Tirar de Hoje: ${nomes.estudo}` }).waitFor()
})

await passo('nota no resultado', async () => {
  await abrirResultado()
  const rastro = ficha().locator('[data-rastro]')
  await rastro.getByLabel('Anotar no rastro').fill(T('Ideia: correr com o grupo de sábado'))
  await botao('Anotar', rastro).click()
  await rastro.locator('[data-rastro-entrada="anotacao"]').first().waitFor()
  confere('anotar uma ideia no rastro do resultado', (await rastro.innerText()).includes(T('Ideia: correr com o grupo de sábado')))
  await foto('ficha-resultado')
})

// 6. Hoje: o avanço nasce no Mapa, embaixo do resultado, e vai para hoje com um toque
await passo('novo avanço para hoje', async () => {
  await ir('/mapa')
  await adicionarEm(noDoMapa('resultado', nomes.resultado), nomes.resultado, { texto: nomes.acao })
  await arvore().getByRole('button', { name: `Fazer hoje: ${nomes.acao}` }).click()
  await arvore().getByRole('button', { name: `Tirar de Hoje: ${nomes.acao}` }).waitFor()
  await arvore().getByRole('link', { name: new RegExp(nomes.acao) }).first().click()
  await page.waitForURL(/\/mapa\/avanco\//)
  const fio = await ficha().locator('[data-zona="para-que"]').innerText()
  confere('a ficha do avanço mostra o fio em cima', fio.toLowerCase().includes(nomes.resultado.toLowerCase()), fio)
  const trilha = await ficha().locator('[data-trilha] a').count()
  confere('a trilha do avanço leva de volta ao degrau de cima', trilha >= 1)
  await ir('/')
  const t = await texto('main')
  confere('avanço criado aparece em Hoje', t.includes(nomes.acao), t.slice(0, 200))
  confere('o Estudo escolhido para hoje também aparece', t.includes(nomes.estudo))
  confere('Hoje mostra o porquê (o resultado) do avanço', t.includes(nomes.resultado))
  const topo = page.locator('[data-proposito-no-topo]')
  confere('o propósito fica no topo da tela, fora dos cartões', (await topo.innerText()).includes(nomes.proposito))
  confere('os cartões não repetem a frase inteira do porquê', !/Faço "/.test(t), t.slice(0, 200))
  await ir('/caixa')
  confere('o propósito também fica no topo da Caixa', (await topo.innerText()).includes(nomes.proposito))
  await ir('/')
  await foto('hoje')
})

// 6a. Mapa em árvore horizontal: só no computador, com os mesmos dados da lista
await passo('Mapa em árvore horizontal', async () => {
  await ir('/mapa')
  const troca = page.locator('[data-vista-do-mapa]')
  if (TELA !== 'computador') {
    confere('no celular o Mapa não oferece a árvore horizontal', (await troca.count()) === 0)
    return
  }
  await troca.getByRole('button', { name: 'Árvore' }).click()
  const arvoreH = page.locator('[data-arvore-horizontal]')
  await arvoreH.locator('[data-no="raiz"]').waitFor()
  confere('a árvore horizontal sai do Propósito e chega ao resultado', (await arvoreH.innerText()).includes(nomes.resultado))
  await troca.getByRole('button', { name: 'Lista' }).click()
  await arvore().locator('[data-ramo="vontades"]').waitFor()
  confere('a vista em lista volta com um toque', (await arvoreH.count()) === 0)
})

// 6b. Hoje em três passos: folha de escolha, três ações por linha e fechar o dia
await passo('Hoje: escolher, linha e fechar o dia', async () => {
  await ir('/')
  const tambem = page.locator('section[aria-label="Também hoje"]')
  await botao('Adicionar', tambem).click()
  const folha = page.locator('[data-folha-de-escolha]')
  await folha.getByRole('button', { name: `Tirar de Hoje: ${nomes.acao}` }).or(folha.getByText('Nenhum avanço aberto')).first().waitFor()
  const naFolha = await folha.locator('ul button').count()
  confere('a folha de escolha lista os avanços abertos, por resultado', naFolha >= 1 && (await folha.innerText()).toLowerCase().includes(nomes.resultado.toLowerCase()), await folha.innerText())
  confere('a folha de escolha conta os escolhidos', /escolhido/.test(await folha.locator('[data-escolhidos]').innerText()))
  await botao('Pronto', folha).click()
  await esperaSumir()
  const linha = tambem.locator('[data-linha-de-hoje]').first()
  await linha.getByRole('button', { name: /^Opções: / }).click()
  const acoes = await linha.locator('[data-acoes-da-linha]').innerText()
  confere('a linha aberta mostra as ações de um toque', /Amanhã/.test(acoes) && /Esperando/.test(acoes) && /Depois/.test(acoes) && /Repetir todo dia/.test(acoes) && /Abrir/.test(acoes), acoes)
  await linha.getByRole('button', { name: /^Opções: / }).click()
  await botao('Fechar o dia').click()
  const fechar = page.locator('[data-fechar-o-dia]')
  await fechar.locator('[data-sobra]').first().waitFor()
  const sobra = await fechar.locator('[data-sobra]').first().innerText()
  confere('fechar o dia pergunta: amanhã ou devolver ao Mapa', /Amanhã/.test(sobra) && /Devolver ao Mapa/.test(sobra), sobra)
  await foto('fechar-o-dia')
  await botao('Deixar como está', fechar).click()
  await esperaSumir()
  confere('Hoje não tem mais a seção Reavaliar', (await page.locator('#reavaliar').count()) === 0)
  await ir('/revisao')
  await page.locator('[data-o-que-reavaliar]').waitFor()
  confere('"O que reavaliar" mora na Revisão', true)
})

// Caixa: um item por vez. Traz a captura para a frente e devolve o cartão da vez.
const daVez = () => page.locator('[data-captura-da-vez]')
async function trazerParaAVez(nome) {
  await page.locator('[data-caixa]').waitFor()
  await page.waitForTimeout(600)
  const todas = page.locator('[data-fila-da-caixa]').getByRole('button', { name: 'Mostrar todas' })
  if (await todas.count()) await todas.click()
  const naFila = page.locator('[data-fila-da-caixa] button').filter({ hasText: nome })
  if (await naFila.count()) await naFila.first().click()
  await daVez().locator('div').first().getByText(nome).first().waitFor()
  return daVez().locator('div').first()
}
async function pendenteNaCaixa(nome) {
  await page.locator('[data-caixa]').waitFor()
  await page.waitForTimeout(800)
  return (await daVez().count()) > 0 && (await daVez().innerText()).includes(nome)
}
async function capturarNaCaixa(textoDaCaptura) {
  const caixa = page.locator('section[aria-label="Capturar"]')
  await caixa.locator('textarea').fill(textoDaCaptura)
  await botao('Capturar', caixa).click()
  await page.waitForTimeout(1200)
}

// 7. Capturas: capturar, transformar em avanço, descartar
await passo('capturar pelo botão do topo', async () => {
  await ir('/')
  await botao(/^Capturar/).click()
  await dialogo().locator('textarea').fill(nomes.captura)
  await dialogo().getByRole('button', { name: 'Capturar', exact: true }).click()
  await esperaSumir()
  await ir('/caixa')
  confere('captura do topo aparece em Capturas', (await texto('main')).includes(nomes.captura))
})

// 7a. Avanço direto: quem já sabe o que é cria sem passar pela Caixa
await passo('avanço direto pelo botão de capturar', async () => {
  await ir('/')
  await botao(/^Capturar/).click()
  await dialogo().locator('[data-trocar-modo]').click()
  await dialogo().locator('textarea').fill(nomes.direto)
  const opcoes = dialogo().locator('[data-avanco-direto]')
  await opcoes.getByRole('radio', { name: new RegExp(nomes.estrategia) }).first().click()
  await dialogo().getByRole('button', { name: 'Criar avanço', exact: true }).click()
  await esperaSumir()
  await ir('/mapa')
  const est = arvore().locator('[data-estrategia]').filter({ hasText: nomes.estrategia }).first()
  confere('avanço direto nasce embaixo da estratégia escolhida, sem passar pela Caixa', (await est.innerText()).includes(nomes.direto), await est.innerText())
  await ir('/caixa')
  confere('avanço direto não deixa captura na Caixa', !(await texto('main')).includes(nomes.direto))
})

await passo('capturar na tela de Capturas', async () => {
  await ir('/caixa')
  await capturarNaCaixa(nomes.captura2)
  confere('a Caixa mostra uma captura por vez, com as outras em "Depois"', (await daVez().locator('[data-fila-da-caixa] button').count()) >= 1)
  confere('captura da caixa de entrada aparece', (await texto('main')).includes(nomes.captura2))
  await foto('capturas')
})

// Hoje: o avanço está no cartão principal ou na lista "Também hoje".
async function concluirEmHoje(titulo) {
  await ir('/')
  const naLista = page.getByRole('button', { name: `Concluir: ${titulo}` })
  if (await naLista.count()) await naLista.first().click()
  else {
    const principal = page.locator('section[aria-label="Avanço principal"]')
    if (!(await principal.innerText()).includes(titulo)) throw new Error('avanço não está em Hoje: ' + titulo)
    await principal.getByRole('button', { name: 'Concluir', exact: true }).click()
  }
  await page.waitForTimeout(1500)
}
const item = (nome) => page.getByRole('menuitem', { name: nome }).first()

// 8. Processar capturas: uma vira avanço, a outra é descartada e depois volta
await passo('processar captura em avanço', async () => {
  await ir('/caixa')
  const linha = await trazerParaAVez(nomes.captura)
  await botao('Decidir', linha).click()
  await item(/^Ação$/).click()
  await page.waitForTimeout(1500)
  await ir('/mapa')
  confere('captura processada vira avanço livre, no Mapa', (await arvore().locator('[data-ramo="livres"]').innerText()).includes(nomes.captura))
  await ir('/caixa')
  const decididas = page.locator('[data-ja-decididas]')
  await decididas.getByRole('button', { name: /Já decididas/ }).click()
  await page.waitForTimeout(800)
  const lista = await decididas.innerText()
  confere('"Já decididas" mostra o que virou avanço e segue aberto', lista.includes(nomes.captura), lista.slice(0, 200))
  confere('"Já decididas" não mostra descartadas nem concluídas', !/Descartada/.test(lista))
})

await passo('descartar captura', async () => {
  await ir('/caixa')
  const linha = await trazerParaAVez(nomes.captura2)
  await botao('Decidir', linha).click()
  await item('Descartar').click()
  await page.waitForTimeout(1500)
  await ir('/caixa')
  confere('captura descartada sai das pendentes', !(await pendenteNaCaixa(nomes.captura2)))
})

// 9. Atividade: o histórico mostra o que foi feito e desfaz o último passo
await passo('atividade e desfazer', async () => {
  await ir('/historico')
  const t = await texto('main')
  confere('Atividade registra o que foi feito', /captura/i.test(t), t.slice(0, 200))
  await page.locator('main li[data-linha="evento"]').first().getByRole('button', { name: 'Desfazer', exact: true }).click()
  await page.waitForTimeout(1500)
  await ir('/caixa')
  confere('Desfazer devolve a captura descartada', await pendenteNaCaixa(nomes.captura2))
})

// 9a. Captura vinda de outro app: a Caixa mostra o texto limpo, e o resultado
// nasce em Depois já com o título sem a origem.
await passo('captura importada vira item limpo', async () => {
  await ir('/caixa')
  await capturarNaCaixa(`[Todoist · projeto Objetivo] ${nomes.importada}\nPrioridade Todoist: p4`)
  await trazerParaAVez(nomes.importada)
  const titulo = (await daVez().locator('[data-titulo-da-captura]').innerText()).trim()
  confere('a captura da vez mostra o título sem a origem entre colchetes', titulo === nomes.importada, titulo)
  confere('a origem aparece em uma linha à parte', (await daVez().locator('[data-origem-da-captura]').innerText()).includes('Todoist · projeto Objetivo'))
  confere('o resto do texto aparece embaixo do título', (await daVez().locator('[data-resto-da-captura]').innerText()).includes('Prioridade Todoist: p4'))
  await foto('captura-importada')
  await botao('Decidir', daVez()).click()
  await item('Resultado, para Depois').click()
  await page.waitForTimeout(1500)
  await ir('/mapa')
  for (const b of await arvore().getByRole('button', { name: /^Depois · / }).all())
    if ((await b.getAttribute('aria-expanded')) !== 'true') await b.click()
  await page.waitForTimeout(400)
  const mapa = await texto('[data-mapa]')
  confere('o resultado nasce no Mapa com o título limpo', mapa.includes(nomes.importada) && !mapa.includes('[Todoist'), mapa.slice(0, 300))
  await noDoMapa('resultado', nomes.importada).getByRole('link').first().click()
  await ficha().waitFor()
  await page.waitForTimeout(800)
  const fichaTexto = await texto('[data-ficha]')
  confere('o resultado vai direto para Depois', /depois/i.test(fichaTexto), fichaTexto.slice(0, 300))
  confere('a origem e o resto ficam na nota do resultado', fichaTexto.includes('Veio de: Todoist · projeto Objetivo') && fichaTexto.includes('Prioridade Todoist: p4'), fichaTexto.slice(0, 600))
  await foto('resultado-da-captura')
})

// 9b. Descartar por lista: com várias capturas da mesma origem, a captura da
// vez oferece descartar a lista inteira, e o Desfazer devolve todas.
await passo('descartar as capturas de uma lista', async () => {
  await ir('/caixa')
  const lista = `Lembretes · lista ${nomes.lista}`
  for (const item of ['Pão', 'Leite', 'Café']) await capturarNaCaixa(`[${lista}] ${item} ${marca}`)
  await capturarNaCaixa(`[Lembretes · lista Outra ${marca}] Fica na Caixa ${marca}`)
  await trazerParaAVez(`Leite ${marca}`)
  const oferta = daVez().locator('[data-descartar-a-lista]')
  confere('a captura da vez oferece descartar a lista dela, com a contagem', (await oferta.innerText()).includes('Descartar as 3 desta lista'), await oferta.innerText().catch(() => ''))
  await foto('descartar-a-lista')
  await botao(/Descartar as 3 desta lista/, oferta).click()
  await page.waitForTimeout(1500)
  await foto('lista-descartada')
  let caixa = await texto('[data-caixa]')
  confere('as 3 da lista saem da Caixa e a da outra lista fica', !caixa.includes(nomes.lista) && caixa.includes(`Fica na Caixa ${marca}`), caixa.slice(0, 300))
  await page.getByRole('button', { name: 'Desfazer' }).first().click()
  await page.waitForTimeout(1500)
  caixa = await texto('[data-caixa]')
  confere('Desfazer devolve as 3 para a Caixa', ['Pão', 'Leite', 'Café'].every((i) => caixa.includes(`${i} ${marca}`)), caixa.slice(0, 400))
  // Deixa a Caixa como estava para os passos seguintes.
  await trazerParaAVez(`Café ${marca}`)
  await botao(/Descartar as 3 desta lista/, daVez()).click()
  await page.waitForTimeout(1200)
  await trazerParaAVez(`Fica na Caixa ${marca}`)
  confere('com uma captura só da lista, a oferta não aparece', (await daVez().locator('[data-descartar-a-lista]').count()) === 0)
  await botao('Descartar', daVez()).click()
  await page.waitForTimeout(1000)
})

// 9c. Histórico: o que foi feito de uma vez ocupa uma linha, que abre.
await passo('Histórico: o lote em uma linha', async () => {
  await ir('/historico')
  const lote = page.locator('main li[data-linha="lote"]').first()
  const linha = (await lote.innerText().catch(() => '')).replace(/\s+/g, ' ')
  confere('o descarte da lista é uma linha só, com a contagem', linha.includes('Descartou 3 capturas'), linha.slice(0, 200))
  confere('a linha diz quem fez', linha.includes('Você'), linha.slice(0, 200))
  confere('fechada, a linha não mostra cada captura', !linha.includes(`Café ${marca}`), linha.slice(0, 300))
  confere('a linha oferece desfazer tudo', (await lote.getByRole('button', { name: 'Desfazer tudo' }).count()) === 1)
  await lote.getByRole('button', { expanded: false }).click()
  await page.waitForTimeout(300)
  const aberta = (await lote.innerText()).replace(/\s+/g, ' ')
  confere('aberta, a linha mostra cada captura do lote', ['Pão', 'Leite', 'Café'].every((i) => aberta.includes(`${i} ${marca}`)), aberta.slice(0, 400))
  confere('cada item do lote tem o seu Desfazer', (await lote.getByRole('button', { name: 'Desfazer', exact: true }).count()) === 3)
  const seq = (await page.locator('main li[data-linha="sequencia"]').allInnerTexts()).join(' | ')
  confere('o mesmo gesto repetido em seguida também é uma linha', /Capturou \d+ itens/.test(seq), seq.slice(0, 300))
  await foto('historico-lote-aberto')
})

// 10. Concluir avanços: a Ação direto, o Estudo deixando rastro
await passo('concluir a Ação em Hoje', async () => {
  await concluirEmHoje(nomes.acao)
  const barra = page.locator('[data-o-que-ficou]')
  await barra.waitFor()
  confere('concluir é um toque; depois o app pergunta o que ficou e quanto levou', (await barra.innerText()).includes('O que ficou?') && (await barra.innerText()).includes('Levou quanto?'))
  await barra.locator('textarea').fill(T('Corri no parque'))
  await barra.getByRole('button', { name: '30 min' }).click()
  await botao('Guardar', barra).click()
  await barra.waitFor({ state: 'detached' })
  await ir('/mapa')
  const aberta = await arvore().getByRole('button', { name: `Concluir: ${nomes.acao}` }).count()
  await abrirResultado()
  confere('Ação concluída sai dos abertos e fica guardada na ficha do resultado', aberta === 0 && (await ficha().innerText()).includes(nomes.acao))
  const rastro = await ficha().locator('[data-rastro]').innerText()
  confere('o que ficou e o tempo sobem para o rastro do resultado', rastro.includes(T('Corri no parque')) && rastro.includes('levou 30 min'), rastro.slice(0, 300))
  await ir('/revisao')
  const tempo = page.locator('[data-tempo-da-semana]')
  await tempo.waitFor()
  confere('a Revisão soma o tempo pela lógica do método', (await tempo.innerText()).includes('30 min') && (await tempo.innerText()).includes(nomes.resultado), await tempo.innerText())
})

await passo('concluir o Estudo com rastro', async () => {
  await concluirEmHoje(nomes.estudo)
  const barra = page.locator('[data-o-que-ficou]')
  await barra.waitFor()
  await barra.locator('textarea').fill(T('Aprendi a montar a planilha'))
  await botao('Guardar', barra).click()
  await barra.waitFor({ state: 'detached' })
  await ir('/mapa')
  const aberto = await arvore().getByRole('button', { name: `Concluir: ${nomes.estudo}` }).count()
  confere('o segundo avanço conclui e sai dos abertos', aberto === 0)
})

// 10b. Método: a conclusão do Estudo vira nota no resultado; anexos leves; a escada
await passo('material de referência e escada', async () => {
  await abrirResultado()
  const refs = page.locator('[data-referencias="resultado"]')
  await ficha().locator('[data-rastro-entrada="avanco"]').first().waitFor()
  confere('o que ficou do estudo aparece no rastro do resultado', (await ficha().locator('[data-rastro]').innerText()).includes(T('Aprendi a montar a planilha')))
  await botao('Anexar', refs).click()
  await refs.getByRole('button', { name: 'Link', exact: true }).click()
  await refs.getByLabel('Título do anexo').fill(T('Planilha de treino'))
  await refs.getByLabel('Endereço do anexo').fill('exemplo.com/planilha')
  await botao('Guardar anexo', refs).click()
  await refs.getByText(T('Planilha de treino')).waitFor()
  confere('anexar um link ao resultado', (await refs.innerText()).includes('https://exemplo.com/planilha'))
  await ficha().locator('[data-zona="para-que"] a').click()
  await page.waitForURL(/\/mapa\/responsabilidade\//)
  await ficha().locator('[data-zona="item"]').getByText(nomes.resp).first().waitFor()
  confere('o "para quê" sobe do resultado para a responsabilidade', (await ficha().locator('[data-zona="item"]').innerText()).includes(nomes.resp))
})

// 10d. Navegação: toda tela acende um destino do menu, a aba diz onde se está,
// os endereços antigos levam ao lugar novo e a busca acha itens de qualquer tela.
await passo('navegação: onde estou', async () => {
  const aceso = async () =>
    (await page.locator('nav[aria-label="Principal"] [aria-current="page"]').allInnerTexts())
      .map((t) => t.replace(/[\d\s,]+para decidir/, '').trim().split('\n')[0])
      .filter(Boolean)[0]
  for (const [rota, destino, titulo] of [
    ['/', 'Hoje', 'Hoje'],
    ['/mapa', 'Mapa', 'Mapa'],
    ['/mapa/proposito', 'Mapa', 'Propósito'],
    ['/caixa', 'Caixa', 'Caixa'],
    ['/revisao', 'Revisão', 'Revisão'],
  ]) {
    await ir(rota)
    confere(`${rota} acende ${destino} no menu`, String(await aceso()).startsWith(destino), String(await aceso()))
    confere(`${rota} põe "${titulo}" na aba`, (await page.title()) === `${titulo} · Pegada`, await page.title())
  }
  await abrirResultado()
  confere('a ficha de um item acende Mapa no menu', String(await aceso()).startsWith('Mapa'), String(await aceso()))
  for (const antigo of ['/resultados', '/responsabilidades', '/avancos']) {
    await ir(antigo)
    confere(`o catálogo antigo ${antigo} leva ao Mapa`, new URL(page.url()).pathname === '/mapa', page.url())
  }
  await ir('/resultados?id=' + enderecoDoResultado.split('/').pop())
  confere('um link antigo de resultado abre a ficha dele', new URL(page.url()).pathname === enderecoDoResultado, page.url())
  await ir('/capturas')
  confere('o endereço antigo /capturas leva à Caixa', new URL(page.url()).pathname === '/caixa', page.url())
  await ir('/atividade')
  confere('o endereço antigo /atividade leva ao Histórico', new URL(page.url()).pathname === '/historico', page.url())
})

await passo('busca global', async () => {
  await ir('/')
  await page.getByRole('button', { name: 'Buscar ou capturar' }).first().click()
  const busca = dialogo()
  await busca.locator('input').fill(nomes.resultado)
  const achado = busca.getByRole('group', { name: 'Resultados' }).getByRole('option').filter({ hasText: nomes.resultado }).first()
  await achado.waitFor()
  confere('a busca acha o resultado pelo nome, a partir de Hoje', true)
  await achado.click()
  await page.waitForURL(/\/mapa\/resultado\//)
  confere('escolher na busca abre a ficha do resultado', true)
  const trilha = page.locator('[data-trilha]')
  await trilha.waitFor()
  confere('a ficha mostra a trilha do fio, com o Mapa acima', (await trilha.innerText()).includes('Mapa') || (await trilha.locator('a').count()) > 0)
})

// 10e. Barra de comando: o que é escrito e enviado vira captura na Caixa.
await passo('barra de comando: capturar', async () => {
  await ir('/')
  const dito = T('Pedido deixado pela barra')
  await page.getByRole('button', { name: 'Buscar ou capturar' }).first().click()
  const barra = dialogo()
  await barra.locator('input').fill(dito)
  const guardar = barra.locator('[data-capturar]')
  await guardar.waitFor()
  confere('a barra oferece guardar na Caixa o que foi escrito', (await guardar.innerText()).includes(dito))
  await barra.getByRole('button', { name: 'Guardar na Caixa' }).click()
  await barra.waitFor({ state: 'hidden' })
  await ir('/caixa')
  await page.getByText(dito).first().waitFor()
  confere('o que foi enviado pela barra está na Caixa', true)
})

// 11. Ficha do avanço: editar e cancelar o avanço livre que veio da captura
await passo('editar e cancelar avanço', async () => {
  await ir('/mapa')
  await arvore().locator('[data-ramo="livres"]').getByRole('link', { name: new RegExp(nomes.captura) }).first().click()
  await page.waitForURL(/\/mapa\/avanco\//)
  confere('avanço livre diz que é livre, sem tom de erro', /Avanço livre/.test(await ficha().locator('[data-zona="para-que"]').innerText()))
  await ficha().getByRole('button', { name: 'Mais comandos do avanço' }).click()
  await item(/Editar/).click()
  const d = dialogo()
  await d.locator('input[id$=action-title]').fill(nomes.captura + ' (editado)')
  await botao(/Atualizar|Salvar/, d).click()
  await esperaSumir()
  confere('editar o título de um avanço', (await ficha().innerText()).includes(nomes.captura + ' (editado)'))
  await ficha().getByRole('button', { name: 'Mais comandos do avanço' }).click()
  await item('Cancelar avanço').click()
  await page.waitForTimeout(1500)
  confere('cancelar um avanço', /Cancelad/i.test(await ficha().innerText()))
})

// 12. Resultado: pausar e reativar
await passo('pausar e reativar resultado', async () => {
  await abrirResultado()
  await botao('Pausar').click()
  await botao('Ativar').waitFor()
  confere('pausar o resultado', true)
  await botao('Ativar').click()
  await botao('Pausar').waitFor()
  confere('reativar o resultado', true)
})

// 13. Responsabilidade: arquivar e reativar
await passo('arquivar e reativar responsabilidade', async () => {
  await ir('/mapa')
  await arvore().getByRole('link', { name: new RegExp(nomes.resp2) }).first().click()
  await page.waitForURL(/\/mapa\/responsabilidade\//)
  await botao('Arquivar', ficha()).click()
  await botao('Arquivar', dialogo()).click()
  await botao('Reativar').waitFor()
  confere('arquivar a responsabilidade', true)
  await ir('/mapa')
  await arvore().getByRole('button', { name: 'Encerrados' }).click()
  await arvore().locator('[data-ramo="encerrados"]').getByText(nomes.resp2).waitFor()
  confere('o que foi arquivado fica guardado em Encerrados, no Mapa', true)
  await arvore().locator('[data-ramo="encerrados"]').getByRole('link', { name: new RegExp(nomes.resp2) }).click()
  await botao('Reativar', ficha()).click()
  await botao('Arquivar', ficha()).waitFor()
  confere('reativar a responsabilidade', true)
})

// 14. Mapa e Revisão
await passo('mapa e revisão', async () => {
  await ir('/mapa')
  const m = await arvore().innerText()
  confere('Mapa tem os três ramos sob o Propósito', /Vontades/i.test(m) && /Responsabilidades/i.test(m) && /Livres/i.test(m), m.slice(0, 200))
  const no = noDoMapa('responsabilidade', nomes.resp)
  const dentro = await no.innerText()
  confere('Mapa mostra a escada inteira: responsabilidade, resultado e estratégia', dentro.includes(nomes.resultado) && dentro.includes(nomes.estrategia), dentro.slice(0, 200))
  const fecha = no.getByRole('button', { name: `Recolher ${nomes.resp}`, exact: true })
  await fecha.click()
  confere('recolher um degrau esconde o que está embaixo dele', !(await no.innerText()).includes(nomes.resultado))
  await ir('/mapa')
  confere('o Mapa lembra o que ficou recolhido', !(await noDoMapa('responsabilidade', nomes.resp).innerText()).includes(nomes.resultado))
  await noDoMapa('responsabilidade', nomes.resp).getByRole('button', { name: `Abrir ${nomes.resp}`, exact: true }).click()
  if (TELA === 'computador') {
    await arvore().getByRole('link', { name: new RegExp(nomes.resultado) }).first().click()
    await ficha().locator('[data-zona="item"]').waitFor()
    confere('no computador, a ficha abre ao lado e o Mapa continua à vista', await arvore().isVisible())
  }
  await foto('mapa')
  await ir('/revisao')
  confere('Revisão abre', /Revis/i.test(await texto('main')))
  await foto('revisao')
})

// 14b. Revisão guiada: tela focada, um resultado por vez, decisão com Desfazer
await passo('revisão guiada', async () => {
  await ir('/revisao')
  await botao('Começar a revisão').click()
  const guia = page.locator('[data-revisao]')
  await guia.locator('[data-passo="O que andou"]').waitFor()
  const caixa = await guia.boundingBox()
  confere('Revisão guiada: tela focada, cobre o menu do aplicativo', caixa && caixa.width >= viewport.width - 1 && caixa.height >= viewport.height - 1, JSON.stringify(caixa))
  const espelho = await guia.innerText()
  confere('Revisão guiada: mostra o que foi concluído', espelho.includes(nomes.acao) && espelho.includes(nomes.resultado), espelho.slice(0, 200))
  await guia.getByRole('button', { name: 'Continuar', exact: true }).click()
  await guia.locator('[data-passo="Resultados"]').waitFor()
  let achou = false
  for (let n = 0; n < 10 && !achou; n++) {
    achou = (await guia.innerText()).includes(nomes.resultado)
    if (!achou) await guia.getByRole('button', { name: 'Próximo resultado', exact: true }).click()
    await page.waitForTimeout(300)
  }
  const cartaoResultado = await guia.innerText()
  confere('Revisão guiada: um resultado por vez, com a aposta atual', achou && cartaoResultado.includes(nomes.estrategia), cartaoResultado.slice(0, 200))
  await guia.getByRole('button', { name: 'Este resultado não vale mais' }).click()
  await guia.getByRole('button', { name: /^(Próximo resultado|Continuar)$/ }).click()
  await page.waitForTimeout(1500)
  await page.getByRole('button', { name: 'Desfazer' }).first().click()
  await page.waitForTimeout(1500)
  for (let n = 0; n < 10; n++) {
    const b = guia.getByRole('button', { name: /^(Próximo resultado|Continuar)$/ })
    if (await guia.locator('[data-passo="Fechamento"]').count()) break
    await b.click()
    await page.waitForTimeout(300)
  }
  confere('Revisão guiada: fecha na caixa de entrada', /captura/i.test(await guia.innerText()))
  await foto('revisao-guiada')
  await guia.getByRole('button', { name: 'Concluir revisão', exact: true }).click()
  await page.waitForTimeout(600)
  confere('Revisão guiada: concluir volta para o aplicativo', (await page.locator('[data-revisao]').count()) === 0)
  await abrirResultado()
  confere('Revisão guiada: Desfazer mantém o resultado ativo', (await botao('Pausar').count()) === 1)
})

// 14b2. Revisões trimestral e anual têm roteiro próprio
await passo('revisões trimestral e anual', async () => {
  await ir('/revisao')
  await page.getByRole('group', { name: 'Período' }).getByRole('button', { name: 'Trimestral' }).click()
  await botao('Começar a revisão').click()
  const guia = page.locator('[data-revisao]')
  await guia.locator('[data-passo="Resultados"]').waitFor()
  const tri = await guia.innerText()
  confere('Revisão trimestral começa pelo destino de cada resultado', /Alcancei, sigo ou abandono\?/.test(tri) && tri.includes('Volta para a lista de futuros'), tri.slice(0, 200))
  await guia.getByRole('button', { name: 'Sair da revisão e continuar depois' }).click()
  await page.getByRole('group', { name: 'Período' }).getByRole('button', { name: 'Anual' }).click()
  await botao('Começar a revisão').click()
  await guia.locator('[data-passo="Propósito"]').waitFor()
  const ano = await guia.innerText()
  confere('Revisão anual começa relendo o propósito e os dois testes', ano.includes(nomes.proposito) && /Teste do único/.test(ano), ano.slice(0, 200))
  await guia.getByRole('button', { name: 'Continuar', exact: true }).click()
  await guia.locator('[data-passo="Responsabilidades"]').waitFor()
  confere('Revisão anual revisa as responsabilidades', (await guia.innerText()).includes(nomes.resp))
  await guia.getByRole('button', { name: 'Sair da revisão e continuar depois' }).click()
})

// 14b. Excluir manda para a Lixeira; de lá, restaura ou apaga de vez
await passo('excluir e Lixeira', async () => {
  const vontadeX = T('Vontade para excluir')
  const resultadoX = T('Resultado que vai junto')
  await ir('/mapa')
  await adicionarEm(arvore().locator('[data-ramo="vontades"]'), 'Vontades', { texto: vontadeX, contexto: 'vida' })
  await adicionarEm(noDoMapa('vontade', vontadeX), vontadeX, { prazo: '2027-08-31', texto: resultadoX })
  await noDoMapa('vontade', vontadeX).getByRole('link', { name: new RegExp(vontadeX) }).first().click()
  await ficha().getByRole('heading', { name: vontadeX }).waitFor()
  const nomesDaTriade = await ficha().locator('[data-zona="item"] [data-triade] button').evaluateAll((bs) => bs.map((b) => b.getAttribute('aria-label')))
  confere('a ficha tem a tríade de ícones: editar, arquivar e excluir', nomesDaTriade.join(',') === 'Editar,Arquivar,Excluir', nomesDaTriade.join(','))
  await ficha().locator('[data-zona="item"]').getByRole('button', { name: 'Excluir', exact: true }).click()
  const aviso = page.locator('[data-confirmar-exclusao]')
  await aviso.locator('[data-vai-junto]').waitFor()
  confere('antes de excluir, o Pegada diz o que vai junto', /1 resultado/.test(await aviso.innerText()), await aviso.innerText())
  await botao('Mandar para a Lixeira', aviso).click()
  await page.waitForURL(/\/mapa$/)
  await page.waitForTimeout(800)
  confere('o excluído some do Mapa', !(await arvore().innerText()).includes(vontadeX))
  await ir('/lixeira')
  const lixeira = page.locator('[data-lixeira]')
  const item = lixeira.locator('[data-item-da-lixeira]').filter({ hasText: vontadeX })
  confere('a Lixeira guarda o excluído e diz o que foi junto', /com 1 resultado/.test(await item.innerText()), await lixeira.innerText())
  await item.getByRole('button', { name: new RegExp('^Restaurar') }).click()
  await item.waitFor({ state: 'detached' })
  await ir('/mapa')
  const voltou = await noDoMapa('vontade', vontadeX).innerText()
  confere('restaurar devolve o item com o que estava embaixo', voltou.includes(vontadeX) && voltou.includes(resultadoX), voltou.slice(0, 200))
  await noDoMapa('vontade', vontadeX).getByRole('link', { name: new RegExp(vontadeX) }).first().click()
  await ficha().locator('[data-zona="item"]').getByRole('button', { name: 'Excluir', exact: true }).click()
  await aviso.locator('[data-vai-junto]').waitFor()
  await botao('Mandar para a Lixeira', aviso).click()
  await page.waitForURL(/\/mapa$/)
  await ir('/lixeira')
  await item.getByRole('checkbox').check()
  await botao('Excluir de vez os marcados', lixeira).click()
  await botao('Excluir de vez', dialogo()).click()
  await item.waitFor({ state: 'detached' })
  confere('excluir de vez só o que foi marcado', true)
  await foto('lixeira')
})

// 15. Nenhuma tela pode ficar mais larga que o aparelho
await passo('largura das telas', async () => {
  const largas = []
  for (const rota of ['/', '/caixa', '/mapa', '/mapa/proposito', enderecoDoResultado || '/mapa', '/historico', '/lixeira', '/revisao', '/configuracoes']) {
    await ir(rota)
    const [sw, cw] = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth])
    if (sw > cw + 1) largas.push(`${rota} (${sw} em ${cw})`)
  }
  confere('nenhuma tela passa da largura do aparelho', largas.length === 0, largas.join(', '))
})

// 15b. Aparência: o tema segue o sistema, e a pessoa pode fixar escuro ou claro
await passo('aparência', async () => {
  await ir('/configuracoes')
  const escuroAgora = () => page.evaluate(() => document.documentElement.classList.contains('dark'))
  const opcao = (nome) => page.locator('[data-aparencia]').getByRole('radio', { name: nome })
  const doSistema = TEMA !== 'claro'
  confere('sem escolha, o tema segue o sistema', (await escuroAgora()) === doSistema && (await opcao('Automático').getAttribute('aria-checked')) === 'true')
  await opcao(doSistema ? 'Claro' : 'Escuro').click()
  confere('escolher o tema contrário ao do sistema troca na hora', (await escuroAgora()) === !doSistema)
  await foto('aparencia')
  await ir('/configuracoes')
  confere('a escolha continua depois de recarregar', (await escuroAgora()) === !doSistema)
  await page.emulateMedia({ colorScheme: doSistema ? 'light' : 'dark' })
  await page.emulateMedia({ colorScheme: doSistema ? 'dark' : 'light' })
  confere('tema fixo não muda quando o sistema muda', (await escuroAgora()) === !doSistema)
  await opcao('Automático').click()
  confere('voltar ao automático segue o sistema de novo', (await escuroAgora()) === doSistema)
  await page.emulateMedia({ colorScheme: doSistema ? 'light' : 'dark' })
  await page.waitForTimeout(200)
  confere('no automático, o app acompanha quando o sistema muda', (await escuroAgora()) === !doSistema)
  await page.emulateMedia({ colorScheme: doSistema ? 'dark' : 'light' })
  await page.waitForTimeout(200)
})

// 16. Fechar o fio: concluir o resultado, para a conta de teste não acumular ativos
await passo('concluir o resultado', async () => {
  await abrirResultado()
  await botao('Concluir resultado', ficha()).click()
  await botao('Reativar', ficha()).waitFor()
  await ir('/mapa')
  await arvore().getByRole('button', { name: 'Encerrados' }).click().catch(() => {})
  const guardado = arvore().locator('[data-ramo="encerrados"]').getByText(nomes.resultado)
  if (!(await guardado.count())) await arvore().getByRole('button', { name: 'Encerrados' }).click()
  await guardado.first().waitFor()
  confere('resultado concluído sai da escada e fica em Encerrados', true)
})

console.log(`\n${total - falhas} de ${total} verificações passaram.`)
if (erros.length) {
  console.log('\nErros de JavaScript nas telas:')
  for (const e of [...new Set(erros)].slice(0, 20)) console.log('  ' + e.slice(0, 300))
}
await browser.close()
process.exit(falhas || erros.length ? 1 : 0)
