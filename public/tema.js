// Pegada: aplica o tema antes de as telas aparecerem, para não piscar.
// A escolha da pessoa fica neste aparelho (localStorage "pegada-tema"):
// "auto" (padrão, segue o sistema), "escuro" ou "claro". A regra é a mesma de src/lib/tema.ts.
;(function () {
  try {
    var t = localStorage.getItem('pegada-tema')
    var escuro = t === 'escuro' || (t !== 'claro' && window.matchMedia('(prefers-color-scheme: dark)').matches)
    document.documentElement.classList.toggle('dark', escuro)
    var m = document.querySelector('meta[name="theme-color"]')
    if (m) m.setAttribute('content', escuro ? '#0A0C0F' : '#F4F5F2')
  } catch (e) {
    /* sem localStorage: fica o escuro do index.html */
  }
})()
