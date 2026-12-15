import { initializeApp } from 'firebase/app'
import { connectAuthEmulator, getAuth } from 'firebase/auth'
import { connectDatabaseEmulator, getDatabase } from 'firebase/database'

const mode = import.meta.env.VITE_FIREBASE_MODE || 'local'
const projectId = import.meta.env.VITE_FIREBASE_PROJECT || 'demo-machineiot'
export const emulator = mode === 'local'
if (!emulator && (mode !== 'cloud' || projectId.startsWith('demo-') ||
    import.meta.env.VITE_FIREBASE_EMULATOR === 'true' || !import.meta.env.VITE_FIREBASE_API_KEY ||
    !import.meta.env.VITE_FIREBASE_AUTH_DOMAIN ||
    !/^https:\/\/[a-z0-9-]+(?:[.][a-z0-9-]+)?[.](?:firebaseio[.]com|firebasedatabase[.]app)\/?$/.test(import.meta.env.VITE_FIREBASE_DATABASE_URL || ''))) {
  throw new Error('Invalid cloud Firebase configuration. Set the Firebase Web app configuration and disable emulator settings.')
}
if (emulator && !projectId.startsWith('demo-')) throw new Error('Local mode requires a demo Firebase project.')
const app = initializeApp({
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY || 'machineiot-emulator',
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || projectId + '.firebaseapp.com',
  databaseURL: import.meta.env.VITE_FIREBASE_DATABASE_URL || 'https://' + projectId + '-default-rtdb.firebaseio.com',
  projectId,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
})
export const auth = getAuth(app)
export const realtime = getDatabase(app)
if (emulator) {
  const host = import.meta.env.VITE_FIREBASE_EMULATOR_HOST || window.location.hostname
  connectAuthEmulator(auth, 'http://' + host + ':9099', { disableWarnings: true })
  connectDatabaseEmulator(realtime, host, 9000)
}

export async function api<T>(path: string, company?: string, method = 'GET', body?: unknown): Promise<T> {
  const token = await auth.currentUser?.getIdToken()
  const response = await fetch((import.meta.env.VITE_API_BASE || '') + '/api' + path, {
    method,
    headers: {
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
      ...(company ? { 'X-Company': company } : {}),
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  })
  if (!response.ok) {
    const data = await response.json().catch(() => ({}))
    throw new Error(data.detail || data.message || `Request failed (${response.status})`)
  }
  const raw = await response.text()
  return (raw ? JSON.parse(raw) : undefined) as T
}
