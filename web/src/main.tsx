import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { WagmiProvider } from 'wagmi'
import './index.css'
import App from './App.tsx'
import { loadCoverbitConfig } from './lib/config'
import { createWagmiConfig } from './lib/wagmi'

const queryClient = new QueryClient()

async function boot() {
  await loadCoverbitConfig()
  const wagmiConfig = createWagmiConfig()
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <WagmiProvider config={wagmiConfig}>
        <QueryClientProvider client={queryClient}>
          <App />
        </QueryClientProvider>
      </WagmiProvider>
    </StrictMode>,
  )
}

void boot()
