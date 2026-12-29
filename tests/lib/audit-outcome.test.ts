import { describe, it, expect } from 'vitest'
import {
  extractAuditCompanyId,
  inferAuditOutcome,
  parseAuditDateBoundary,
} from '@/lib/shared/audit-outcome'

describe('audit-outcome pure helpers', () => {
  it('prefers explicit companyId over meta.companyId', () => {
    expect(extractAuditCompanyId({ companyId: 'co_meta' }, 'co_explicit')).toBe('co_explicit')
    expect(extractAuditCompanyId({ companyId: 'co_meta' })).toBe('co_meta')
    expect(extractAuditCompanyId({ companyId: '   ' })).toBeNull()
    expect(extractAuditCompanyId(null)).toBeNull()
  })

  it('infers SUCCESS, FAILURE, and null accurately without false positives', () => {
    expect(inferAuditOutcome('USER_CREATE', null, 'FAILURE')).toBe('FAILURE')
    expect(inferAuditOutcome('STEP_UP_FAILURE', null)).toBe('FAILURE')
    expect(inferAuditOutcome('ACTIVATION_INVITATION_FAILED', null)).toBe('FAILURE')
    expect(inferAuditOutcome('NETWORK_ACCESS_DENIED', null)).toBe('FAILURE')
    expect(inferAuditOutcome('SYNC_ERROR', null)).toBe('FAILURE')
    expect(inferAuditOutcome('ACCESS_BLOCKED', null)).toBe('FAILURE')
    expect(inferAuditOutcome('API_UNAUTHORIZED', null)).toBe('FAILURE')
    expect(inferAuditOutcome('DOCUMENT_STORAGE_CLEANUP', { cleanupStatus: 'FAILED' })).toBe('FAILURE')
    expect(inferAuditOutcome('DOCUMENT_STORAGE_CLEANUP', { cleanupStatus: 'SKIPPED_INVALID_KEY' })).toBe('FAILURE')
    expect(inferAuditOutcome('USER_CREATE', { outcome: 'FAILURE' })).toBe('FAILURE')
    expect(inferAuditOutcome('USER_CREATE', { status: 'FAILED' })).toBe('FAILURE')
    expect(inferAuditOutcome('USER_CREATE', { status: 'ERROR' })).toBe('FAILURE')
    expect(inferAuditOutcome('USER_CREATE', { failed: true })).toBe('FAILURE')
    expect(inferAuditOutcome('USER_CREATE', { success: false })).toBe('FAILURE')
    expect(inferAuditOutcome('USER_CREATE', { ok: false })).toBe('FAILURE')
    expect(inferAuditOutcome('USER_CREATE', { error: 'boom' })).toBe('FAILURE')
    expect(inferAuditOutcome('USER_CREATE', { failureReason: 'timeout' })).toBe('FAILURE')

    // Ambiguous / unknown outcomes must NOT be coerced to SUCCESS
    expect(inferAuditOutcome('USER_CREATE', { outcome: 'PARTIAL' })).toBeNull()
    expect(inferAuditOutcome('USER_CREATE', { outcome: 'UNKNOWN' })).toBeNull()
    expect(inferAuditOutcome('', null)).toBeNull()

    // Legitimate business rejection workflows are successful actions
    expect(inferAuditOutcome('LEAVE_REJECT', { reason: 'Low balance' })).toBe('SUCCESS')
    expect(inferAuditOutcome('ACTIVATION_REQUEST_REJECT', { reason: 'Incomplete' })).toBe('SUCCESS')
    expect(inferAuditOutcome('SALARY_PROPOSAL_REJECT', { reason: 'Revise CTC' })).toBe('SUCCESS')
    expect(inferAuditOutcome('USER_CREATE', { status: 'ACTIVE' })).toBe('SUCCESS')
  })

  it('parses YYYY-MM-DD boundaries safely in UTC and company timezones', () => {
    expect(parseAuditDateBoundary('2026-12-28', 'start')?.toISOString()).toBe('2026-12-28T00:00:00.000Z')
    expect(parseAuditDateBoundary('2026-12-28', 'end')?.toISOString()).toBe('2026-12-28T23:59:59.999Z')
    expect(parseAuditDateBoundary('2026-12-28', 'start', 'Asia/Kolkata')?.toISOString()).toBe('2026-12-27T18:30:00.000Z')
    expect(parseAuditDateBoundary('2026-12-28', 'end', 'Asia/Kolkata')?.toISOString()).toBe('2026-12-28T18:29:59.999Z')
    expect(parseAuditDateBoundary('2026-02-31', 'start')).toBeNull()
    expect(parseAuditDateBoundary('not-a-date', 'start')).toBeNull()
    expect(parseAuditDateBoundary('', 'end')).toBeNull()
  })
})
