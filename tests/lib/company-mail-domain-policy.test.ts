import { describe, expect, it } from 'vitest'
import {
  assertMailboxEmailDomainAllowed,
  extractNormalizedMailboxDomain,
  getAllowedMailDomainsForCompany,
  normalizeAllowedDomain,
} from '@/lib/company-mail/domain-policy'

describe('SA-05.1 Company Mail official domain policy', () => {
  it('normalizes valid domains and rejects wildcards, protocols, ports, paths, and malformed inputs', () => {
    expect(normalizeAllowedDomain('  Example-Co.COM ')).toBe('example-co.com')
    expect(normalizeAllowedDomain('@example-co.com')).toBe('example-co.com')
    expect(normalizeAllowedDomain('mail.example-co.com')).toBe('mail.example-co.com')

    expect(normalizeAllowedDomain('')).toBeNull()
    expect(normalizeAllowedDomain('*.example.com')).toBeNull()
    expect(normalizeAllowedDomain('https://example.com')).toBeNull()
    expect(normalizeAllowedDomain('example.com/path')).toBeNull()
    expect(normalizeAllowedDomain('example.com:443')).toBeNull()
    expect(normalizeAllowedDomain('.example.com')).toBeNull()
    expect(normalizeAllowedDomain('example.com.')).toBeNull()
    expect(normalizeAllowedDomain('example..com')).toBeNull()
    expect(normalizeAllowedDomain('localhost')).toBeNull()
  })

  it('extracts normalized mailbox domains strictly', () => {
    expect(extractNormalizedMailboxDomain('  User.Name@Company-A.Example ')).toBe('company-a.example')
    expect(extractNormalizedMailboxDomain('"User" <u@company-a.example>')).toBeNull()
    expect(extractNormalizedMailboxDomain('bad email@company-a.example')).toBeNull()
    expect(extractNormalizedMailboxDomain('a@b@company-a.example')).toBeNull()
    expect(extractNormalizedMailboxDomain('@company-a.example')).toBeNull()
  })

  it('resolves per-company env var with precedence over JSON map', () => {
    const env: Record<string, string | undefined> = {
      COMPANY_MAIL_ALLOWED_DOMAINS: JSON.stringify({
        LQS: ['lqs.example'],
        LKE: 'lke.example, mail.lke.example',
      }),
      COMPANY_MAIL_ALLOWED_DOMAINS_LQS: 'override-lqs.example',
    }
    expect(getAllowedMailDomainsForCompany('lqs', env)).toEqual(['override-lqs.example'])
    expect(getAllowedMailDomainsForCompany('LKE', env)).toEqual(['lke.example', 'mail.lke.example'])
    expect(getAllowedMailDomainsForCompany('YBW', env)).toEqual([])
  })

  it('fails closed when configuration is missing or malformed JSON', () => {
    expect(() =>
      assertMailboxEmailDomainAllowed('owner@company-a.example', 'LQS', {})
    ).toThrow(/not configured/i)

    expect(() =>
      assertMailboxEmailDomainAllowed('owner@company-a.example', 'LQS', {
        COMPANY_MAIL_ALLOWED_DOMAINS: '{invalid-json',
      })
    ).toThrow(/not configured/i)
  })

  it('enforces exact normalized matching and rejects personal, subdomain, and lookalike domains', () => {
    const env: Record<string, string | undefined> = {
      COMPANY_MAIL_ALLOWED_DOMAINS: JSON.stringify({
        LQS: ['company-a.example'],
        LKE: ['company-b.example'],
      }),
    }

    expect(assertMailboxEmailDomainAllowed('OWNER@COMPANY-A.EXAMPLE', 'LQS', env)).toEqual({
      mailboxDomain: 'company-a.example',
      allowedDomains: ['company-a.example'],
    })

    // Personal email
    expect(() =>
      assertMailboxEmailDomainAllowed('owner@gmail.com', 'LQS', env)
    ).toThrow(/not approved/i)

    // Mismatched company
    expect(() =>
      assertMailboxEmailDomainAllowed('owner@company-b.example', 'LQS', env)
    ).toThrow(/not approved/i)

    // Subdomain & suffix/prefix spoofing
    expect(() =>
      assertMailboxEmailDomainAllowed('owner@sub.company-a.example', 'LQS', env)
    ).toThrow(/not approved/i)
    expect(() =>
      assertMailboxEmailDomainAllowed('owner@company-a.example.evil.com', 'LQS', env)
    ).toThrow(/not approved/i)
    expect(() =>
      assertMailboxEmailDomainAllowed('owner@fakecompany-a.example', 'LQS', env)
    ).toThrow(/not approved/i)
  })
})
