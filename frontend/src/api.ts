import { initializeApp } from 'firebase/app'
import { connectAuthEmulator, getAuth } from 'firebase/auth'
import { connectDatabaseEmulator, getDatabase } from 'firebase/database'

const projectId = import.meta.env.VITE_FIREBASE_PROJECT || 'demo-machineiot'
export const emulator = import.meta.env.VITE_FIREBASE_EMULATOR === 'true' || (import.meta.env.DEV && projectId === 'demo-machineiot')
const app = initializeApp({
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY || 'machineiot-emulator',
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || projectId + '.firebaseapp.com',
  databaseURL: import.meta.env.VITE_FIREBASE_DATABASE_URL || 'https://' + projectId + '-default-rtdb.firebaseio.com',
  projectId,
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
