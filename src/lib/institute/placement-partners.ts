const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const PHONE_PATTERN = /^\+?[0-9][0-9\s-]{6,18}$/

function requiredText(value: unknown, label: string, maxLength: number): string {
    if (typeof value !== 'string') throw new Error(`${label} is required`)
    const trimmed = value.trim().replace(/\s+/g, ' ')
    if (!trimmed) throw new Error(`${label} is required`)
    if (trimmed.length > maxLength) throw new Error(`${label} is too long`)
    return trimmed
}

function optionalText(value: unknown, label: string, maxLength: number): string | null {
    if (value == null) return null
    if (typeof value !== 'string') throw new Error(`${label} is invalid`)
    const trimmed = value.trim()
    if (!trimmed) return null
    if (trimmed.length > maxLength) throw new Error(`${label} is too long`)
    return trimmed
}

export function normalizeOptionalEmail(value: unknown, label = 'Email'): string | null {
    const text = optionalText(value, label, 254)
    if (text === null) return null
    const email = text.toLowerCase()
    if (!EMAIL_PATTERN.test(email)) throw new Error(`${label} is invalid`)
    return email
}

export function normalizeOptionalPhone(value: unknown, label = 'Phone'): string | null {
    const text = optionalText(value, label, 24)
    if (text === null) return null
    if (!PHONE_PATTERN.test(text)) throw new Error(`${label} is invalid`)
    return text.replace(/\s+/g, ' ')
}

export type HiringCompanyInput = {
    name: unknown
    website?: unknown
    location?: unknown
}

export type NormalizedHiringCompany = {
    name: string
    website: string | null
    location: string | null
}

export function normalizeHiringCompany(input: HiringCompanyInput): NormalizedHiringCompany {
    const name = requiredText(input.name, 'Hiring company name', 120)
    const website = optionalText(input.website, 'Hiring company website', 200)
    if (website && !/^https?:\/\//i.test(website)) {
        throw new Error('Hiring company website must start with http:// or https://')
    }
    const location = optionalText(input.location, 'Hiring company location', 120)
    return { name, website, location }
}

export type RecruiterInput = {
    companyId: unknown
    name: unknown
    email?: unknown
    phone?: unknown
}

export type NormalizedRecruiter = {
    companyId: string
    name: string
    email: string | null
    phone: string | null
}

export function normalizeRecruiter(input: RecruiterInput): NormalizedRecruiter {
    const companyId = requiredText(input.companyId, 'Hiring company', 64)
    const name = requiredText(input.name, 'Recruiter name', 120)
    const email = normalizeOptionalEmail(input.email, 'Recruiter email')
    const phone = normalizeOptionalPhone(input.phone, 'Recruiter phone')
    return { companyId, name, email, phone }
}
