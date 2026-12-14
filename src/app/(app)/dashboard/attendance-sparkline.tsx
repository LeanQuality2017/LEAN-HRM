'use client'

import { useEffect, useState } from 'react'
import { Area, AreaChart, ResponsiveContainer } from 'recharts'

export interface AttendanceSeriesPoint {
  label: string
  checkIns: number
}

export function AttendanceSparkline({ data }: { data: AttendanceSeriesPoint[] }) {
  const [mounted, setMounted] = useState(false)

  useEffect(() => {
    setMounted(true)
  }, [])

  if (data.length === 0) return null

  return (
    <div className="h-8 w-full pt-1" aria-hidden="true">
      {mounted ? (
        <ResponsiveContainer width="100%" height={28}>
          <AreaChart data={data} margin={{ top: 2, right: 2, left: 2, bottom: 0 }}>
            <Area
              type="monotone"
              dataKey="checkIns"
              stroke="var(--secondary)"
              strokeWidth={1.75}
              fill="var(--primary)"
              fillOpacity={0.25}
              isAnimationActive={false}
            />
          </AreaChart>
        </ResponsiveContainer>
      ) : (
        <div className="h-7 w-full" />
      )}
    </div>
  )
}
