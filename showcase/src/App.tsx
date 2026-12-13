import { useEffect, useState } from 'react'
import { Auth, Shell, type Route, type User } from 'golem-ui'
import { Canvas, screens } from './Canvas'
import { ChatColumn } from './ChatColumn'
import { AdapterDetail, AdaptersIndex } from './screens/Adapters'
import { ApiIndex, ApiPage } from './screens/Api'
import { authConfig } from './auth-config'
import { brain, chat, clock, files, identity, navigation, records, transcribe } from './adapters'

const SITE_URL = 'https://tonylampada.github.io/golem-ui/'

const canvasAdapters = { records, clock, files, identity, navigation, brain }
const authAdapters = { identity, navigation }

export function App() {
  const [route, setRoute] = useState(navigation.current())
  const [user, setUser] = useState<User | null>(null)

  useEffect(() => navigation.subscribe(setRoute), [])
  useEffect(() => {
    void identity.currentUser().then(setUser)
    return identity.subscribe(setUser)
  }, [])

  return (
    <div className="flex h-dvh flex-col">
      {/* Says what this page is, and points back at the kit it is built from. */}
      <div className="flex shrink-0 items-center justify-between gap-3 bg-neutral-900 px-3 py-1.5 text-xs text-neutral-300">
        <span className="truncate">
          <strong className="font-semibold text-white">golem-ui</strong> showcase — a demo app, no
          backend
        </span>
        <span className="flex shrink-0 gap-3">
          <a href="#/api" className="font-medium text-white underline">
            API
          </a>
          <a href="#/adapters" className="font-medium text-white underline">
            Adapters
          </a>
          <a href={SITE_URL} className="font-medium text-white underline">
            Site
          </a>
        </span>
      </div>

      <div className="min-h-0 flex-1">{screenFor(route, user)}</div>
    </div>
  )
}

function screenFor(route: Route, user: User | null) {
  const path = route.path

  // The API and adapter pages are the kit's spec, so they sit outside the guard: signed out is how
  // most readers arrive, and an agent reading them has no account at all.
  if (path === '/adapters') return <AdaptersIndex />
  if (path.startsWith('/adapters/')) {
    const slug = path.slice('/adapters/'.length)
    return <AdapterDetail key={slug} slug={slug} navigation={navigation} />
  }
  if (path === '/api') return <ApiIndex navigation={navigation} />
  if (path.startsWith('/api/')) {
    const slug = path.slice('/api/'.length)
    // Keyed by slug so moving between component pages remounts and starts at the top, rather
    // than dropping the reader halfway down the next page.
    return <ApiPage key={slug} slug={slug} navigation={navigation} />
  }

  return (
    // The front door: no roles, so any signed-in member gets in and everyone else gets sign-in.
    <div className="h-full">
      <Auth.Guard config={authConfig} adapters={authAdapters}>
        <Shell
          config={{
            title: 'Northgate Cycles',
            chatSide: 'left',
            breakpoint: 768,
            menu: screens
              .filter((screen) => !screen.manages || manages(user))
              .map((screen) => ({ id: screen.path, label: screen.label, icon: screen.icon, href: screen.path })),
          }}
          adapters={{ identity, navigation }}
          chat={<ChatColumn adapter={chat} files={files} transcribe={transcribe} />}
          canvas={<Canvas route={route} adapters={canvasAdapters} />}
          account={<Auth.AccountMenu config={authConfig} adapters={authAdapters} />}
        />
      </Auth.Guard>
    </div>
  )
}

function manages(user: User | null): boolean {
  return (authConfig.roles ?? []).some((role) => role.manages && user?.roles.includes(role.id))
}
