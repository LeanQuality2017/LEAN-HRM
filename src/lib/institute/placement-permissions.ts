// Role and scope must come from the authenticated server-side actor.
export type PlacementActor = { role: string; instituteIds: readonly string[] | null }

export function canManagePlacement(actor: PlacementActor, instituteId: string): boolean {
    if (!instituteId) return false
    if (actor.role === 'SUPER_ADMIN') return true
    return (actor.role === 'HR' || actor.role === 'COMPANY_ADMIN') && actor.instituteIds !== null && actor.instituteIds.includes(instituteId)
}

export function canViewPlacementSalary(actor: PlacementActor, instituteId: string): boolean {
    return canManagePlacement(actor, instituteId)
}

export function canExportPlacement(actor: PlacementActor, instituteId: string): boolean {
    return actor.role !== 'HR' && canManagePlacement(actor, instituteId)
}