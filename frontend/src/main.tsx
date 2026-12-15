import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Link, NavLink, Navigate, Outlet, Route, Routes, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { onAuthStateChanged, createUserWithEmailAndPassword, sendEmailVerification, sendPasswordResetEmail, signInWithEmailAndPassword, signOut, type User } from 'firebase/auth'
import { Activity, ArrowRight, Building2, ChevronRight, ClipboardList, Cpu, LayoutDashboard, Menu, Radio, Shield } from 'lucide-react'
import { api, auth, emulator } from './api'
import { type Membership, type Profile } from './domain'
import { Action, ActionForm, Brand, Empty, ErrorBox, Field, Page, Panel, useData } from './ui'
import { MachineDetail, MachineForm, Machines } from './monitor'
import { Calibration, Devices, Employees, Maintenance, Notifications, Platform, Predictions, Reports, Settings } from './workflows'
import { Dashboard, History } from './monitor-workspace'
import './style.css'

const productNav = [{ label: 'WORKSPACE', links: [
  { name: 'Dashboard', to: '/overview', icon: LayoutDashboard },
  { name: 'Machines & Devices', to: '/machines', icon: Cpu },
  { name: 'Maintenance & History', to: '/maintenance', icon: ClipboardList },
]}]

const machineTabs = [
  { name: 'Machines', to: '/machines' }, { name: 'Devices', to: '/devices' }, { name: 'Baseline learning', to: '/calibration' },
]
const maintenanceTabs = [
  { name: 'History', to: '/maintenance' }, { name: 'Tasks', to: '/maintenance/tasks' },
  { name: 'Calendar', to: '/calendar' }, { name: 'Records', to: '/records' },
  { name: 'Reports', to: '/reports' }, { name: 'Warnings', to: '/notifications' },
]

function WorkspaceArea({ kind, children }: { kind: 'machines' | 'maintenance'; children: React.ReactNode }) {
  const tabs = kind === 'machines' ? machineTabs : maintenanceTabs
  return <Page title={kind === 'machines' ? 'Machines & Devices' : 'Maintenance & History'}>
    <nav className="workspace-tabs" aria-label="Page sections">{tabs.map(tab =>
      <NavLink end={tab.to !== '/machines'} key={tab.to} to={tab.to}>{tab.name}</NavLink>)}</nav>
    <div className="workspace-embedded">{children}</div>
  </Page>
}

const platformNav = [{ label: 'PLATFORM', links: [
  { name:'Overview', to:'/platform/overview', icon:LayoutDashboard },
  { name:'Companies', to:'/platform/companies', icon:Building2 },
  { name:'Devices', to:'/platform/devices', icon:Radio },
  { name:'System status', to:'/platform/status', icon:Activity },
  { name:'Audit logs', to:'/platform/audit', icon:Shield },
]}]

function Landing({ user }: { user: User | null }) {
  return <div className="landing">
    <header><Brand /><nav>{user ? <Link className="button primary" to="/overview">Open workspace <ArrowRight size={16} /></Link> :
      <><Link className="button secondary" to="/login">Sign in</Link><Link className="button primary" to="/register">Register company</Link></>}</nav></header>
    <main><div className="landing-copy"><div className="landing-symbol"><Activity size={35} /></div>
      <h1>Industrial machine monitoring and predictive maintenance</h1>
      <p>Track temperature, vibration, and acoustic signals. Investigate changing machine conditions and schedule maintenance from one workspace.</p>
      <Link className="button primary" to={user ? '/overview' : '/register'}>{user ? 'Open workspace' : 'Create company workspace'}<ArrowRight size={17} /></Link>
    </div><div className="landing-graphic" aria-hidden="true"><div className="graphic-grid" /><Activity size={230} strokeWidth={0.8} /></div></main>
  </div>
}

