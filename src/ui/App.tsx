import { Component, useEffect, type ReactNode } from 'react'
import { APP_NAME, CLOUD, MAIN_SITE } from '../config/site'
import { useLibrary } from '../store/library'
import { Header, Toaster } from './components'
import { Create } from './Create'
import { EventPage } from './Event'
import { Home } from './Home'
import { Events, Players, PublicSeason, SeasonPage } from './League'
import { FormatPage, Join, Live, ResultsPage, Settings, SignInElsewhere } from './Misc'
import { go, useRoute, type Route } from './router'
import { You } from './You'

function Page({ route }: { route: Route }) {
  if (CLOUD && route.parts[0] === 'account') return <You route={route} />
  if (MAIN_SITE && route.parts[0] === 'account') return <SignInElsewhere site={MAIN_SITE} />
  switch (route.parts[0]) {
    case undefined: return <Home />
    case 'new': return <Create key={route.path} route={route} />
    case 'e': return <EventPage route={route} />
    case 'live': return <Live key={route.path} route={route} />
    case 'join': return <Join key={route.query.get('c')} route={route} />
    case 'players': return <Players />
    case 'events': return <Events />
    case 'season': return <SeasonPage route={route} />
    case 'standings': return <PublicSeason key={route.path} route={route} />
    case 'settings': return <Settings />
    case 'r': return <ResultsPage key={route.path} data={route.parts[1] ?? ''} />
    case 'format': return <FormatPage key={route.path} data={route.parts[1] ?? ''} />
    default: return <main className="page"><Header title="Page not found" parent="/" /><button className="btn primary" onClick={() => go('/')}>Go home</button></main>
  }
}

class Boundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null }
  static getDerivedStateFromError(error: Error) { return { error } }
  render() {
    if (!this.state.error) return this.props.children
    return (
      <main className="page">
        <h1>Something broke on this screen</h1>
        <p>Your scores are saved. Reloading usually fixes it.</p>
        <p className="hint">{this.state.error.message}</p>
        <div className="actions"><button className="btn primary" onClick={() => location.reload()}>Reload</button><button className="btn" onClick={() => { go('/'); this.setState({ error: null }) }}>Go home</button></div>
      </main>
    )
  }
}

export function App() {
  const route = useRoute()
  const { ready, settings } = useLibrary()
  useEffect(() => {
    if (settings.theme === 'auto') delete document.documentElement.dataset.theme
    else document.documentElement.dataset.theme = settings.theme
  }, [settings.theme])
  useEffect(() => {
    window.scrollTo(0, 0)
    const h1 = document.querySelector<HTMLElement>('h1')
    h1?.focus({ preventScroll: true })
    document.title = h1?.textContent && h1.textContent !== APP_NAME ? `${h1.textContent} | ${APP_NAME}` : APP_NAME
  }, [route.path, ready])
  if (!ready) return <main className="page"><p className="loading">Opening…</p></main>
  return <><Boundary key={route.parts[0] ?? 'home'}><Page route={route} /></Boundary><Toaster /></>
}
