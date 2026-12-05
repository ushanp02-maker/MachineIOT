import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Link, NavLink, Navigate, Outlet, Route, Routes, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { onAuthStateChanged, createUserWithEmailAndPassword, sendEmailVerification, sendPasswordResetEmail, signInWithEmailAndPassword, signOut, type User } from 'firebase/auth'
import { Activity, ArrowRight, Bell, Building2, CalendarDays, ChevronDown, ChevronRight, CircleUserRound, ClipboardList, Cpu, FileBarChart2, Gauge, LayoutDashboard, LogOut, Menu, Radio, Settings as SettingsIcon, Shield, Users, Waves, Zap } from 'lucide-react'
import { api, auth, emulator } from './api'
import { type Membership, type Profile } from './domain'
import { Action, ActionForm, Brand, Empty, ErrorBox, Field, Page, Panel, useData } from './ui'
import { MachineDetail, MachineForm, Machines, Overview } from './monitor'
import { Calibration, Devices, Employees, Maintenance, Notifications, Platform, Predictions, Reports, Settings } from './workflows'
import './style.css'

const productNav = [
  { label: 'MONITORING', links: [
    { name:'Overview', to:'/overview', icon:LayoutDashboard }, { name:'Machines', to:'/machines', icon:Cpu },
    { name:'IoT devices', to:'/devices', icon:Radio }, { name:'AI predictions', to:'/predictions', icon:Zap },
    { name:'Calibration', to:'/calibration', icon:Waves },
  ]},
  { label: 'OPERATIONS', links: [
    { name:'Maintenance tasks', to:'/maintenance', icon:ClipboardList }, { name:'Calendar', to:'/calendar', icon:CalendarDays },
    { name:'Maintenance records', to:'/records', icon:FileBarChart2 }, { name:'Reports', to:'/reports', icon:Gauge },
    { name:'Notifications', to:'/notifications', icon:Bell },
  ]},
  { label: 'ADMINISTRATION', links: [
    { name:'Employees', to:'/employees', icon:Users, admin:true }, { name:'Settings', to:'/settings', icon:SettingsIcon },
  ]},
]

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
      {user && !user.emailVerified ? <div className="verify"><p>Verify {user.email} using the link sent to your inbox. In emulator mode, open the verification URL printed in the Firebase terminal.</p>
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
  const section = groups.flatMap(group => group.links).find(x => location.pathname === x.to || location.pathname.startsWith(x.to + '/'))?.name || 'Profile'
  return <div className="shell">
    {mobile && <button className="shade" aria-label="Close menu" onClick={() => setMobile(false)} />}
    <aside className={'sidebar ' + (mobile ? 'shown' : '')}><Link to={platform ? '/platform/overview' : '/overview'} className="sidebar-brand"><Brand /></Link>
      <div className="workspace-switch"><div className="workspace-icon"><Building2 size={17} /></div><div><small>{platform ? 'System administration' : 'Company workspace'}</small>
        {platform ? <strong>MachineIOT Platform</strong> : <select aria-label="Company workspace" value={company?.id} onChange={e => select(e.target.value)}>{profile.memberships.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}</select>}</div><ChevronDown size={14} /></div>
      <nav>{groups.map(group => <div className="nav-group" key={group.label}><h2>{group.label}</h2>{group.links.filter(link => !('admin' in link) || company?.role === 'ADMIN').map(({ name, to, icon: Icon }) =>
        <NavLink key={to} to={to} onClick={() => setMobile(false)}><Icon size={17} />{name}</NavLink>)}</div>)}</nav>
      <div className="sidebar-bottom">{profile.platformAdmin && <Link to={platform ? '/overview' : '/platform/overview'}><Shield size={16} />{platform ? 'Company workspace' : 'Platform workspace'}</Link>}
        <Link to="/profile"><CircleUserRound size={16} /> Profile</Link><button onClick={() => void signOut(auth)}><LogOut size={16} /> Sign out</button></div>
    </aside>
    <div className="workspace"><header className="topbar"><div className="crumb"><button className="icon-button mobile-menu" onClick={() => setMobile(true)} aria-label="Open menu"><Menu size={21} /></button><span>Workspace</span><ChevronRight size={14} /><strong>{section}</strong></div>
      <div className="top-actions">{!platform && <Link to="/notifications" className="icon-button" aria-label="Notifications"><Bell size={19} /></Link>}
        <Link to="/profile" className="avatar" aria-label="Profile">{profile.email.slice(0, 2).toUpperCase()}</Link></div></header><Outlet /></div>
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
      <Route path="/overview" element={<Overview key={company.id} company={company} />} />
      <Route path="/machines" element={<Machines key={company.id} company={company} />} />
      <Route path="/machines/new" element={<MachineForm company={company} save={id => navigate('/machines/' + id)} />} />
      <Route path="/machines/:machine/edit" element={<MachineForm company={company} save={id => navigate('/machines/' + id)} />} />
      <Route path="/machines/:machine" element={<MachineDetail key={company.id} company={company} archive={() => navigate('/machines')} />} />
      <Route path="/machines/:machine/signals/:sensor" element={<MachineDetail key={company.id} company={company} archive={() => navigate('/machines')} />} />
      <Route path="/devices" element={<Devices key={company.id} company={company} />} />
      <Route path="/calibration" element={<Calibration key={company.id} company={company} />} />
      <Route path="/predictions" element={<Predictions company={company} />} />
      <Route path="/maintenance" element={<Maintenance key={company.id + '-tasks'} company={company} profile={profile} section="tasks" />} />
      <Route path="/calendar" element={<Maintenance key={company.id + '-calendar'} company={company} profile={profile} section="calendar" />} />
      <Route path="/records" element={<Maintenance key={company.id + '-records'} company={company} profile={profile} section="records" />} />
      <Route path="/reports" element={<Reports company={company} />} />
      <Route path="/notifications" element={<Notifications company={company} />} />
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
