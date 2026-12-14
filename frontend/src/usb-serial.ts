export type UsbReply = {
  id: number; ok: boolean; message: string; session?: string; protocol?: number
  hardware?: string; firmware?: string; configured?: boolean; wifiState?: string
  pairing?: string; ssid?: string; origin?: string; deviceId?: string; interval?: number
  localHttp?: boolean; vibration?: boolean; temperature?: boolean; microphone?: boolean
  pending?: boolean; networks?: string[]
}

export interface UsbPort {
  readable: ReadableStream<Uint8Array> | null
  writable: WritableStream<Uint8Array> | null
  open(options: { baudRate: number }): Promise<void>
  close(): Promise<void>
}

export function webSerial() {
  if (!globalThis.isSecureContext) return undefined
  return (navigator as Navigator & { serial?: { requestPort(): Promise<UsbPort> } }).serial
}

export class UsbFrames {
  private current = ''
  private discard = false
  private readonly decoder = new TextDecoder()

  read(bytes: Uint8Array): UsbReply[] {
    const frames: UsbReply[] = []
    for (const char of this.decoder.decode(bytes, { stream: true })) {
      if (char === '\n') {
        if (!this.discard && this.current.startsWith('MIOT ')) {
          try {
            const parsed = JSON.parse(this.current.slice(5))
            if (parsed && Number.isSafeInteger(parsed.id) && typeof parsed.ok === 'boolean' &&
                typeof parsed.message === 'string') frames.push(parsed as UsbReply)
          } catch { /* Boot text and malformed frames are ignored. */ }
        }
        this.current = ''
        this.discard = false
      } else if (!this.discard && char !== '\r') {
        if (this.current.length >= 6800) this.discard = true
        else this.current += char
      }
    }
    return frames
  }
}

export class UsbMonitor {
  private reader?: ReadableStreamDefaultReader<Uint8Array>
  private writer?: WritableStreamDefaultWriter<Uint8Array>
  private readTask?: Promise<void>
  private closed = false
  private nextId = 0
  private session = ''
  private pending?: { id: number; timer: ReturnType<typeof setTimeout>; finish: (reply?: UsbReply) => void }

  constructor(private readonly port: UsbPort, private readonly lost: () => void) {}

  async open() {
    await this.port.open({ baudRate: 115200 })
    if (this.closed || !this.port.readable || !this.port.writable) {
      await this.port.close()
      throw new Error('Serial port is unavailable.')
    }
    this.reader = this.port.readable.getReader()
    this.writer = this.port.writable.getWriter()
    this.readTask = this.read()
  }

  private async read() {
    const frames = new UsbFrames()
    try {
      while (!this.closed && this.reader) {
        const { done, value } = await this.reader.read()
        if (done) break
        for (const frame of frames.read(value)) {
          if (this.pending?.id === frame.id) this.pending.finish(frame)
        }
      }
    } catch { /* USB unplug and serial transport failures use the same cleanup. */ }
    if (!this.closed) {
      this.pending?.finish()
      this.lost()
    }
  }

  async identify() {
    for (let attempt = 0; attempt < 8 && !this.closed; attempt++) {
      let reply: UsbReply
      try { reply = await this.send('hello', {}, 1200) } catch { continue }
      if (reply.protocol === 1 && /^ESP32-[A-F0-9]{12}$/.test(reply.hardware || '') && reply.firmware) return reply
    }
    throw new Error('No compatible MachineIOT firmware answered. Check the COM port and close Arduino Serial Monitor.')
  }

  async begin() {
    const reply = await this.send('begin')
    if (!reply.session || !/^[A-F0-9]{32}$/.test(reply.session)) throw new Error('The device did not open a provisioning session.')
    this.session = reply.session
    return reply
  }

  send(command: string, input: Record<string, unknown> = {}, timeout = 18000): Promise<UsbReply> {
    if (this.closed || !this.writer || this.pending) return Promise.reject(new Error('The serial connection is unavailable or busy.'))
    const id = ++this.nextId
    const bytes = new TextEncoder().encode('MIOT ' + JSON.stringify({ id, command, session: this.session, input }) + '\n')
    if (bytes.length > 6800) return Promise.reject(new Error('The configuration is too large. Shorten the certificate bundle.'))
    const writer = this.writer
    return new Promise((resolve, reject) => {
      const finish = (reply?: UsbReply) => {
        if (this.pending?.id !== id) return
        clearTimeout(this.pending.timer)
        this.pending = undefined
        if (reply?.ok) resolve(reply)
        else reject(new Error(reply?.message || 'The device did not respond. Check the USB connection.'))
      }
      this.pending = { id, finish, timer: setTimeout(() => finish(), timeout) }
      void writer.write(bytes).catch(() => finish())
    })
  }

  async close(end: boolean) {
    if (this.closed) return
    if (end && this.session && !this.pending) await this.send('end', {}, 800).catch(() => {})
    if (this.closed) return
    this.closed = true
    this.pending?.finish()
    await this.reader?.cancel().catch(() => {})
    await this.readTask
    this.reader?.releaseLock()
    await this.writer?.abort().catch(() => {})
    this.writer?.releaseLock()
    await this.port.close().catch(() => {})
  }
}
