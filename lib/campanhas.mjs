// Campanhas da FEAC. Cada campanha tem as suas fontes de doação, separadas.
// Fonte "pix-qr-estatico": QR Codes Pix estáticos do Asaas, identificados pelo id
// que o Asaas devolveu na criação. Só cobranças vindas desses QR contam na barra.
// Os ids e o copia e cola não são segredo (o copia e cola leva a chave Pix, que a
// página mostra). A chave de API fica SÓ na variável ASAAS_API_KEY da Vercel.

export const CAMPANHAS = {
  bilu: {
    slug: 'bilu',
    titulo: 'Juntos pelo Bilu',
    metaLiquida: 18000,
    fontes: [
      {
        tipo: 'pix-qr-estatico',
        // Preenchido pela instalação feita fora do repositório (scripts/gravar-qrs.mjs). Vazio = ainda sem QR.
        qrs: [
          { rotulo: '15', valor: 15, id: 'FEAC000000000772413803ASA' },
          { rotulo: '50', valor: 50, id: 'FEAC000000000772413809ASA' },
          { rotulo: '100', valor: 100, id: 'FEAC000000000772413813ASA' },
          { rotulo: 'livre', valor: null, id: 'FEAC000000000772413816ASA' },
        ],
      },
    ],
  },
}

export function campanhaPorSlug(slug) {
  if (typeof slug !== 'string') return null
  return Object.prototype.hasOwnProperty.call(CAMPANHAS, slug) ? CAMPANHAS[slug] : null
}

export function idsDosQr(campanha) {
  const ids = []
  for (const f of campanha.fontes) {
    if (f.tipo !== 'pix-qr-estatico') continue
    for (const q of f.qrs) if (q && typeof q.id === 'string' && q.id) ids.push(q.id)
  }
  return ids
}
