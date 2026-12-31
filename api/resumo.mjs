import { tratarResumo } from '../lib/resumo-handler.mjs'

export default {
  fetch(request) {
    return tratarResumo(request)
  },
}