function AuthPage({ mode, user }: { mode: 'login' | 'register' | 'reset' | 'join'; user: User | null }) {
  const navigate = useNavigate()
  const [search] = useSearchParams()
  const [note, setNote] = useState('')
  const [hasAccount, setHasAccount] = useState(false)
  const title = { login: 'Sign in', register: 'Register your company', reset: 'Reset password', join: 'Accept company invitation' }[mode]
  if (mode === 'login' && user?.emailVerified) return <Navigate to="/overview" replace />
  const needsIdentity = !user && mode !== 'reset'
  return <div className="auth-page"><div className="auth-side"><Link to="/"><Brand /></Link><div><Activity size={70} strokeWidth={1.1} /><h2>Machine condition monitoring</h2><p>Live telemetry, diagnostics, and maintenance planning for your fleet.</p></div></div>
    <main className="auth-main"><Link className="mobile-brand" to="/"><Brand /></Link><div className="auth-card">
      <h1>{title}</h1>{emulator && <div className="pill">Local Firebase emulator</div>}
      {note && <p className="success" role="status">{note}</p>}
      {user && !user.emailVerified ? <div className="verify"><p>Verify {user.email} using the link sent to your inbox.{emulator && ' In emulator mode, open the verification URL printed in the Firebase terminal.'}</p>
        <Action run={async () => { await sendEmailVerification(user); setNote('Verification link sent.') }}>Resend verification</Action>
        <Action run={async () => { await user.reload(); await user.getIdToken(true); window.location.reload() }}>I verified my email</Action>
        <Action run={() => signOut(auth)}>Sign out</Action></div> :
        <ActionForm label={title} submit={async fields => {
          if (mode === 'reset') { await sendPasswordResetEmail(auth, fields.email); setNote('Password reset requested. Check your email.'); return }
          if (needsIdentity) {
            if (mode === 'login' || hasAccount) await signInWithEmailAndPassword(auth, fields.email, fields.password)
            else {
              const result = await createUserWithEmailAndPassword(auth, fields.email, fields.password)
              await sendEmailVerification(result.user)
              setNote('Verify your email to continue.')
              return
            }
            if (!auth.currentUser?.emailVerified) return
          }
          if (mode === 'register') { await api('/companies', undefined, 'POST', { name: fields.company }); window.location.assign('/overview'); return }
          if (mode === 'join') { await api('/invitations/accept', undefined, 'POST', { code: fields.code }); window.location.assign('/overview'); return }
          navigate('/overview')
        }}>
          {(needsIdentity || mode === 'reset') && <Field label="Email address" name="email" type="email" required />}
          {needsIdentity && <Field label="Password" name="password" type="password" required />}
          {mode === 'register' && <Field label="Company name" name="company" required />}
          {mode === 'join' && <Field label="Invitation code" name="code" initial={search.get('code')} required />}
        </ActionForm>}
      <div className="auth-links">
        {(mode === 'register' || mode === 'join') && !user && <button className="link-action" onClick={() => setHasAccount(!hasAccount)}>{hasAccount ? 'Create an account' : 'Use an existing account'}</button>}
        {mode !== 'login' && <Link to="/login">Sign in</Link>}
        {mode === 'login' && <><Link to="/reset">Forgot password?</Link><Link to="/register">Register company</Link><Link to="/join">Accept invitation</Link></>}
      </div>
    </div></main></div>
}

function Shell({ profile, company, select }: { profile: Profile; company?: Membership; select: (id: string) => void }) {
  const location = useLocation()
  const platform = location.pathname.startsWith('/platform')
  const [mobile, setMobile] = useState(false)
  const groups = platform ? platformNav : productNav
  const path = location.pathname
  const active = ['/devices', '/calibration'].includes(path) || path.startsWith('/machines') ? '/machines'
    : maintenanceTabs.some(tab => path === tab.to) || path === '/predictions' ? '/maintenance' : path
  const section = groups.flatMap(group => group.links).find(x => active === x.to)?.name || 'Account'

  return <div className="shell">
    {mobile && <button className="shade" aria-label="Close menu" onClick={() => setMobile(false)} />}
    <aside className={'sidebar ' + (mobile ? 'shown' : '')}><Link to={platform ? '/platform/overview' : '/overview'} className="sidebar-brand"><Brand /></Link>
      <nav>{groups.map(group => <div className="nav-group" key={group.label}><h2>{group.label}</h2>{group.links.map(({ name, to, icon: Icon }) =>
        <Link key={to} className={active === to ? 'active' : undefined} aria-current={active === to ? 'page' : undefined} to={to} onClick={() => setMobile(false)}><Icon size={17} />{name}</Link>)}</div>)}</nav>
    </aside>
    <div className="workspace"><header className="topbar"><div className="crumb"><button className="icon-button mobile-menu" onClick={() => setMobile(true)} aria-label="Open menu"><Menu size={21} /></button><span>Workspace</span><ChevronRight size={14} /><strong>{section}</strong></div>
      <div className="top-actions">
        {!platform && !!profile.memberships.length && <select aria-label="Company workspace" value={company?.id} onChange={event => select(event.target.value)}>
          {profile.memberships.map(member => <option key={member.id} value={member.id}>{member.name}</option>)}
        </select>}
        <details className="account-menu"><summary className="avatar" aria-label="Account menu">{profile.email.slice(0, 2).toUpperCase()}</summary>
          <div><Link to="/profile" onClick={event => { const menu = event.currentTarget.closest("details"); if (menu) menu.open = false }}>Profile</Link>
            {company && <Link to="/settings">Company settings</Link>}
            {company?.role === 'ADMIN' && <Link to="/employees">Employees</Link>}
            {profile.platformAdmin && <Link to={platform ? '/overview' : '/platform/overview'}>{platform ? 'Company workspace' : 'Platform workspace'}</Link>}
            <button onClick={() => void signOut(auth)}>Sign out</button>
          </div>
        </details>
      </div></header><Outlet /></div>
  </div>
}

function ProfilePage({ profile, company }: { profile: Profile; company?: Membership }) {
  return <Page title="User profile"><Panel title="Account"><div className="callout"><strong>{profile.email}</strong><p>{company?.name} {company ? '· ' + company.role : ''}</p><p>Email verified</p>
    <div className="inline-actions"><Action run={() => sendPasswordResetEmail(auth, profile.email)}>Send password reset</Action><Action run={() => signOut(auth)}>Sign out</Action></div></div></Panel></Page>
}

