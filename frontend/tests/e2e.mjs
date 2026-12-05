import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { chromium } from 'playwright'

test('company sign-in, machine navigation and incoming telemetry', async () => {
  const root = process.env.DEMO_STATE || new URL('../../.demo.local.json', import.meta.url)
  const demo = JSON.parse(await readFile(root, 'utf8'))
  const company = demo.companies[0]
  const asset = company.devices[0]
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_EXECUTABLE || undefined,
    args: ['--disable-dev-shm-usage'],
  })
  try {
    const page = await browser.newPage()
    const frontend = process.env.WEB_URL || 'http://localhost:5173'
    await page.goto(frontend)
    await page.getByRole('link', { name: 'Sign in', exact: true }).click()
    await page.getByLabel('Email address').fill(company.email)
    await page.getByLabel('Password', { exact: true }).fill(demo.password)
    await page.getByRole('button', { name: 'Sign in', exact: true }).click()
    await page.getByRole('heading', { name: 'Fleet overview' }).waitFor()
    await page.getByRole('link', { name: 'Machines', exact: true }).click()
    await page.getByRole('link', { name: asset.name, exact: true }).click()
    await page.getByRole('heading', { level: 1, name: asset.name }).waitFor()
    const temperature = Number((30 + Math.random() * 60).toFixed(2))
    const response = await fetch((process.env.API_URL || 'http://localhost:8086') + '/api/iot/telemetry', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + asset.credential, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        deviceId: asset.id, eventId: randomUUID(), schemaVersion: 1, sequence: 42,
        measuredAt: new Date(Date.now() + 15_000).toISOString(),
        temperature: { temperatureC: temperature },
      }),
    })
    assert.equal(response.status, 200, await response.text())
    await page.getByText(temperature.toFixed(2), { exact: true }).waitFor({ timeout: 20_000 })
    await page.getByText('Unavailable', { exact: true }).first().waitFor()
    await page.getByRole('button', { name: 'Sign out', exact: true }).click()
    await page.getByRole('heading', { name: 'Sign in', exact: true }).waitFor()
  } finally {
    await browser.close()
  }
})
