import { describe, expect, it } from 'vitest'
import { normalizeHiringCompany, normalizeRecruiter } from '@/lib/institute/placement-partners'

describe('hiring company validation', () => {
    it('normalizes name, website and location', () => {
        expect(normalizeHiringCompany({
            name: '  Acme   Technologies ',
            website: ' https://acme.example ',
            location: ' Pune ',
        })).toEqual({
            name: 'Acme Technologies',
            website: 'https://acme.example',
            location: 'Pune',
        })
    })
    it('treats blank optional fields as null', () => {
        expect(normalizeHiringCompany({ name: 'Acme', website: '  ', location: '' })).toEqual({
            name: 'Acme',
            website: null,
            location: null,
        })
    })
    it('rejects missing or oversized names and invalid websites', () => {
        expect(() => normalizeHiringCompany({ name: '   ' })).toThrow('Hiring company name is required')
        expect(() => normalizeHiringCompany({ name: 'x'.repeat(121) })).toThrow('Hiring company name is too long')
        expect(() => normalizeHiringCompany({ name: 'Acme', website: 'acme.example' })).toThrow('Hiring company website must start with http:// or https://')
        expect(() => normalizeHiringCompany({ name: 'Acme', website: 42 })).toThrow('Hiring company website is invalid')
        expect(() => normalizeHiringCompany({ name: 'Acme', location: 'x'.repeat(121) })).toThrow('Hiring company location is too long')
    })
})

describe('recruiter validation', () => {
    it('normalizes recruiter contact details', () => {
        expect(normalizeRecruiter({
            companyId: ' hc1 ',
            name: '  Asha   Rao ',
            email: ' Asha.Rao@Example.COM ',
            phone: ' +91 98765 43210 ',
        })).toEqual({
            companyId: 'hc1',
            name: 'Asha Rao',
            email: 'asha.rao@example.com',
            phone: '+91 98765 43210',
        })
    })
    it('allows a recruiter without email or phone', () => {
        expect(normalizeRecruiter({ companyId: 'hc1', name: 'Asha' })).toEqual({
            companyId: 'hc1',
            name: 'Asha',
            email: null,
            phone: null,
        })
    })
    it('requires a hiring company and name', () => {
        expect(() => normalizeRecruiter({ companyId: '', name: 'Asha' })).toThrow('Hiring company is required')
        expect(() => normalizeRecruiter({ companyId: 'hc1', name: ' ' })).toThrow('Recruiter name is required')
    })
    it('rejects invalid email and phone formats', () => {
        expect(() => normalizeRecruiter({ companyId: 'hc1', name: 'Asha', email: 'not-an-email' })).toThrow('Recruiter email is invalid')
        expect(() => normalizeRecruiter({ companyId: 'hc1', name: 'Asha', phone: 'abc' })).toThrow('Recruiter phone is invalid')
        expect(() => normalizeRecruiter({ companyId: 'hc1', name: 'Asha', phone: '123' })).toThrow('Recruiter phone is invalid')
    })
})
