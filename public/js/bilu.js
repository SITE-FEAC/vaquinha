// Página da campanha Juntos pelo Bilu. Sem biblioteca externa.
(function () {
  'use strict'

  var URL_CAMPANHA = 'https://vaquinha.fundacaoassistencial.org/bilu/'
  var TEXTO_COMPARTILHAR = 'Juntos pelo Bilu: o gatinho Bilu precisa de uma cirurgia de urgência. Doe por Pix e compartilhe!'
  var ATUALIZAR_MS = 60000
  var INTERVALO_MINIMO_MS = 30000
  var PREFIXO_IMAGEM = 'data:image/png;base64,'
  var ROTULOS = { '15': 'R$ 15', '50': 'R$ 50', '100': 'R$ 100', livre: 'Outro valor' }
  var TEXTO_GERAR = 'Gerar QR Code Pix'
  var TEXTO_PREPARANDO = 'O Pix desta campanha está sendo preparado. Tente novamente em alguns minutos.'
  var TEXTO_SEM_REDE = 'Não foi possível carregar o Pix. Confira a sua internet e toque de novo em Gerar QR Code Pix.'
  var PRAZO_QRS_MS = 10000

  var moeda = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' })
  var $ = function (id) { return document.getElementById(id) }

  var escolhido = null
  var qrs = null // null = ainda não carregou (ou a carga falhou); lista = recebida
  var carregandoQrs = null // promessa da carga em curso
  var ultimaCarga = 0

  function numero(v) { return typeof v === 'number' && isFinite(v) ? v : null }
  function dataBR(s) {
    if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return ''
    var p = s.split('-')
    return p[2] + '/' + p[1] + '/' + p[0]
  }

  // Barra e lista. Antes da primeira resposta boa os números ficam em "…" (nunca zero inventado).
  function mostrarResumo(r) {
    var arrecadado = numero(r && r.arrecadadoLiquido)
    var meta = numero(r && r.meta)
    var faltam = numero(r && r.faltam)
    var pct = numero(r && r.porcentagem)
    var apoiadores = numero(r && r.apoiadores)
    if (arrecadado === null || meta === null || faltam === null || pct === null || apoiadores === null) throw new Error('resumo inválido')
    $('valor-arrecadado').textContent = moeda.format(arrecadado)
    $('meta-texto').textContent = 'arrecadados de ' + moeda.format(meta)
    $('faltam').textContent = moeda.format(faltam)
    $('porcentagem').textContent = String(pct).replace('.', ',') + '%'
    $('apoiadores').textContent = String(apoiadores)
    $('barra-cheia').style.width = Math.max(0, Math.min(100, pct)) + '%'
    document.querySelector('.barra').setAttribute('aria-valuenow', String(pct))

    var lista = $('lista-doacoes')
    lista.textContent = ''
    var itens = Array.isArray(r.lista) ? r.lista : []
    itens.forEach(function (d) {
      var valor = numero(d && d.valor)
      if (valor === null) return
      var li = document.createElement('li')
      var esq = document.createElement('div')
      var quem = document.createElement('div')
      quem.className = 'quem'
      quem.textContent = 'Anônimo'
      var quando = document.createElement('div')
      quando.className = 'quando'
      quando.textContent = dataBR(d.data)
      esq.appendChild(quem)
      esq.appendChild(quando)
      var quanto = document.createElement('div')
      quanto.className = 'quanto'
      quanto.textContent = moeda.format(valor)
      li.appendChild(esq)
      li.appendChild(quanto)
      lista.appendChild(li)
    })
    $('lista-vazia').hidden = lista.children.length > 0
    var agora = new Date()
    $('estado-barra').textContent = 'Atualizado às ' + String(agora.getHours()).padStart(2, '0') + ':' + String(agora.getMinutes()).padStart(2, '0') + '. Doações por Pix aparecem em alguns minutos.'
  }

  function carregarResumo() {
    ultimaCarga = Date.now()
    fetch('/api/resumo?c=bilu', { headers: { Accept: 'application/json' } })
      .then(function (resp) { if (!resp.ok) throw new Error('status ' + resp.status); return resp.json() })
      .then(mostrarResumo)
      .catch(function () {
        // Mantém os últimos números mostrados (ou "…" se nunca carregou).
        $('estado-barra').textContent = 'Não foi possível atualizar a arrecadação agora. Tente novamente em instantes.'
      })
  }

  // Resolve com a lista de QR, ou com null se a carga falhou (a próxima tentativa carrega de novo).
  function carregarQrs() {
    if (Array.isArray(qrs)) return Promise.resolve(qrs)
    if (carregandoQrs) return carregandoQrs
    var opcoes = { headers: { Accept: 'application/json' } }
    // Prazo para a rede pendurada não prender o botão (quando o navegador oferece AbortSignal.timeout).
    if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') opcoes.signal = AbortSignal.timeout(PRAZO_QRS_MS)
    carregandoQrs = fetch('/bilu/qrs.json', opcoes)
      .then(function (resp) { if (!resp.ok) throw new Error('status ' + resp.status); return resp.json() })
      .then(function (lista) {
        carregandoQrs = null
        qrs = Array.isArray(lista) ? lista : []
        return qrs
      }, function () {
        carregandoQrs = null
        return null
      })
    return carregandoQrs
  }

  // Escolha do valor
  function escolher(rotulo) {
    escolhido = rotulo
    var botoes = document.querySelectorAll('#botoes-valor .valor')
    for (var i = 0; i < botoes.length; i++) botoes[i].setAttribute('aria-pressed', botoes[i].getAttribute('data-rotulo') === rotulo ? 'true' : 'false')
    $('aviso-valor').textContent = ''
  }

  function textoValor(rotulo) {
    return rotulo === 'livre' ? 'Outro valor: você escolhe no aplicativo do banco' : 'Valor: ' + ROTULOS[rotulo]
  }

  function mostrarErroPix(texto) {
    var e = $('pix-indisponivel')
    e.textContent = texto
    e.hidden = false
  }

  function abrirJanela() {
    if (!escolhido) {
      $('aviso-valor').textContent = 'Escolha um valor acima para contribuir.'
      var primeiro = document.querySelector('#botoes-valor .valor')
      if (primeiro) primeiro.focus()
      return
    }
    $('valor-escolhido').textContent = textoValor(escolhido)
    $('passo-escolha').hidden = false
    $('passo-pix').hidden = true
    $('pix-indisponivel').hidden = true
    $('pix-aviso').textContent = ''
    $('gerar-qr').disabled = false
    $('gerar-qr').textContent = TEXTO_GERAR
    var j = $('janela-doacao')
    if (typeof j.showModal === 'function') j.showModal()
    else j.setAttribute('open', '')
  }

  function fecharJanela() {
    var j = $('janela-doacao')
    if (typeof j.close === 'function') j.close()
    else j.removeAttribute('open')
  }

  function gerarQr() {
    var botao = $('gerar-qr')
    $('pix-indisponivel').hidden = true
    botao.disabled = true
    botao.textContent = 'Carregando o Pix…'
    carregarQrs().then(function (lista) {
      botao.disabled = false
      botao.textContent = TEXTO_GERAR
      // Janela fechada enquanto carregava: não mostra nada (ao reabrir começa do passo da escolha).
      if (!$('janela-doacao').hasAttribute('open') || $('passo-escolha').hidden) return
      if (lista === null) { mostrarErroPix(TEXTO_SEM_REDE); botao.focus(); return }
      var qr = null
      for (var i = 0; i < lista.length; i++) if (lista[i] && lista[i].rotulo === escolhido) qr = lista[i]
      if (!qr || typeof qr.payload !== 'string' || !qr.payload || typeof qr.imagem !== 'string' || qr.imagem.indexOf(PREFIXO_IMAGEM) !== 0) {
        mostrarErroPix(TEXTO_PREPARANDO)
        botao.focus()
        return
      }
      $('valor-pix').textContent = textoValor(escolhido)
      $('qr-imagem').src = qr.imagem
      $('copia-cola').value = qr.payload
      $('instrucao-livre').hidden = escolhido !== 'livre'
      $('passo-escolha').hidden = true
      $('passo-pix').hidden = false
      $('copiar-pix').focus()
    })
  }

  function selecionar(campo) {
    campo.focus()
    campo.select()
    try { campo.setSelectionRange(0, campo.value.length) } catch (e) { /* campo sem seleção programática */ }
  }

  // campo: a caixa visível com o texto (dentro da janela do Pix). Sem campo, usa uma caixa temporária.
  function copiar(texto, aviso, campo) {
    function ok() { $(aviso).textContent = 'Copiado!' }
    function falhou() {
      $(aviso).textContent = campo
        ? 'Não deu para copiar sozinho. O código ficou selecionado: toque nele, segure e escolha Copiar.'
        : 'Não deu para copiar sozinho. Copie o endereço na barra do navegador.'
    }
    function planoB() {
      var temporario = null
      try {
        var alvo = campo
        if (!alvo) {
          temporario = document.createElement('textarea')
          temporario.value = texto
          temporario.setAttribute('readonly', '')
          temporario.style.position = 'fixed'
          temporario.style.top = '0'
          temporario.style.opacity = '0'
          document.body.appendChild(temporario)
          alvo = temporario
        }
        selecionar(alvo)
        if (document.execCommand('copy')) ok()
        else falhou()
      } catch (e) {
        falhou()
      } finally {
        if (temporario && temporario.parentNode) temporario.parentNode.removeChild(temporario)
      }
    }
    $(aviso).textContent = ''
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(texto).then(ok, planoB)
      return
    }
    planoB()
  }

  function iniciar() {
    $('comp-whatsapp').href = 'https://wa.me/?text=' + encodeURIComponent(TEXTO_COMPARTILHAR + ' ' + URL_CAMPANHA)
    $('comp-facebook').href = 'https://www.facebook.com/sharer/sharer.php?u=' + encodeURIComponent(URL_CAMPANHA)
    $('comp-copiar').addEventListener('click', function () { copiar(URL_CAMPANHA, 'comp-aviso', null) })
    if (navigator.share) {
      var nativo = $('comp-nativo')
      nativo.hidden = false
      nativo.addEventListener('click', function () {
        navigator.share({ title: 'Juntos pelo Bilu', text: TEXTO_COMPARTILHAR, url: URL_CAMPANHA }).catch(function () {})
      })
    }

    var botoes = document.querySelectorAll('#botoes-valor .valor')
    for (var i = 0; i < botoes.length; i++) {
      botoes[i].addEventListener('click', function (ev) { escolher(ev.currentTarget.getAttribute('data-rotulo')) })
    }
    $('contribuir').addEventListener('click', abrirJanela)
    $('fechar-janela').addEventListener('click', fecharJanela)
    $('gerar-qr').addEventListener('click', gerarQr)
    $('copiar-pix').addEventListener('click', function () { copiar($('copia-cola').value, 'pix-aviso', $('copia-cola')) })
    $('copia-cola').addEventListener('click', function (ev) { selecionar(ev.currentTarget) })
    $('janela-doacao').addEventListener('click', function (ev) { if (ev.target === ev.currentTarget) fecharJanela() })

    carregarQrs()
    carregarResumo()
    setInterval(function () { if (!document.hidden) carregarResumo() }, ATUALIZAR_MS)
    document.addEventListener('visibilitychange', function () {
      if (!document.hidden && Date.now() - ultimaCarga > INTERVALO_MINIMO_MS) carregarResumo()
    })
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar)
  else iniciar()
})()
