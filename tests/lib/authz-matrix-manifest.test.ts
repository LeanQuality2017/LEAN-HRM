import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { EXPECTED, type HttpMethod } from './authz-matrix-manifest.data'

const API_ROOT = path.resolve(process.cwd(), 'src/app/api')

function walkRouteFiles(dir: string): string[] {
  const results: string[] = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      results.push(...walkRouteFiles(fullPath))
    } else if (entry.name === 'route.ts') {
      results.push(fullPath)
    }
  }
  return results.sort()
}

function parseExportedMethods(source: string): HttpMethod[] {
  const found = new Set<HttpMethod>()
  for (const match of source.matchAll(/export\s+(?:async\s+)?(?:function|const)\s+(GET|POST|PATCH|DELETE|PUT)\b/g)) {
    found.add(match[1] as HttpMethod)
  }
  for (const match of source.matchAll(/export\s*\{[^}]*\bas\s+(GET|POST|PATCH|DELETE|PUT)\b[^}]*\}/g)) {
    found.add(match[1] as HttpMethod)
  }
  return [...found]
}

function toRoutePath(filePath: string): string {
  const rel = path.relative(path.resolve(process.cwd(), 'src/app'), filePath).replace(/\\/g, '/')
  return '/' + rel.replace(/\/route\.ts$/, '')
}

describe('API authz matrix manifest completeness', () => {
  const routeFiles = walkRouteFiles(API_ROOT)
  const discovered = routeFiles.map((filePath) => ({
    routePath: toRoutePath(filePath),
    methods: parseExportedMethods(fs.readFileSync(filePath, 'utf8')),
  }))

  it('discovers all API routes and exported HTTP methods and matches EXPECTED 1:1', () => {
    const routesDiscovered = discovered.length
    const methodsDiscovered = discovered.reduce((sum, item) => sum + item.methods.length, 0)
    const tableRoutes = Object.keys(EXPECTED)
    const tableEntries = tableRoutes.reduce((sum, key) => sum + Object.keys(EXPECTED[key] ?? {}).length, 0)

    console.info(
      `[authz-matrix-manifest] routesDiscovered=${routesDiscovered} methodsDiscovered=${methodsDiscovered} tableEntries=${tableEntries}`
    )

    const missingRoutes: string[] = []
    const missingMethods: string[] = []
    const unreviewedEntries: string[] = []

    for (const { routePath, methods } of discovered) {
      const spec = EXPECTED[routePath]
      if (!spec) {
        missingRoutes.push(routePath)
        continue
      }
      expect(methods.length, `No HTTP methods parsed for ${routePath}`).toBeGreaterThan(0)
      for (const method of methods) {
        const entry = spec[method]
        if (!entry) {
          missingMethods.push(`${method} ${routePath}`)
        } else if (entry === 'UNREVIEWED') {
          unreviewedEntries.push(`${method} ${routePath}`)
        }
      }
    }

    const staleEntries: string[] = []
    const discoveredMap = new Map(discovered.map((d) => [d.routePath, new Set(d.methods)]))
    for (const routePath of tableRoutes) {
      const methods = discoveredMap.get(routePath)
      if (!methods) {
        staleEntries.push(routePath)
        continue
      }
      for (const method of Object.keys(EXPECTED[routePath] ?? {}) as HttpMethod[]) {
        if (!methods.has(method)) {
          staleEntries.push(`${method} ${routePath}`)
        }
      }
    }

    expect(missingRoutes, `Missing routes in EXPECTED: ${missingRoutes.join(', ')}`).toEqual([])
    expect(missingMethods, `Missing methods in EXPECTED: ${missingMethods.join(', ')}`).toEqual([])
    expect(unreviewedEntries, `UNREVIEWED entries: ${unreviewedEntries.join(', ')}`).toEqual([])
    expect(staleEntries, `Stale entries in EXPECTED: ${staleEntries.join(', ')}`).toEqual([])
    expect(tableEntries).toBe(methodsDiscovered)
  })
})
