import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import AccessGate from './components/AccessGate.tsx'
import { bootSessionStore, type RemoteSessionStore } from './lib/sessions/remote.ts'

const root = createRoot(document.getElementById('root')!)

/** 서버의 상담 목록과 이 기기의 사본을 맞춘 뒤 앱을 띄운다. 늦거나 실패하면 사본으로 먼저 띄운다 */
async function start(store: RemoteSessionStore) {
  await Promise.race([store.reconcile().catch(() => {}), new Promise((r) => setTimeout(r, 4000))])
  root.render(
    <StrictMode>
      <App store={store} />
    </StrictMode>,
  )
}

void bootSessionStore().then(async (store) => {
  // 접근 코드가 걸린 검토용 서버: 코드가 맞을 때까지 앱을 띄우지 않는다
  if (store.remoteOn && store.needsCode && !(await store.pingAccess())) {
    root.render(
      <StrictMode>
        <AccessGate check={() => store.pingAccess()} onPass={() => void start(store)} />
      </StrictMode>,
    )
    return
  }
  await start(store)
})
