import { BrowserRouter, Routes, Route, Navigate, useLocation, useSearchParams } from 'react-router-dom'
import { Toaster } from '@/components/ui/toaster'
import { Toaster as Sonner } from '@/components/ui/sonner'
import { TooltipProvider } from '@/components/ui/tooltip'
import { AuthProvider, useAuth } from '@/contexts/AuthContext'
import { FilterProvider } from '@/contexts/FilterContext'
import Layout from '@/components/Layout'
import { TodayPage } from '@/pages/TodayPage'
import { CapturesPage } from '@/pages/CapturesPage'
import { FichaAvancoPage } from '@/pages/FichaAvancoPage'
import { FichaResultadoPage } from '@/pages/FichaResultadoPage'
import { FichaResponsabilidadePage } from '@/pages/FichaResponsabilidadePage'
import { FichaVontadePage } from '@/pages/FichaVontadePage'
import { LixeiraPage } from '@/pages/LixeiraPage'
import { fichaDe, type Degrau } from '@/lib/pegada/enderecos'
import { MapPage } from '@/pages/MapPage'
import { ReviewPage } from '@/pages/ReviewPage'
import SettingsPage from '@/pages/SettingsPage'
import { ActivityPage } from '@/pages/ActivityPage'
import AgentesPage from '@/pages/AgentesPage'
import { LoginPage } from '@/pages/LoginPage'
import { ConvitePage } from '@/pages/ConvitePage'
import { EsqueciSenhaPage, NovaSenhaPage, ConfirmarEmailPage } from '@/pages/SenhaPages'
import { PessoasPage } from '@/pages/PessoasPage'
import { PropositoPage } from '@/pages/PropositoPage'
import NotFound from '@/pages/NotFound'
import ExtratoPage from '@/pages/ExtratoPage'

// Endereços antigos continuam valendo: levam ao lugar novo, com o que vinha depois do "?".
const Redireciona = ({ para }: { para: string }) => {
  const { search } = useLocation()
  return <Navigate to={para + search} replace />
}

// Um link antigo de catálogo com "?id=" abre a ficha do item; sem id, abre o Mapa.
const RedirecionaFicha = ({ degrau }: { degrau: Degrau }) => {
  const [params] = useSearchParams()
  const id = params.get('id')?.trim()
  return <Navigate to={id ? fichaDe(degrau, id) : '/mapa'} replace />
}

const ProtectedRoutes = () => {
  const { isAuthenticated, isLoading } = useAuth()

  if (isLoading) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center text-muted-foreground">
        <div className="flex flex-col items-center gap-3">
          <div className="w-8 h-8 border-2 border-faisca-tinta border-t-transparent rounded-full animate-spin" />
          <span className="text-sm font-medium">Iniciando sistema...</span>
        </div>
      </div>
    )
  }

  if (!isAuthenticated) {
    return <LoginPage />
  }

  return (
    <FilterProvider>
        <Routes>
          <Route element={<Layout />}>
            <Route path="/" element={<TodayPage />} />
            {/* A Caixa recebe o que foi capturado e espera decisão. */}
            <Route path="/caixa" element={<CapturesPage />} />
            <Route path="/capturas" element={<Redireciona para="/caixa" />} />
            {/* Histórico com desfazer: o que a pessoa, a IA e os agentes fizeram. */}
            <Route path="/historico" element={<ActivityPage />} />
            {/* Agentes de IA: ligar o Claude Duet ou outro agente e dizer o que ele pode. */}
            <Route path="/agentes" element={<AgentesPage />} />
            <Route path="/atividade" element={<Redireciona para="/historico" />} />
            {/* O Mapa é a casa dos cinco elementos: toda ficha mora embaixo dele. */}
            <Route path="/mapa" element={<MapPage />}>
              <Route path="proposito" element={<PropositoPage />} />
              <Route path="vontade/:id" element={<FichaVontadePage />} />
              <Route path="responsabilidade/:id" element={<FichaResponsabilidadePage />} />
              <Route path="resultado/:id" element={<FichaResultadoPage />} />
              <Route path="avanco/:id" element={<FichaAvancoPage />} />
            </Route>
            {/* Os catálogos antigos saíram: os endereços levam ao Mapa ou à ficha. */}
            <Route path="/resultados" element={<RedirecionaFicha degrau="resultado" />} />
            <Route path="/projetos" element={<RedirecionaFicha degrau="resultado" />} />
            <Route path="/responsabilidades" element={<RedirecionaFicha degrau="responsabilidade" />} />
            <Route path="/avancos" element={<RedirecionaFicha degrau="avanco" />} />
            <Route path="/acoes" element={<RedirecionaFicha degrau="avanco" />} />
            {/* O que foi excluído espera na Lixeira, até ser restaurado ou apagado de vez. */}
            <Route path="/lixeira" element={<LixeiraPage />} />
            <Route path="/revisao" element={<ReviewPage />} />
            {/* Configurações: perfil, entrada, privacidade e segurança da conta. */}
            <Route path="/configuracoes" element={<SettingsPage />} />
            <Route path="/conta" element={<Redireciona para="/configuracoes" />} />
            {/* Quem administra convida pessoas e acompanha as contas. */}
            <Route path="/pessoas" element={<PessoasPage />} />
          </Route>
          {/* O Extrato fica fora da moldura do app: é feito para imprimir e mostrar. */}
          <Route path="/extrato" element={<ExtratoPage />} />
          <Route path="*" element={<NotFound />} />
        </Routes>
    </FilterProvider>
  )
}

const App = () => (
  <BrowserRouter>
    <TooltipProvider>
      <Toaster />
      <Sonner />
      <AuthProvider>
        <Routes>
          {/* Telas de fora do app: valem com ou sem sessão. */}
          <Route path="/convite/:token" element={<ConvitePage />} />
          <Route path="/esqueci-a-senha" element={<EsqueciSenhaPage />} />
          <Route path="/nova-senha/:token" element={<NovaSenhaPage />} />
          <Route path="/confirmar-email/:token" element={<ConfirmarEmailPage />} />
          <Route path="*" element={<ProtectedRoutes />} />
        </Routes>
      </AuthProvider>
    </TooltipProvider>
  </BrowserRouter>
)

export default App