function PlatformSection() { const { section } = useParams(); return <Platform section={section || 'overview'} /> }

function Protected({ user }: { user: User }) {
  const account = useData<Profile>(user.emailVerified ? '/me' : '')
  const [active, setActive] = useState(() => localStorage.getItem('machineiot-company') || '')
  const navigate = useNavigate()
  if (!user.emailVerified) return <AuthPage mode="login" user={user} />
  if (account.loading) return <div className="center"><Empty>Loading workspace…</Empty></div>
  if (account.error) return <div className="center"><ErrorBox error={account.error} /><Action run={async () => account.refresh()}>Retry</Action><Action run={() => signOut(auth)}>Sign out</Action></div>
  const profile = account.data
  if (!profile) return null
  const company = profile.memberships.find(m => m.id === active) || profile.memberships[0]
  if (!company && !profile.platformAdmin) return <div className="center"><Brand /><Empty>Your verified account does not belong to a company yet.</Empty>
    <div className="inline-actions"><Link to="/register" className="button primary">Register company</Link><Link to="/join" className="button secondary">Accept invitation</Link><Action run={() => signOut(auth)}>Sign out</Action></div></div>
  function select(id: string) { setActive(id); localStorage.setItem('machineiot-company', id); navigate('/overview') }
  return <Routes><Route element={<Shell profile={profile} company={company} select={select} />}>
    {company && <>
      <Route path="/overview" element={<Dashboard key={company.id} company={company} />} />
      <Route path="/machines" element={<WorkspaceArea kind="machines"><Machines key={company.id} company={company} /></WorkspaceArea>} />
      <Route path="/machines/new" element={<WorkspaceArea kind="machines"><MachineForm company={company} save={id => navigate('/machines/' + id)} /></WorkspaceArea>} />
      <Route path="/machines/:machine/edit" element={<WorkspaceArea kind="machines"><MachineForm company={company} save={id => navigate('/machines/' + id)} /></WorkspaceArea>} />
      <Route path="/machines/:machine" element={<WorkspaceArea kind="machines"><MachineDetail key={company.id} company={company} archive={() => navigate('/machines')} /></WorkspaceArea>} />
      <Route path="/machines/:machine/signals/:sensor" element={<WorkspaceArea kind="machines"><MachineDetail key={company.id} company={company} archive={() => navigate('/machines')} /></WorkspaceArea>} />
      <Route path="/devices" element={<WorkspaceArea kind="machines"><Devices key={company.id} company={company} /></WorkspaceArea>} />
      <Route path="/calibration" element={<WorkspaceArea kind="machines"><Calibration key={company.id} company={company} /></WorkspaceArea>} />
      <Route path="/predictions" element={<WorkspaceArea kind="maintenance"><Predictions company={company} /></WorkspaceArea>} />
      <Route path="/maintenance" element={<WorkspaceArea kind="maintenance"><History key={company.id} company={company} /></WorkspaceArea>} />
      <Route path="/maintenance/tasks" element={<WorkspaceArea kind="maintenance"><Maintenance key={company.id + '-tasks'} company={company} profile={profile} section="tasks" /></WorkspaceArea>} />
      <Route path="/calendar" element={<WorkspaceArea kind="maintenance"><Maintenance key={company.id + '-calendar'} company={company} profile={profile} section="calendar" /></WorkspaceArea>} />
      <Route path="/records" element={<WorkspaceArea kind="maintenance"><Maintenance key={company.id + '-records'} company={company} profile={profile} section="records" /></WorkspaceArea>} />
      <Route path="/reports" element={<WorkspaceArea kind="maintenance"><Reports company={company} /></WorkspaceArea>} />
      <Route path="/notifications" element={<WorkspaceArea kind="maintenance"><Notifications company={company} /></WorkspaceArea>} />
      <Route path="/employees" element={<Employees key={company.id} company={company} />} />
      <Route path="/settings" element={<Settings key={company.id} company={company} reload={account.refresh} />} />
    </>}
    <Route path="/profile" element={<ProfilePage profile={profile} company={company} />} />
    {profile.platformAdmin && <Route path="/platform/:section" element={<PlatformSection />} />}
    <Route path="*" element={<Navigate to={company ? '/overview' : '/platform/overview'} replace />} />
  </Route></Routes>
}

function App() {
  const [user, setUser] = useState<User | null | undefined>()
  useEffect(() => onAuthStateChanged(auth, setUser), [])
  if (user === undefined) return <div className="center"><Empty>Loading MachineIOT…</Empty></div>
  return <Routes>
    <Route path="/" element={<Landing user={user} />} />
    <Route path="/login" element={<AuthPage key="login" mode="login" user={user} />} />
    <Route path="/register" element={<AuthPage key="register" mode="register" user={user} />} />
    <Route path="/join" element={<AuthPage key="join" mode="join" user={user} />} />
    <Route path="/reset" element={<AuthPage key="reset" mode="reset" user={user} />} />
    <Route path="*" element={user ? <Protected key={user.uid} user={user} /> : <Navigate to="/login" replace />} />
  </Routes>
}

createRoot(document.getElementById('root')!).render(<BrowserRouter><App /></BrowserRouter>)
