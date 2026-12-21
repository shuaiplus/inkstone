import { expect, it, vi } from 'vitest'
import { normalizeRepeatedOAuthResource } from '../src/worker/lib/oauth-request'
import { FORM_BODY_LIMITS } from '../src/worker/lib/request'
import type { Env } from '../src/worker/env'
import { mcpAuthorizeRoutes } from '../src/worker/routes/mcp-authorize'

vi.mock('@cloudflare/workers-oauth-provider', () => ({ AuthorizationError: class extends Error {} }))

function tokenRequest(body: string, headers = {}) {
  return new Request('https://inkstone.test/oauth/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...headers },
    body,
  })
}

it('rejects an oversized token form without Content-Length', async () => {
  await expect(normalizeRepeatedOAuthResource(tokenRequest('x'.repeat(FORM_BODY_LIMITS.oauthToken + 1))))
    .rejects.toMatchObject({ status: 413 })
})

it('cancels a streamed oversized token form', async () => {
  const cancel = vi.fn()
  const body = new ReadableStream({
    start(controller) {
      controller.enqueue(new Uint8Array(FORM_BODY_LIMITS.oauthToken + 1))
    },
    cancel,
  })
  const request = new Request('https://inkstone.test/oauth/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body,
    duplex: 'half',
  } as RequestInit)
  await expect(normalizeRepeatedOAuthResource(request)).rejects.toMatchObject({ status: 413 })
  expect(cancel).toHaveBeenCalledOnce()
})

it('keeps normal token forms readable and collapses identical resources', async () => {
  const request = await normalizeRepeatedOAuthResource(tokenRequest('grant_type=refresh_token&resource=a&resource=a'))
  const form = new URLSearchParams(await request.text())
  expect(form.get('grant_type')).toBe('refresh_token')
  expect(form.getAll('resource')).toEqual(['a'])
  const single = await normalizeRepeatedOAuthResource(tokenRequest('resource=a&refresh_token=abc'))
  expect(new URLSearchParams(await single.text()).get('refresh_token')).toBe('abc')
})

it('preserves different resource values for the provider to validate', async () => {
  const request = await normalizeRepeatedOAuthResource(tokenRequest('resource=a&resource=b'))
  expect(new URLSearchParams(await request.text()).getAll('resource')).toEqual(['a', 'b'])
})

function authorizationTestEnv(): Env {
  return {
    DB: { prepare: () => ({ bind: () => ({ first: async () => ({ value: '0' }) }) }) },
    OAUTH_PROVIDER: { parseAuthRequest: async () => ({ scope: ['notes:read'] }) },
  } as unknown as Env
}

it('autodetects Vietnamese and offers explicit language links on the MCP page', async () => {
  const url = 'https://inkstone.test/authorize?state=a%26b&resource=one&resource=two'
  const response = await mcpAuthorizeRoutes.request(url, {
    headers: { 'Accept-Language': 'vi-VN,vi;q=0.9,en;q=0.8' },
  }, authorizationTestEnv())
  expect(response.status).toBe(403)
  const html = await response.text()
  expect(html).toContain('<html lang="vi-VN">')
  expect(html).toContain('MCP đã bị tắt trong cài đặt Inkstone.')
  for (const locale of ['zh-CN', 'en-US', 'vi-VN']) {
    expect(html).toContain(`href="/authorize?state=a%26b&amp;resource=one&amp;resource=two&amp;inkstone_lang=${locale}" lang="${locale}" hreflang="${locale}"`)
  }
  expect(html).toContain('hreflang="vi-VN" aria-current="true">Tiếng Việt</a>')
})

it('stores explicit Vietnamese selection without changing OAuth query parameters', async () => {
  const url = 'https://inkstone.test/authorize?state=a%26b&resource=one&resource=two'
  const response = await mcpAuthorizeRoutes.request(`${url}&inkstone_lang=vi-VN`, undefined, authorizationTestEnv())
  expect(response.status).toBe(302)
  expect(response.headers.get('Location')).toBe(url)
  const cookie = response.headers.get('Set-Cookie')!
  expect(cookie).toContain('inkstone_mcp_locale=vi-VN')
  const page = await mcpAuthorizeRoutes.request(url, {
    headers: { Cookie: cookie.split(';')[0]!, 'Accept-Language': 'en-US' },
  }, authorizationTestEnv())
  expect(await page.text()).toContain('<html lang="vi-VN">')
})
