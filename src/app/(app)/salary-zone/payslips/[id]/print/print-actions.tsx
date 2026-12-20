'use client'

import { useEffect } from 'react'
import Link from 'next/link'
import { ArrowLeft, Download, Printer } from 'lucide-react'
import { Button } from '@/components/ui/button'

export function PayslipPrintActions({
  pdfUrl,
  autoPrint,
}: {
  pdfUrl: string
  autoPrint?: boolean
}) {
  useEffect(() => {
    if (!autoPrint) return
    const timer = window.setTimeout(() => {
      window.print()
    }, 150)
    return () => window.clearTimeout(timer)
  }, [autoPrint])

  return (
    <div className="no-print flex flex-wrap items-center justify-between gap-2">
      <Button asChild variant="ghost" size="sm" className="min-h-11 gap-1.5">
        <Link href="/salary-zone">
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Back to SalaryZone
        </Link>
      </Button>

      <div className="flex items-center gap-2">
        <Button asChild variant="outline" size="sm" className="min-h-11 gap-1.5">
          <a href={pdfUrl} download>
            <Download className="h-4 w-4" aria-hidden="true" />
            Download PDF
          </a>
        </Button>
        <Button
          type="button"
          size="sm"
          onClick={() => window.print()}
          className="min-h-11 gap-1.5 bg-zinc-950 text-white hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-zinc-200"
        >
          <Printer className="h-4 w-4" aria-hidden="true" />
          Print Payslip
        </Button>
      </div>
    </div>
  )
}
