// Sonda usada só pelo teste da imagem (scripts/teste-imagem-fusos.sh): diz que
// nome de fuso o PocketBase devolve para cada nome IANA pedido. Se a imagem
// não tiver a base de fusos, todos voltam como "UTC".
routerAdd('GET', '/sonda-fuso', (e) => {
  const nomes = ['America/Sao_Paulo', 'America/Manaus', 'Europe/Lisbon', 'UTC']
  const vistos = {}
  for (const n of nomes) vistos[n] = new Timezone(n).string()
  return e.json(200, vistos)
})
