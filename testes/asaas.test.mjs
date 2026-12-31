import { test } from 'node:test'
import assert from 'node:assert/strict'
import { baseDaChave, chamar, cobrancasDoQr, liquidoCentavos, resumir, ErroAsaas, ErroConfig } from '../lib/asaas.mjs'

const PROD = '$aact_prod_teste'
const HMLG = '$aact_hmlg_teste'

function respostaJson(corpo, status = 200) {
  return { ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(corpo) }
}

test('baseDaChave escolhe o endereço pelo prefixo e recusa o resto', () => {
  assert.equal(baseDaChave(PROD), 'https://api.asaas.com/v3')
  assert.equal(baseDaChave(HMLG), 'https://api-sandbox.asaas.com/v3')
  assert.throws(() => baseDaChave(''), ErroConfig)
  assert.throws(() => baseDaChave(undefined), ErroConfig)
  assert.throws(() => baseDaChave('sk_live_x'), ErroConfig)
})

test('chamar manda access_token e User-Agent, e transforma falhas em ErroAsaas', async () => {
  let visto
  const r = await chamar(PROD, '/x', { buscar: async (url, init) => { visto = { url, init }; return respostaJson({ a: 1 }) } })
  assert.deepEqual(r, { a: 1 })
  assert.equal(visto.url, 'https://api.asaas.com/v3/x')
  assert.equal(visto.init.headers.access_token, PROD)
  assert.equal(visto.init.headers['User-Agent'], 'FEAC-Vaquinha/1.0')
  assert.equal(visto.init.method, 'GET')
  assert.equal(visto.init.body, undefined)
  await assert.rejects(chamar(PROD, '/x', { buscar: async () => respostaJson({}, 401) }), ErroAsaas)
  await assert.rejects(chamar(PROD, '/x', { buscar: async () => { throw new Error('rede') } }), ErroAsaas)
  await assert.rejects(chamar(PROD, '/x', { buscar: async () => ({ ok: true, status: 200, text: async () => '{quebrado' }) }), ErroAsaas)
})

test('cobrancasDoQr pagina por offset até hasMore falso, com os filtros certos', async () => {
  const urls = []
  const paginas = [
    { hasMore: true, data: Array.from({ length: 100 }, (_, i) => ({ id: 'a' + i })) },
    { hasMore: false, data: [{ id: 'b0' }] },
  ]
  const r = await cobrancasDoQr(PROD, 'QR1', { buscar: async (url) => { urls.push(new URL(url)); return respostaJson(paginas[urls.length - 1]) } })
  assert.equal(r.completo, true)
  assert.equal(r.itens.length, 101)
  assert.equal(urls.length, 2)
  assert.equal(urls[0].searchParams.get('pixQrCodeId'), 'QR1')
  assert.equal(urls[0].searchParams.get('status'), 'RECEIVED')
  assert.equal(urls[0].searchParams.get('limit'), '100')
  assert.equal(urls[0].searchParams.get('offset'), '0')
  assert.equal(urls[1].searchParams.get('offset'), '100')
})

test('cobrancasDoQr para no teto de páginas e avisa que ficou incompleto', async () => {
  let n = 0
  const r = await cobrancasDoQr(PROD, 'QR1', { buscar: async () => { n++; return respostaJson({ hasMore: true, data: [{ id: 'x' + n }] }) } })
  assert.equal(r.completo, false)
  assert.equal(n, 20)
})

test('liquidoCentavos: netValue menos estornos não cancelados, nunca negativo, null sem netValue', () => {
  assert.equal(liquidoCentavos({ netValue: 49.01 }), 4901)
  assert.equal(liquidoCentavos({ netValue: 49.01, refunds: null }), 4901)
  assert.equal(liquidoCentavos({ netValue: 49.01, refunds: [{ status: 'DONE', value: 20 }] }), 2901)
  assert.equal(liquidoCentavos({ netValue: 49.01, refunds: [{ status: 'PENDING', value: 20 }] }), 2901)
  assert.equal(liquidoCentavos({ netValue: 49.01, refunds: [{ status: 'CANCELLED', value: 20 }] }), 4901)
  assert.equal(liquidoCentavos({ netValue: 10, refunds: [{ status: 'DONE', value: 50 }] }), 0)
  assert.equal(liquidoCentavos({ value: 50 }), null)
  assert.equal(liquidoCentavos({ netValue: '49' }), null)
})

test('resumir: desduplica, ignora deletada e não RECEIVED, ordena e calcula a barra', () => {
  const r = resumir([
    [
      { id: 'p1', status: 'RECEIVED', value: 50, netValue: 49.01, paymentDate: '2026-12-31' },
      { id: 'p2', status: 'RECEIVED', value: 15, netValue: 14.01, paymentDate: '2027-01-02' },
      { id: 'p3', status: 'PENDING', value: 100, netValue: 99.01, paymentDate: '2027-01-03' },
      { id: 'p4', status: 'RECEIVED', value: 100, netValue: 99.01, paymentDate: '2027-01-01', deleted: true },
    ],
    [
      { id: 'p1', status: 'RECEIVED', value: 50, netValue: 49.01, paymentDate: '2026-12-31' },
      { id: 'p5', status: 'RECEIVED', value: 30, paymentDate: '2027-01-01' },
    ],
  ], 18000)
  assert.equal(r.arrecadadoLiquido, 63.02)
  assert.equal(r.apoiadores, 3)
  assert.equal(r.semLiquido, 1)
  assert.equal(r.faltam, 17936.98)
  assert.equal(r.porcentagem, 0.3)
  assert.deepEqual(r.lista, [
    { valor: 15, data: '2027-01-02' },
    { valor: 30, data: '2027-01-01' },
    { valor: 50, data: '2026-12-31' },
  ])
})

test('resumir: porcentagem com piso de uma casa e teto de 100; lista com no máximo 100', () => {
  const muitas = Array.from({ length: 150 }, (_, i) => ({ id: 'c' + i, status: 'RECEIVED', value: 200, netValue: 199, paymentDate: '2027-01-01' }))
  const r = resumir([muitas], 18000)
  assert.equal(r.porcentagem, 100)
  assert.equal(r.faltam, 0)
  assert.equal(r.lista.length, 100)
  assert.equal(r.apoiadores, 150)
  const quase = resumir([[{ id: 'q', status: 'RECEIVED', value: 1, netValue: 179.99, paymentDate: 'x' }]], 18000)
  assert.equal(quase.porcentagem, 0.9)
  assert.equal(quase.lista[0].data, null)
})

test('cobrancasDoQr: 200 sem a lista data vira ErroAsaas, nunca zero doações', async () => {
  await assert.rejects(cobrancasDoQr(PROD, 'QR1', { buscar: async () => respostaJson({ hasMore: false }) }), ErroAsaas)
  await assert.rejects(cobrancasDoQr(PROD, 'QR1', { buscar: async () => respostaJson(null) }), ErroAsaas)
  await assert.rejects(cobrancasDoQr(PROD, 'QR1', { buscar: async () => ({ ok: true, status: 200, text: async () => '' }) }), ErroAsaas)
  await assert.rejects(cobrancasDoQr(PROD, 'QR1', { buscar: async () => respostaJson({ data: 'x' }) }), ErroAsaas)
  const vazio = await cobrancasDoQr(PROD, 'QR1', { buscar: async () => respostaJson({ hasMore: false, data: [] }) })
  assert.deepEqual(vazio, { itens: [], completo: true })
})
