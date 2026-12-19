export interface StudentApiIssue {
  field?: string
  message: string
}

export interface StudentMutationResult<T = unknown> {
  ok: boolean
  data?: T
  error?: string
  field?: string
  issues?: StudentApiIssue[]
  isConflict?: boolean
}

/**
 * Shared client mutation helper for Student Profile section drawers.
 * Preserves server field errors and detects 409 optimistic concurrency conflicts.
 */
export async function mutateStudentEndpoint<T = unknown>(
  url: string,
  method: 'POST' | 'PATCH' | 'DELETE',
  body?: unknown
): Promise<StudentMutationResult<T>> {
  try {
    const res = await fetch(url, {
      method,
      headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      cache: 'no-store',
    })

    const json = (await res.json().catch(() => ({}))) as {
      ok?: boolean
      data?: T
      error?: string
      field?: string
      code?: string
      issues?: StudentApiIssue[]
    }

    if (!res.ok) {
      return {
        ok: false,
        error: json.error || 'Could not save changes. Please try again.',
        field: json.field,
        issues: Array.isArray(json.issues) ? json.issues : undefined,
        isConflict: res.status === 409 && json.code === 'STALE_STUDENT',
      }
    }

    return { ok: true, data: json.data }
  } catch (err: unknown) {
    return {
      ok: false,
      error:
        err instanceof Error
          ? err.message
          : 'Network error while saving changes.',
    }
  }
}

export function extractFieldErrors(
  result: Pick<StudentMutationResult, 'field' | 'issues' | 'error'>
): Record<string, string> {
  const map: Record<string, string> = {}
  if (result.issues) {
    for (const issue of result.issues) {
      if (issue.field && !map[issue.field]) {
        map[issue.field] = issue.message
      }
    }
  }
  if (result.field && result.error && !map[result.field]) {
    map[result.field] = result.error
  }
  return map
}
