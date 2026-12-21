import PocketBase from 'pocketbase'
import { toast } from 'sonner'

const pb = new PocketBase(import.meta.env.VITE_POCKETBASE_URL)
pb.autoCancellation(false)

// Sessão que o servidor não reconhece mais (venceu com a aba aberta, foi
// encerrada em outro aparelho, a senha mudou): qualquer resposta 401 com um
// token guardado encerra a sessão aqui. O AuthContext ouve a limpeza e mostra
// a tela de entrada, em vez de deixar a pessoa num app em que nada carrega.
// Senha errada na entrada volta 400, então não passa por aqui.
pb.afterSend = (response, data) => {
  if (response.status === 401 && pb.authStore.token) {
    pb.authStore.clear()
    toast.message('Sua sessão terminou. Entre de novo para continuar.', {
      id: 'sessao-terminou',
    })
  }
  return data
}

export default pb
