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
    <div className="mt-1 border-t border-border/60 pt-2" aria-hidden="true">
      <div className="flex items-center justify-between text-[11px] text-muted-foreground mb-1">
        <span>14-day trend</span>
      </div>
      <div className="h-7 w-full">
        {mounted ? (
          <ResponsiveContainer width="100%" height={28}>
            <AreaChart data={data} margin={{ top: 2, right: 2, left: 2, bottom: 0 }}>
              <Area
                type="monotone"
                dataKey="checkIns"
                stroke="var(--chart-1)"
                strokeWidth={1.75}
                fill="var(--chart-1)"
                fillOpacity={0.14}
                isAnimationActive={false}
              />
            </AreaChart>
          </ResponsiveContainer>
        ) : (
          <div className="h-7 w-full" />
        )}
      </div>
    </div>
  )
}
