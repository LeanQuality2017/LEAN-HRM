export const dynamic = 'force-dynamic'

import { ActivateClient } from './activate-client'

export default async function ActivatePage({
  searchParams,
}: {
  searchParams?: Promise<{ token?: string }>
}) {
  const sp = searchParams ? await searchParams : {}
  const token = typeof sp.token === 'string' ? sp.token.trim() : ''
  return <ActivateClient token={token} />
}
