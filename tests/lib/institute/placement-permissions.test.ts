import { describe, expect, it } from 'vitest'
import { canExportPlacement, canManagePlacement, canViewPlacementSalary } from '@/lib/institute/placement-permissions'

const hr = { role: 'HR', instituteIds: ['i1'] }
const admin = { role: 'COMPANY_ADMIN', instituteIds: ['i1'] }
const superAdmin = { role: 'SUPER_ADMIN', instituteIds: null }

describe('placement permissions', () => {
    it('allows scoped HR and admin management', () => {
        expect(canManagePlacement(hr, 'i1')).toBe(true)
        expect(canManagePlacement(admin, 'i1')).toBe(true)
    })
    it('denies cross-institute and null non-super scope', () => {
        expect(canManagePlacement(hr, 'i2')).toBe(false)
        expect(canManagePlacement({ role: 'HR', instituteIds: null }, 'i1')).toBe(false)
        expect(canManagePlacement(admin, 'i2')).toBe(false)
    })
    it('allows super admin but denies unknown roles and missing target', () => {
        expect(canManagePlacement(superAdmin, 'i2')).toBe(true)
        expect(canManagePlacement(superAdmin, '')).toBe(false)
        expect(canManagePlacement({ role: 'EMPLOYEE', instituteIds: ['i1'] }, 'i1')).toBe(false)
    })
    it('limits salary to scoped managers', () => {
        expect(canViewPlacementSalary(hr, 'i1')).toBe(true)
        expect(canViewPlacementSalary(hr, 'i2')).toBe(false)
        expect(canViewPlacementSalary(admin, 'i1')).toBe(true)
        expect(canViewPlacementSalary(superAdmin, 'i2')).toBe(true)
    })
    it('restricts export to scoped admin and super admin', () => {
        expect(canExportPlacement(hr, 'i1')).toBe(false)
        expect(canExportPlacement(admin, 'i1')).toBe(true)
        expect(canExportPlacement(admin, 'i2')).toBe(false)
        expect(canExportPlacement(superAdmin, 'i2')).toBe(true)
        expect(canExportPlacement({ role: 'EMPLOYEE', instituteIds: ['i1'] }, 'i1')).toBe(false)
    })
})