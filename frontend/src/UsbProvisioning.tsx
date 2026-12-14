import { useEffect, useRef, useState } from 'react'
import { UsbMonitor, webSerial, type UsbReply } from './usb-serial'
import { Action, ErrorBox, Panel } from './ui'

const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

type Settings = {
  ssid: string; password: string; origin: string; rootCa: string; interval: string
  localHttp: boolean; openNetwork: boolean; vibration: boolean; temperature: boolean; microphone: boolean
}

const defaults: Settings = {
  ssid: '', password: '', origin: '', rootCa: '', interval: '5000',
  localHttp: false, openNetwork: false, vibration: true, temperature: false, microphone: false,
}

export function UsbProvisioning({ deviceId, hardwareId, pairingCode, issueCode, consumeCode, saved }: {
  deviceId: string; hardwareId?: string; pairingCode?: string
  issueCode: () => Promise<void>; consumeCode: () => void; saved: () => void
}) {
  const link = useRef<UsbMonitor>(undefined)
  const operation = useRef(false)
  const statusTask = useRef<Promise<void>>(undefined)
  const [settings, setSettings] = useState(defaults)
  const [device, setDevice] = useState<UsbReply>()
  const [connected, setConnected] = useState(false)
  const [busy, setBusy] = useState(false)
  const [showPassword, setShowPassword] = useState(false)
  const [override, setOverride] = useState(false)
  const [code, setCode] = useState<string>()
  const [networks, setNetworks] = useState<string[]>([])
  const [message, setMessage] = useState('Serial disconnected.')
  const [error, setError] = useState('')

  useEffect(() => () => { void link.current?.close(true); link.current = undefined }, [])
  useEffect(() => {
    if (!connected || busy) return
    const timer = window.setInterval(() => {
      if (!link.current || operation.current || statusTask.current) return
      const active = link.current
      statusTask.current = active.send('status', {}, 3000)
        .then(reply => { if (link.current === active) setDevice(reply) })
        .catch(() => {})
        .finally(() => { statusTask.current = undefined })
    }, 8000)
    return () => window.clearInterval(timer)
  }, [connected, busy])

  function update<K extends keyof Settings>(key: K, value: Settings[K]) {
    setSettings(previous => ({ ...previous, [key]: value }))
  }

  async function run(task: () => Promise<void>) {
    if (operation.current) return
    operation.current = true
    setError('')
    setBusy(true)
    try {
      if (statusTask.current) await statusTask.current
      await task()
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'USB provisioning failed.')
    } finally { operation.current = false; setBusy(false) }
  }

  function release() {
    const active = link.current
    link.current = undefined
    setConnected(false)
    setDevice(undefined)
    setOverride(false)
    setShowPassword(false)
    setNetworks([])
    setSettings(current => ({ ...current, password: '' }))
    return active
  }

  async function connect() {
    const serial = webSerial()
    if (!serial) return
    let port
    try { port = await serial.requestPort() } catch { throw new Error('No serial port selected or access was denied.') }
    const active = new UsbMonitor(port, () => {
      if (link.current !== active) return
      release()
      void active.close(false)
      setMessage('USB connection lost. Reconnect to continue.')
    })
    link.current = active
    try {
      try { await active.open() } catch { throw new Error('Could not open COM port. Close Arduino Serial Monitor and reconnect.') }
      setMessage('Waiting for the ESP32 to restart and identify itself…')
      const identity = await active.identify()
      if (hardwareId && identity.hardware !== hardwareId) throw new Error('This ESP32 does not match the registered hardware identifier.')
      const status = await active.begin()
      if (link.current !== active) return
      setDevice(status)
      setSettings({
        ...defaults, ssid: status.ssid || '', origin: status.origin || '',
        interval: String(status.interval || 5000), localHttp: status.localHttp === true,
        vibration: status.vibration !== false, temperature: status.temperature === true, microphone: status.microphone === true,
      })
      setConnected(true)
      setMessage('USB session ready. Test Wi-Fi and the backend before saving.')
    } catch (failure) {
      if (link.current === active) release()
      await active.close(true)
      throw failure
    }
  }

  async function perform(command: 'wifi' | 'backend' | 'pair' | 'save' | 'scan') {
    const active = link.current
    if (!active) return
    if (command !== 'wifi' && command !== 'scan') {
      let origin
      try { origin = new URL(settings.origin.trim()) } catch { throw new Error('Enter the backend origin with http:// or https://.') }
      if (origin.hostname === 'localhost' || origin.hostname.endsWith('.localhost') ||
          origin.hostname.startsWith('127.') || origin.hostname === '[::1]') {
        throw new Error('Use the laptop’s LAN IPv4 address or the backend HTTPS hostname.')
      }
    }
    const input = { ...settings, deviceId, confirm: override, ...(command === 'pair' ? { code: code ?? pairingCode ?? '' } : {}) }
    if (command === 'wifi') setMessage('Testing Wi-Fi on the ESP32…')
    const result = await active.send(command, command === 'scan' ? {} : input)
    if (command === 'wifi') {
      for (let attempt = 0; attempt < 24; attempt++) {
        const state = await active.send('status')
        setDevice(state)
        if (state.wifiState === 'connected') {
          setMessage('ESP32 connected to Wi-Fi.')
          return
        }
        if (state.wifiState === 'failed') break
        await delay(950)
      }
      throw new Error('ESP32 could not join Wi-Fi. Verify the SSID, password, and 2.4 GHz hotspot mode.')
    }
    setMessage(result.message)
    if (command === 'scan') {
      for (let attempt = 0; attempt < 20; attempt++) {
        const scan = await active.send('networks')
        if (!scan.pending) {
          setNetworks([...new Set(scan.networks || [])])
          setMessage(scan.message)
          return
        }
        await delay(750)
      }
      throw new Error('The network scan timed out. Enter the SSID manually.')
    }
    if (command === 'pair') {
      setCode(undefined)
      consumeCode()
    }
    if (command === 'save') {
      release()
      saved()
      await active.close(false)
    } else {
      setDevice(await active.send('status'))
    }
  }

  return <Panel title="Configure ESP32 via USB">
    <div className="callout">
      <p role="status">{message}</p>
      <ErrorBox error={error} />
      <div className="inline-actions">
        <button type="button" className="button primary" disabled={busy || connected || !webSerial()} onClick={() => void run(connect)}>Connect serial device</button>
        <button type="button" className="button secondary" disabled={!connected || busy} onClick={() => void run(async () => {
          await release()?.close(true)
          setMessage('Serial disconnected.')
        })}>Disconnect serial device</button>
      </div>
      {!webSerial() && <p>Use desktop Chrome or Edge at localhost or on HTTPS. The ESP32 Wi-Fi setup portal remains available.</p>}
      {device && <p><strong>{device.hardware}</strong> · {device.firmware} · Wi-Fi {device.wifiState} · {device.pairing}</p>}
      {connected && <fieldset disabled={busy} className="usb-fields">
        <label className="field">Device UUID<input value={deviceId} readOnly /></label>
        <label className="field">Wi-Fi SSID<input value={settings.ssid} onChange={event => update('ssid', event.target.value)} /></label>
        <div className="inline-actions">
          <button type="button" className="button secondary small" onClick={() => void run(() => perform('scan'))}>Scan Wi-Fi</button>
          {networks.length > 0 && <select aria-label="Discovered Wi-Fi network" value="" onChange={event => update('ssid', event.target.value)}>
            <option value="">Choose a network</option>{networks.map(ssid => <option key={ssid}>{ssid}</option>)}
          </select>}
        </div>
        <label className="field">Wi-Fi password<input type={showPassword ? 'text' : 'password'} autoComplete="off" value={settings.password} onChange={event => update('password', event.target.value)} /></label>
        <label><input type="checkbox" checked={showPassword} onChange={event => setShowPassword(event.target.checked)} /> Show Wi-Fi password</label>
        <label><input type="checkbox" checked={settings.openNetwork} onChange={event => update('openNetwork', event.target.checked)} /> Open network</label>
        <label className="field">Backend origin<input placeholder="http://192.168.40.19:8086" value={settings.origin} onChange={event => update('origin', event.target.value)} /></label>
        <small>On Windows, run <code>ipconfig</code> and use the IPv4 address of the adapter connected to the phone hotspot. The ESP32 needs the laptop’s LAN address.</small>
        <label><input type="checkbox" checked={settings.localHttp} onChange={event => update('localHttp', event.target.checked)} /> Allow development HTTP on a trusted LAN</label>
        <label className="field">HTTPS root CA (PEM)<textarea value={settings.rootCa} onChange={event => update('rootCa', event.target.value)} /></label>
        <label className="field">Pairing code<input type="password" autoComplete="off" value={code ?? pairingCode ?? ''} onChange={event => setCode(event.target.value)} /></label>
        <Action run={async () => { await issueCode(); setCode(undefined) }}>Issue fresh pairing code</Action>
        <label className="field">Telemetry interval (ms)<input type="number" min="1000" max="60000" value={settings.interval} onChange={event => update('interval', event.target.value)} /></label>
        {([['vibration', 'MPU6050 vibration'], ['temperature', 'DS18B20 temperature'], ['microphone', 'INMP441 microphone']] as const).map(([key, label]) =>
          <label key={key}><input type="checkbox" checked={settings[key]} onChange={event => update(key, event.target.checked)} /> {label}</label>)}
        {device?.configured && <label><input type="checkbox" checked={override} onChange={event => setOverride(event.target.checked)} /> Confirm replacing the saved settings or rotating the pairing credential</label>}
        <div className="inline-actions">
          {([['wifi', 'Test Wi-Fi'], ['backend', 'Test backend'], ['pair', 'Pair device'], ['save', 'Save configuration and restart']] as const).map(([command, title]) =>
            <button type="button" key={command} className={'button ' + (command === 'save' ? 'primary' : 'secondary')} disabled={(command === 'pair' || command === 'save') && device?.configured && !override} onClick={() => void run(() => perform(command))}>{title}</button>)}
        </div>
      </fieldset>}
    </div>
  </Panel>
}
