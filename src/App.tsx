import { BrowserRouter, Link, Route, Routes } from 'react-router'
import { Header } from './components/Header.tsx'
import { Notice } from './components/ui.tsx'
import { MeProvider, useMe } from './lib/me.tsx'
import { Home } from './routes/Home.tsx'
import { Leaderboard } from './routes/Leaderboard.tsx'
import { Profile } from './routes/Profile.tsx'
import { Room } from './routes/Room.tsx'

function Shell() {
  const { error } = useMe()
  return (
    <div className="flex min-h-dvh flex-col">
      <Header />
      <main className="mx-auto w-full max-w-5xl flex-1 px-5 pb-16">
        {error ? (
          <Notice title="Could not reach keydash">
            <p className="text-muted">Check your connection, then reload the page.</p>
          </Notice>
        ) : (
          <Routes>
            <Route path="/" element={<Home />} />
            <Route path="/r/:roomId" element={<Room />} />
            <Route path="/leaderboard" element={<Leaderboard />} />
            <Route path="/profile" element={<Profile />} />
            <Route
              path="*"
              element={
                <Notice title="Page not found">
                  <Link to="/" className="text-accent-text underline underline-offset-4">
                    Back home
                  </Link>
                </Notice>
              }
            />
          </Routes>
        )}
      </main>
    </div>
  )
}

export default function App() {
  return (
    <BrowserRouter>
      <MeProvider>
        <Shell />
      </MeProvider>
    </BrowserRouter>
  )
}
