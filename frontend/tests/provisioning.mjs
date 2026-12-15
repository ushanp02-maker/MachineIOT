import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { chromium } from 'playwright'

test('wireless setup page scans and sends the pairing code only for pairing', async () => {
  const source = await readFile(new URL('../../firmware/monitoring-device/SetupPage.h', import.meta.url), 'utf8')
  const html = source.split('R"HTML(')[1].split(')HTML"')[0].replace('%%TOKEN%%', 'test-session')
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_EXECUTABLE || undefined,
    args: ['--disable-dev-shm-usage'],
  })
  try {
    const page = await browser.newPage()
    const actions = []
    const status = {
      hardware: 'ESP32-021122334455', firmware: 'Test firmware', configuration: 'Setup required',
      wifi: 'Disconnected', pairing: 'Pairing required', mpu: 'Detected', probe: 'Disabled', mic: 'Disabled',
      ssid: '', deviceId: '', origin: '', interval: 5000, localHttp: false,
      vibration: true, temperature: false, microphone: false,
    }
    await page.route('http://192.168.4.1/**', async route => {
      const request = route.request()
      const path = new URL(request.url()).pathname
      if (path === '/') return route.fulfill({ contentType: 'text/html', body: html })
      if (path === '/status') return route.fulfill({ json: status })
      if (path === '/networks') return route.fulfill({ json: { networks: ['Workshop'], message: 'Scan complete' } })
      actions.push({ path, token: request.headers()['x-setup-token'], input: request.postDataJSON() })
      if (path === '/wifi') status.wifi = 'Connected'
      if (path === '/pair') status.pairing = 'Paired'
      await route.fulfill({ json: { ok: true, message: path + ' complete' } })
    })
    await page.goto('http://192.168.4.1/')
    await page.getByText(status.hardware, { exact: true }).waitFor()
    await page.getByRole('button', { name: 'Scan networks' }).click()
    await page.getByText('Scan complete', { exact: true }).waitFor()
    await page.getByLabel('Discovered networks').selectOption('Workshop')
    await page.getByLabel('Wi-Fi password', { exact: true }).fill('test-password')
    await page.getByLabel('Backend origin').fill('http://192.168.1.50:8086')
    await page.getByLabel('MachineIOT device UUID').fill('02112233-4455-4677-8899-aabbccddeeff')
    await page.getByLabel('Allow development HTTP', { exact: false }).check()
    await page.getByRole('button', { name: 'Test Wi-Fi' }).click()
    await page.getByText('/wifi complete', { exact: true }).waitFor()
    await page.getByLabel('One-time pairing code').fill('test-pairing-code')
    await page.getByRole('button', { name: 'Test backend' }).click()
    await page.getByText('/backend complete', { exact: true }).waitFor()
    await page.getByRole('button', { name: 'Pair device' }).click()
    await page.getByText('/pair complete', { exact: true }).waitFor()
    assert.equal(await page.getByLabel('One-time pairing code').inputValue(), '')
    await page.getByRole('button', { name: 'Save and restart' }).click()
    await page.getByText('/save complete', { exact: true }).waitFor()
    assert.deepEqual(actions.map(action => action.path), ['/scan', '/wifi', '/backend', '/pair', '/save'])
    assert.ok(actions.every(action => action.token === 'test-session'))
    assert.ok(actions.every(action => action.input.code === (action.path === '/pair' ? 'test-pairing-code' : undefined)))
    assert.deepEqual(actions[0].input, {})
    assert.equal(actions.at(-1).input.ssid, 'Workshop')
    assert.equal(actions.at(-1).input.vibration, true)
    assert.equal(actions.at(-1).input.temperature, false)
  } finally {
    await browser.close()
  }
})
