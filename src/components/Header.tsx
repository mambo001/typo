import { useState, type FormEvent } from 'react'
import { Link, NavLink } from 'react-router'
import { NAME_MAX } from '../../shared/protocol.ts'
import { cleanName } from '../../shared/scoring.ts'
import { useMe } from '../lib/me.tsx'
import { useTheme } from '../lib/theme.ts'

function NavItem({ to, children }: { to: string; children: string }) {
  return (
    <NavLink
      to={to}
      className={({ isActive }) =>
        `rounded-lg px-3 py-1.5 text-sm transition ${isActive ? 'bg-surface-2 text-ink' : 'text-muted hover:text-ink'}`
      }
    >
      {children}
    </NavLink>
  )
}

function NameChip() {
  const { me, rename } = useMe()
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')
  const [invalid, setInvalid] = useState(false)

  if (!me) return <div className="h-8 w-28 animate-pulse rounded-lg bg-surface-2" />

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const name = cleanName(draft)
    if (!name) return setInvalid(true)
    try {
      if (name !== me.name) await rename(name)
      setEditing(false)
    } catch {
      setInvalid(true)
    }
  }

  if (editing) {
    return (
      <form onSubmit={submit}>
        <input
          autoFocus
          value={draft}
          maxLength={NAME_MAX}
          aria-label="Display name"
          aria-invalid={invalid}
          onChange={(e) => {
            setDraft(e.target.value)
            setInvalid(false)
          }}
          onBlur={() => setEditing(false)}
          onKeyDown={(e) => e.key === 'Escape' && setEditing(false)}
          className={`w-40 rounded-lg border bg-surface px-2.5 py-1.5 text-sm outline-none ${invalid ? 'border-danger' : 'border-line focus:border-accent-text'}`}
        />
      </form>
    )
  }

  return (
    <button
      type="button"
      title="Change your display name"
      onClick={() => {
        setDraft(me.name)
        setInvalid(false)
        setEditing(true)
      }}
      className="group flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-sm text-ink transition hover:bg-surface-2"
    >
      <span className="size-2 rounded-full bg-accent-text" />
      <span className="max-w-36 truncate">{me.name}</span>
      <svg viewBox="0 0 16 16" className="size-3 text-faint transition group-hover:text-muted" aria-hidden="true">
        <path d="M11.5 2.5l2 2L6 12l-2.7.7L4 10l7.5-7.5z" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
      </svg>
    </button>
  )
}

export function Header() {
  const [theme, toggleTheme] = useTheme()
  return (
    <header className="mx-auto flex w-full max-w-5xl flex-wrap items-center gap-x-2 gap-y-3 px-5 py-5">
      <Link to="/" className="mr-3 flex items-center gap-1 font-mono text-lg font-bold tracking-tight">
        keydash
        <span className="animate-caret inline-block h-5 w-2 rounded-[2px] bg-accent-text" />
      </Link>
      <nav className="order-last -mx-1 flex w-full items-center gap-1 sm:order-none sm:mx-0 sm:w-auto">
        <NavItem to="/">Race</NavItem>
        <NavItem to="/leaderboard">Leaderboard</NavItem>
        <NavItem to="/profile">Profile</NavItem>
      </nav>
      <div className="ml-auto flex items-center gap-1">
        <NameChip />
        <button
          type="button"
          onClick={toggleTheme}
          aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
          className="rounded-lg p-2 text-muted transition hover:bg-surface-2 hover:text-ink"
        >
          <svg viewBox="0 0 20 20" className="size-4" aria-hidden="true">
            {theme === 'dark' ? (
              <g fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
                <circle cx="10" cy="10" r="3.5" />
                <path d="M10 2v2M10 16v2M2 10h2M16 10h2M4.3 4.3l1.4 1.4M14.3 14.3l1.4 1.4M4.3 15.7l1.4-1.4M14.3 5.7l1.4-1.4" />
              </g>
            ) : (
              <path d="M16.5 12.5A7 7 0 017.5 3.5a7 7 0 109 9z" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
            )}
          </svg>
        </button>
      </div>
    </header>
  )
}
