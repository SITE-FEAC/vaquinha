// Cliente mínimo do Asaas para a vaquinha da FEAC.
// Precedente: o módulo Asaas do AVA (src/modules/asaas/http.ts), sem importar nada dele.
// Medido no AVA e documentado pelo Asaas: cabeçalho access_token literal; User-Agent
// obrigatório; limit máximo 100; offset sem repetição; sem repetir em 429.

const USER_AGENT = 'FEAC-Vaquinha/1.0'
const TEMPO_LIMITE_MS = 10_000
const PAGINA = 100
const PAGINAS_MAX = 20

export class ErroConfig extends Error {}
export class ErroAsaas extends Error {
  constructor(status, caminho) { super(`Asaas respondeu ${status} em ${caminho}`); this.status = status }
}

/** Endereço da API pelo prefixo da chave (docs_autenticacao.md). */
export function baseDaChave(chave) {
  if (typeof chave !== 'string' || !chave) throw new ErroConfig('ASAAS_API_KEY ausente')
  if (chave.startsWith('$aact_prod_')) return 'https://api.asaas.com/v3'
  if (chave.startsWith('$aact_hmlg_')) return 'https://api-sandbox.asaas.com/v3'
  throw new ErroConfig('ASAAS_API_KEY com prefixo desconhecido')
}

export async function chamar(chave, caminho, { metodo = 'GET', corpo, buscar = fetch } = {}) {
  const base = baseDaChave(chave)
  let resp
  try {
    resp = await buscar(base + caminho, {
      method: metodo,
      headers: { 'Content-Type': 'application/json', 'User-Agent': USER_AGENT, access_token: chave },
      ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}),
      signal: AbortSignal.timeout(TEMPO_LIMITE_MS),
      cache: 'no-store',
    })
  } catch {
    throw new ErroAsaas('sem resposta', caminho)
  }
  const texto = await resp.text()
  if (!resp.ok) throw new ErroAsaas(resp.status, caminho)
  try { return texto ? JSON.parse(texto) : null } catch { throw new ErroAsaas('corpo inválido', caminho) }
}

/** Todas as cobranças RECEIVED de um QR estático, página a página. */
export async function cobrancasDoQr(chave, qrId, { buscar = fetch, prazo = Infinity, relogio = Date.now } = {}) {
  const itens = []
  let offset = 0
  for (let p = 0; p < PAGINAS_MAX; p++) {
    if (relogio() > prazo) throw new ErroAsaas('tempo esgotado', '/payments')
    const q = new URLSearchParams({ pixQrCodeId: qrId, status: 'RECEIVED', limit: String(PAGINA), offset: String(offset) })
    const r = await chamar(chave, `/payments?${q.toString()}`, { buscar })
    // 200 sem a lista data não é "zero doações": é resposta inesperada, vira falha (nunca zero inventado).
    if (!Array.isArray(r?.data)) throw new ErroAsaas('resposta sem data', '/payments')
    const lote = r.data
    itens.push(...lote)
    if (!r?.hasMore || lote.length === 0) return { itens, completo: true }
    offset += PAGINA
  }
  return { itens, completo: false }
}

function numero(v) { return typeof v === 'number' && Number.isFinite(v) ? v : null }
function centavos(v) { return Math.round(v * 100) }

/** Líquido de uma cobrança em centavos: netValue menos estornos não cancelados.
 *  null quando não há netValue (nunca zero inventado, nunca value no lugar). */
export function liquidoCentavos(cob) {
  const net = numero(cob?.netValue)
  if (net === null) return null
  let estornado = 0
  if (Array.isArray(cob.refunds)) {
    for (const e of cob.refunds) {
      if (!e || e.status === 'CANCELLED') continue
      const v = numero(e.value)
      if (v !== null) estornado += centavos(v)
    }
  }
  return Math.max(0, centavos(net) - estornado)
}

/** Soma da campanha a partir das cobranças já listadas de todos os QR. */
export function resumir(listas, metaLiquida) {
  const vistos = new Set()
  const validas = []
  let semLiquido = 0
  let totalCent = 0
  for (const cob of listas.flat()) {
    if (!cob || typeof cob.id !== 'string' || vistos.has(cob.id)) continue
    if (cob.status !== 'RECEIVED' || cob.deleted === true) continue
    vistos.add(cob.id)
    const liq = liquidoCentavos(cob)
    if (liq === null) semLiquido++
    else totalCent += liq
    validas.push(cob)
  }
  validas.sort((a, b) => String(b.paymentDate || '').localeCompare(String(a.paymentDate || '')) || String(b.id).localeCompare(String(a.id)))
  const metaCent = centavos(metaLiquida)
  return {
    arrecadadoLiquido: totalCent / 100,
    meta: metaLiquida,
    faltam: Math.max(0, metaCent - totalCent) / 100,
    porcentagem: metaCent > 0 ? Math.min(100, Math.floor((totalCent / metaCent) * 1000) / 10) : 0,
    apoiadores: validas.length,
    semLiquido,
    lista: validas.slice(0, 100).map(c => ({
      valor: numero(c.value),
      data: typeof c.paymentDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(c.paymentDate) ? c.paymentDate : null,
    })),
  }
}
