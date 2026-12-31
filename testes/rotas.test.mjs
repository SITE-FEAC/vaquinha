import { test, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { CAMPANHAS } from '../lib/campanhas.mjs'
import { tratarResumo, validar, _limparMemoria } from '../lib/resumo-handler.mjs'

const PROD = '$aact_prod_teste'
const qrsOriginais = CAMPANHAS.bilu.fontes[0].qrs

function respostaJson(corpo, status = 200) {
  return { ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(corpo) }
}
const req = (url, metodo = 'GET', headers = {}) => new Request(url, { method: metodo, headers })

beforeEach(() => { _limparMemoria(); CAMPANHAS.bilu.fontes[0].qrs = [{ rotulo: '15', valor: 15, id: 'QR15' }, { rotulo: 'livre', valor: null, id: 'QRL' }] })
afterEach(() => { CAMPANHAS.bilu.fontes[0].qrs = qrsOriginais })

test('validar: só GET com exatamente c=<slug conhecido>', () => {
  assert.equal(validar(req('https://x/api/resumo?c=bilu')).campanha.slug, 'bilu')
  assert.equal(validar(req('https://x/api/resumo?c=bilu', 'POST')).erro, 405)
  assert.equal(validar(req('https://x/api/resumo')).erro, 400)
  assert.equal(validar(req('https://x/api/resumo?c=bilu&x=1')).erro, 400)
  assert.equal(validar(req('https://x/api/resumo?c=bilu&c=bilu')).erro, 400)
  assert.equal(validar(req('https://x/api/resumo?c=outra')).erro, 400)
  assert.equal(validar(req('https://x/api/resumo?c=__proto__')).erro, 400)
  assert.equal(validar(req('https://x/api/resumo?c=toString')).erro, 400)
  assert.equal(validar(req('https://x/api/resumo?c=bilu&')).erro, 400)
  assert.equal(validar(req('https://x/api/resumo?%63=bilu')).erro, 400)
  assert.equal(validar(req('https://x/api/resumo?c=bil%75')).erro, 400)
  assert.equal(validar(req('https://x/api/resumo?c=BILU')).erro, 400)
})

test('pedidos simultâneos esperam a mesma leitura: o Asaas é lido uma vez só', async () => {
  let n = 0
  const buscar = async () => { n++; await new Promise(r => setTimeout(r, 20)); return respostaJson({ hasMore: false, data: [] }) }
  const rs = await Promise.all([1, 2, 3, 4, 5].map(() => tratarResumo(req('https://x/api/resumo?c=bilu'), { chave: PROD, buscar })))
  assert.deepEqual(rs.map(r => r.status), [200, 200, 200, 200, 200])
  assert.equal(n, 2, 'uma leitura por QR, não uma por pedido')
})

test('resumo 200 com cache no CDN, lendo cada QR em sequência', async () => {
  const pedidos = []
  const buscar = async (url) => {
    const u = new URL(url); pedidos.push(u.searchParams.get('pixQrCodeId'))
    const dados = u.searchParams.get('pixQrCodeId') === 'QR15'
      ? [{ id: 'p1', status: 'RECEIVED', value: 15, netValue: 14.01, paymentDate: '2027-01-01' }]
      : [{ id: 'p2', status: 'RECEIVED', value: 40, netValue: 39.01, paymentDate: '2027-01-02' }]
    return respostaJson({ hasMore: false, data: dados })
  }
  const r = await tratarResumo(req('https://x/api/resumo?c=bilu'), { chave: PROD, buscar })
  assert.equal(r.status, 200)
  assert.equal(r.headers.get('Vercel-CDN-Cache-Control'), 'max-age=30, stale-while-revalidate=60')
  const corpo = await r.json()
  assert.equal(corpo.arrecadadoLiquido, 53.02)
  assert.equal(corpo.apoiadores, 2)
  assert.equal(corpo.completo, true)
  assert.equal('semLiquido' in corpo, false)
  assert.deepEqual(pedidos, ['QR15', 'QRL'])
})

test('resumo guarda 30 s na memória e volta a ler depois', async () => {
  let n = 0
  let agora = 1_000_000
  const buscar = async () => { n++; return respostaJson({ hasMore: false, data: [] }) }
  await tratarResumo(req('https://x/api/resumo?c=bilu'), { chave: PROD, buscar, agora: () => agora })
  assert.equal(n, 2)
  agora += 29_000
  await tratarResumo(req('https://x/api/resumo?c=bilu'), { chave: PROD, buscar, agora: () => agora })
  assert.equal(n, 2)
  agora += 2_000
  await tratarResumo(req('https://x/api/resumo?c=bilu'), { chave: PROD, buscar, agora: () => agora })
  assert.equal(n, 4)
})

test('resumo 503 sem cache quando o Asaas falha, quando falta a chave e quando não há QR', async () => {
  const r1 = await tratarResumo(req('https://x/api/resumo?c=bilu'), { chave: PROD, buscar: async () => respostaJson({}, 500) })
  assert.equal(r1.status, 503)
  assert.equal(r1.headers.get('Cache-Control'), 'no-store')
  assert.equal(r1.headers.get('Vercel-CDN-Cache-Control'), null)
  _limparMemoria()
  const r2 = await tratarResumo(req('https://x/api/resumo?c=bilu'), { chave: '', buscar: async () => respostaJson({ hasMore: false, data: [] }) })
  assert.equal(r2.status, 503)
  _limparMemoria()
  CAMPANHAS.bilu.fontes[0].qrs = []
  const r3 = await tratarResumo(req('https://x/api/resumo?c=bilu'), { chave: PROD, buscar: async () => { throw new Error('não devia chamar') } })
  assert.equal(r3.status, 503)
  const r4 = await tratarResumo(req('https://x/api/resumo?c=zz'), { chave: PROD })
  assert.equal(r4.status, 400)
  assert.equal(r4.headers.get('Cache-Control'), 'no-store')
})

test('falha do Asaas fica guardada 30 s: não insiste a cada visita', async () => {
  let n = 0
  let agora = 5_000_000
  const buscar = async () => { n++; return respostaJson({}, 429) }
  assert.equal((await tratarResumo(req('https://x/api/resumo?c=bilu'), { chave: PROD, buscar, agora: () => agora })).status, 503)
  assert.equal(n, 1)
  agora += 20_000
  assert.equal((await tratarResumo(req('https://x/api/resumo?c=bilu'), { chave: PROD, buscar, agora: () => agora })).status, 503)
  assert.equal(n, 1)
  agora += 11_000
  await tratarResumo(req('https://x/api/resumo?c=bilu'), { chave: PROD, buscar, agora: () => agora })
  assert.equal(n, 2)
})

test('prazo total de 25 s: leitura lenta vira 503 em vez de passar do limite da função', async () => {
  let agora = 9_000_000
  let n = 0
  const buscar = async () => { n++; agora += 13_000; return respostaJson({ hasMore: true, data: [{ id: 'z' + n, status: 'RECEIVED', value: 15, netValue: 14 }] }) }
  const r = await tratarResumo(req('https://x/api/resumo?c=bilu'), { chave: PROD, buscar, agora: () => agora })
  assert.equal(r.status, 503)
  assert.ok(n <= 3, 'parou pelo prazo, não pelo teto de 20 páginas: ' + n)
})
