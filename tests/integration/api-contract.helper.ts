export interface ContractEntry {
  status: number
  lines: string[]
}

export type ContractSnapshot = Record<string, ContractEntry>

function primitiveType(value: unknown): string {
  if (value === null) return 'null'
  if (typeof value === 'string') return 'string'
  if (typeof value === 'number') return 'number'
  if (typeof value === 'boolean') return 'boolean'
  return typeof value
}

export function shapeOf(value: unknown, path = ''): string[] {
  const lines = new Set<string>()

  function walk(val: unknown, currentPath: string): void {
    const label = currentPath || '$'
    if (Array.isArray(val)) {
      lines.add(`${label} :: array`)
      const itemPath = currentPath ? `${currentPath}[]` : '[]'
      if (val.length > 0) {
        walk(val[0], itemPath)
      } else {
        lines.add(`${itemPath} :: <empty>`)
      }
      return
    }

    if (val !== null && typeof val === 'object') {
      lines.add(`${label} :: object`)
      for (const [key, child] of Object.entries(val as Record<string, unknown>)) {
        if (child === undefined) continue
        const nextPath = currentPath ? `${currentPath}.${key}` : key
        walk(child, nextPath)
      }
      return
    }

    if (val !== undefined) {
      lines.add(`${label} :: ${primitiveType(val)}`)
    }
  }

  walk(value, path)
  return Array.from(lines).sort()
}

function parseLinesByPath(lines: string[]): Map<string, Set<string>> {
  const map = new Map<string, Set<string>>()
  for (const line of lines) {
    const sepIdx = line.lastIndexOf(' :: ')
    if (sepIdx === -1) continue
    const path = line.slice(0, sepIdx)
    const type = line.slice(sepIdx + 4)
    let set = map.get(path)
    if (!set) {
      set = new Set<string>()
      map.set(path, set)
    }
    set.add(type)
  }
  return map
}

export interface CompareResult {
  failures: string[]
  updated: boolean
  mergedEntry: ContractEntry
  assertionCount: number
}

export function compareContractEntry(
  routeKey: string,
  expected: ContractEntry | undefined,
  observed: ContractEntry
): CompareResult {
  if (!expected) {
    return {
      failures: [],
      updated: true,
      mergedEntry: {
        status: observed.status,
        lines: Array.from(new Set(observed.lines)).sort(),
      },
      assertionCount: 1 + observed.lines.length,
    }
  }

  const failures: string[] = []
  let assertionCount = 1

  if (expected.status !== observed.status) {
    failures.push(
      `${routeKey}: status code changed (expected ${expected.status}, got ${observed.status})`
    )
  }

  const expectedDataKeys = expected.lines.filter(
    (l) => l.startsWith('data[]') && l !== 'data[] :: <empty>'
  )
  const observedIsEmptyList = observed.lines.includes('data[] :: <empty>')

  if (expectedDataKeys.length > 0 && observedIsEmptyList) {
    failures.push(
      `${routeKey}: route returned an empty list; snapshot expects ${expectedDataKeys.length} keys`
    )
    return {
      failures,
      updated: false,
      mergedEntry: expected,
      assertionCount: assertionCount + expectedDataKeys.length,
    }
  }

  const expectedMap = parseLinesByPath(expected.lines)
  const observedMap = parseLinesByPath(observed.lines)
  const mergedLines = new Set<string>(expected.lines)
  let updated = false

  for (const [path, expTypes] of expectedMap.entries()) {
    assertionCount++
    const obsTypes = observedMap.get(path)
    if (!obsTypes || obsTypes.size === 0) {
      failures.push(`${routeKey}: response key removed: ${path}`)
      continue
    }

    const expNonNull = Array.from(expTypes).filter((t) => t !== 'null' && t !== '<empty>')
    for (const obsType of obsTypes) {
      if (obsType !== 'null' && obsType !== '<empty>' && expNonNull.length > 0 && !expNonNull.includes(obsType)) {
        failures.push(
          `${routeKey}: response type changed at ${path} (expected ${expNonNull.join('|')}, got ${obsType})`
        )
      } else if (!expTypes.has(obsType)) {
        if (expTypes.has('<empty>')) {
          mergedLines.delete(`${path} :: <empty>`)
        }
        mergedLines.add(`${path} :: ${obsType}`)
        updated = true
      }
    }
  }

  for (const [path, obsTypes] of observedMap.entries()) {
    if (!expectedMap.has(path)) {
      assertionCount++
      for (const obsType of obsTypes) {
        mergedLines.add(`${path} :: ${obsType}`)
      }
      updated = true
    }
  }

  return {
    failures,
    updated,
    mergedEntry: {
      status: expected.status,
      lines: Array.from(mergedLines).sort(),
    },
    assertionCount,
  }
}
