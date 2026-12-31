// Lógica da rota GET /api/resumo?c=<slug>, separada para ser testada sem a Vercel.
import { campanhaPorSlug, idsDosQr } from './campanhas.mjs'
import { cobrancasDoQr, resumir } from './asaas.mjs'

const MEMORIA_MS = 30_000
const PRAZO_TOTAL_MS = 25_000 // bem abaixo do máximo de 300 s do Hobby (plans-hobby.md:65)
const memoria = new Map() // slug -> { em, corpo } ou { em, falhou: true }
const emAndamento = new Map() // slug -> Promise da leitura em curso (pedidos simultâneos esperam a mesma)

function json(status, corpo, cache) {
  const headers = { 'Content-Type': 'application/json; charset=utf-8', 'X-Content-Type-Options': 'nosniff' }
  if (cache) {
    headers['Cache-Control'] = 'public, max-age=0'
    headers['Vercel-CDN-Cache-Control'] = 'max-age=30, stale-while-revalidate=60'
  } else {
    headers['Cache-Control'] = 'no-store'
  }
  return new Response(JSON.stringify(corpo), { status, headers })
}

/** Só aceita GET com a busca EXATA ?c=<slug conhecido>: qualquer variação (& sobrando,
 *  letra codificada, outro parâmetro) é recusada, para ninguém driblar o cache do CDN. */
export function validar(request) {
  if (request.method !== 'GET') return { erro: 405 }
  const m = /^\?c=([a-z0-9-]{1,40})$/.exec(new URL(request.url).search)
  const campanha = m ? campanhaPorSlug(m[1]) : null
  if (!campanha) return { erro: 400 }
  return { campanha }
}

export async function tratarResumo(request, { chave = process.env.ASAAS_API_KEY, buscar = fetch, agora = Date.now } = {}) {
  const v = validar(request)
  if (v.erro) return json(v.erro, { erro: 'pedido inválido' }, false)
  const { campanha } = v
  const ids = idsDosQr(campanha)
  if (ids.length === 0) return json(503, { erro: 'campanha sem QR instalado' }, false)

  const guardado = memoria.get(campanha.slug)
  if (guardado && agora() - guardado.em < MEMORIA_MS) {
    // Falha recente também fica guardada: não insistir no Asaas a cada visita (reference_limites-da-api.md:60 e :67).
    if (guardado.falhou) return json(503, { erro: 'não foi possível atualizar agora' }, false)
    return json(200, guardado.corpo, true)
  }
  let leitura = emAndamento.get(campanha.slug)
  if (!leitura) {
    leitura = lerCampanha(campanha, ids, { chave, buscar, agora }).finally(() => emAndamento.delete(campanha.slug))
    emAndamento.set(campanha.slug, leitura)
  }
  const corpo = await leitura
  return corpo ? json(200, corpo, true) : json(503, { erro: 'não foi possível atualizar agora' }, false)
}

/** Uma leitura completa no Asaas; guarda o resultado (ou a falha) por 30 s. Devolve o corpo ou null. */
async function lerCampanha(campanha, ids, { chave, buscar, agora }) {
  const prazo = agora() + PRAZO_TOTAL_MS
  try {
    const listas = []
    let completo = true
    for (const id of ids) { // em sequência, nunca em paralelo
      const r = await cobrancasDoQr(chave, id, { buscar, prazo, relogio: agora })
      listas.push(r.itens)
      if (!r.completo) completo = false
    }
    const resumo = resumir(listas, campanha.metaLiquida)
    if (resumo.semLiquido > 0) console.warn(`[vaquinha] ${resumo.semLiquido} cobrança(s) sem netValue fora da soma (${campanha.slug})`)
    if (!completo) console.warn(`[vaquinha] listagem incompleta (teto de páginas) em ${campanha.slug}`)
    const corpo = {
      arrecadadoLiquido: resumo.arrecadadoLiquido,
      meta: resumo.meta,
      faltam: resumo.faltam,
      porcentagem: resumo.porcentagem,
      apoiadores: resumo.apoiadores,
      lista: resumo.lista,
      completo,
    }
    memoria.set(campanha.slug, { em: agora(), corpo })
    return corpo
  } catch (e) {
    memoria.set(campanha.slug, { em: agora(), falhou: true })
    console.error(`[vaquinha] falha ao ler o Asaas: ${e && e.message ? e.message : 'erro'}`)
    return null
  }
}

export function _limparMemoria() { memoria.clear(); emAndamento.clear() }
