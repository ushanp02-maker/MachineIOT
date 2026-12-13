import { describe, expect, it, vi } from 'vitest'
import { UsbFrames, UsbMonitor, webSerial, type UsbPort } from './usb-serial'

const encoder = new TextEncoder()
const identity = { protocol: 1, hardware: 'ESP32-AABBCCDDEEFF', firmware: 'monitoring-0.4' }

class MockBoard {
  private controller!: ReadableStreamDefaultController<Uint8Array>
  private readonly session = 'A'.repeat(32)
  private saved?: { ssid: string; origin: string; temperature?: boolean }
  private staged = false
  private wifiState = 'disconnected'
  private closes = 0
  private firstHello = true
  readonly commands: string[] = []

  port(): UsbPort {
    const readable = new ReadableStream<Uint8Array>({ start: controller => { this.controller = controller } })
    const writable = new WritableStream<Uint8Array>({ write: async bytes => {
      const frame = JSON.parse(new TextDecoder().decode(bytes).slice(5))
      const { command, input } = frame
      this.commands.push(command)
      if (command === 'hello' && this.firstHello) { this.firstHello = false; return }
      if (command === 'wait') return
      const reply: Record<string, unknown> = { id: frame.id, ok: true, message: 'Accepted' }
      if (command === 'hello') Object.assign(reply, identity)
      else if (command === 'begin') Object.assign(reply, identity, this.saved, { session: this.session, configured: !!this.saved })
      else if (frame.session !== this.session) Object.assign(reply, { ok: false, message: 'Expired session' })
      else if (command === 'wifi') this.wifiState = input.password === 'synthetic-test-password' ? 'connected' : 'failed'
      else if (command === 'status') reply.wifiState = this.wifiState
      else if (command === 'backend' && input.origin !== 'http://192.168.1.12:8086') Object.assign(reply, { ok: false, message: 'Backend unreachable' })
      else if (command === 'pair') {
        this.staged = input.code === 'synthetic-valid-code'
        if (!this.staged) Object.assign(reply, { ok: false, message: 'Pairing rejected' })
      } else if (command === 'save') {
        if (!this.staged || (this.saved && !input.confirm)) Object.assign(reply, { ok: false, message: 'Pair and confirm first' })
        else this.saved = { ssid: input.ssid, origin: input.origin, temperature: input.temperature }
      }
      const result = encoder.encode('boot diagnostic\nMIOT ' + JSON.stringify(reply) + '\r\n')
      this.controller.enqueue(result.slice(0, 27))
      this.controller.enqueue(result.slice(27))
    } })
    return {
      readable, writable,
      open: async options => { expect(options.baudRate).toBe(115200) },
      close: async () => { this.closes++ },
    }
  }

  unplug() { this.controller.error(new Error('USB unplugged')) }
  get closedPorts() { return this.closes }
}

describe('USB serial provisioning', () => {
  it('filters diagnostics, malformed JSON, oversized frames and handles split frames', () => {
    const parser = new UsbFrames()
    expect(parser.read(encoder.encode('password diagnostic\nMIOT {\n' + 'x'.repeat(6900) + '\nMI'))).toEqual([])
    expect(parser.read(encoder.encode('OT {"id":7,"ok":true,"message":"Ready"}\r\n'))).toEqual([
      { id: 7, ok: true, message: 'Ready' },
    ])
  })

  it('exposes Web Serial only in supported secure contexts', () => {
    vi.stubGlobal('navigator', {})
    vi.stubGlobal('isSecureContext', true)
    expect(webSerial()).toBeUndefined()
    vi.stubGlobal('navigator', { serial: {} })
    expect(webSerial()).toBeDefined()
    vi.stubGlobal('isSecureContext', false)
    expect(webSerial()).toBeUndefined()
    vi.unstubAllGlobals()
  })

  it('retries after reset and can apply and read back configuration without leaking credentials', async () => {
    const board = new MockBoard()
    const link = new UsbMonitor(board.port(), vi.fn())
    await link.open()
    expect(await link.identify()).toMatchObject(identity)
    expect(board.commands.filter(command => command === 'hello')).toHaveLength(2)
    expect((await link.begin()).configured).toBe(false)
    const settings = { ssid: 'Hotspot', password: 'synthetic-test-password', origin: 'http://192.168.1.12:8086', temperature: false }
    await link.send('wifi', { ...settings, password: 'wrong' })
    expect((await link.send('status')).wifiState).toBe('failed')
    await link.send('wifi', settings)
    expect((await link.send('status')).wifiState).toBe('connected')
    await expect(link.send('backend', { origin: 'http://127.0.0.1:8086' })).rejects.toThrow('Backend unreachable')
    await link.send('backend', settings)
    await expect(link.send('pair', { code: 'expired' })).rejects.toThrow('Pairing rejected')
    await link.send('pair', { ...settings, code: 'synthetic-valid-code' })
    await link.send('save', settings)
    await link.close(false)

    const reopened = new UsbMonitor(board.port(), vi.fn())
    await reopened.open()
    const reply = await reopened.begin()
    expect(reply).toMatchObject({ configured: true, ssid: 'Hotspot', origin: settings.origin, temperature: false })
    expect(JSON.stringify(reply)).not.toContain(settings.password)
    expect(JSON.stringify(reply)).not.toContain('synthetic-valid-code')
    await expect(reopened.send('save', { ...settings, origin: 'https://new.example' })).rejects.toThrow('confirm')
    await reopened.close(true)
    expect(board.commands.at(-1)).toBe('end')
    expect(board.closedPorts).toBe(2)
  })

  it('rejects a pending command when a cable is unplugged', async () => {
    const board = new MockBoard()
    const lost = vi.fn()
    const link = new UsbMonitor(board.port(), lost)
    await link.open()
    const result = expect(link.send('wait')).rejects.toThrow('did not respond')
    board.unplug()
    await result
    expect(lost).toHaveBeenCalledOnce()
    await link.close(false)
  })
})
