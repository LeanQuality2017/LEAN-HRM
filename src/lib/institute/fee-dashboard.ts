import type { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import { FEE_KIND, FEE_STATUS, todayISO } from '@/lib/constants'
import { add, serializeMoney, toDecimal, ZERO } from '@/lib/shared/money'
import {
  allocatePaymentsToInstallments,
  computeAccountBalance,
  computeAccountTotalPayable,
} from '@/lib/institute/fee-calculations'
import { buildInstituteCompanyFilter } from '@/lib/institute/scope'
import { getZonedMonthBounds } from '@/lib/institute/summary'
import { toZonedParts } from '@/lib/shared/timezone'

export interface FeeDashboardFilters {
  dateFrom?: string
  dateTo?: string
  courseId?: string
  batchId?: string
  studentId?: string
  method?: string
  status?: string
  category?: string
  search?: string
  page?: number
  pageSize?: number
}

function getZonedDayBounds(now: Date, timeZone = 'Asia/Kolkata'): { gte: Date; lt: Date } {
  const p = toZonedParts(now.toISOString(), timeZone)
  // Build IST/zoned day start via offset helper using noon anchor
  const startKey = `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`
  const offset = timeZone === 'Asia/Kolkata' ? '+05:30' : 'Z'
  const gte = new Date(`${startKey}T00:00:00.000${offset}`)
  const lt = new Date(gte.getTime() + 24 * 60 * 60 * 1000)
  return { gte, lt }
}

export async function buildFeeTransactionsWhere(
  scopeIds: string[] | null,
  filters: FeeDashboardFilters
): Promise<Prisma.FeePaymentWhereInput> {
  const where: Prisma.FeePaymentWhereInput = {
    ...buildInstituteCompanyFilter(scopeIds),
  }

  if (filters.courseId) where.courseId = filters.courseId
  if (filters.studentId) where.studentId = filters.studentId
  if (filters.method) where.method = filters.method
  if (filters.status) where.status = filters.status
  if (filters.category) where.category = filters.category

  if (filters.batchId) {
    const enrolled = await db.studentEnrollment.findMany({
      where: {
        ...buildInstituteCompanyFilter(scopeIds),
        batchId: filters.batchId,
      },
      select: { studentId: true },
    })
    const ids = enrolled.map((e) => e.studentId)
    where.studentId = filters.studentId
      ? ids.includes(filters.studentId)
        ? filters.studentId
        : '__none__'
      : { in: ids.length > 0 ? ids : ['__none__'] }
  }

  if (filters.dateFrom || filters.dateTo) {
    where.paidAt = {
      ...(filters.dateFrom ? { gte: new Date(`${filters.dateFrom}T00:00:00.000+05:30`) } : {}),
      ...(filters.dateTo ? { lte: new Date(`${filters.dateTo}T23:59:59.999+05:30`) } : {}),
    }
  }

  const q = filters.search?.trim()
  if (q) {
    where.OR = [
      { invoiceNo: { contains: q, mode: 'insensitive' } },
      { referenceDisplay: { contains: q, mode: 'insensitive' } },
      { chequeNo: { contains: q, mode: 'insensitive' } },
      { note: { contains: q, mode: 'insensitive' } },
      { student: { name: { contains: q, mode: 'insensitive' } } },
      { student: { code: { contains: q, mode: 'insensitive' } } },
    ]
  }

  return where
}

export async function queryFeeDashboard(
  scopeIds: string[] | null,
  filters: FeeDashboardFilters,
  timeZone = 'Asia/Kolkata'
) {
  const scopeFilter = buildInstituteCompanyFilter(scopeIds)
  const page = Math.max(1, filters.page ?? 1)
  const pageSize = Math.min(100, Math.max(1, filters.pageSize ?? 25))
  const skip = (page - 1) * pageSize

  const now = new Date()
  const todayBounds = getZonedDayBounds(now, timeZone)
  const monthBounds = getZonedMonthBounds(now, timeZone)
  const todayKey = todayISO(timeZone)
  const upcomingCutoff = new Date(Date.parse(`${todayKey}T00:00:00.000Z`) + 30 * 86400000)
    .toISOString()
    .slice(0, 10)

  const txWhere = await buildFeeTransactionsWhere(scopeIds, filters)

  const [
    transactions,
    totalTransactions,
    statusKindAgg,
    todayAgg,
    monthAgg,
    methodKindAgg,
    courseAgg,
    studentCourseAgg,
    feeAccounts,
    courses,
  ] = await Promise.all([
    db.feePayment.findMany({
      where: txWhere,
      orderBy: [{ paidAt: 'desc' }, { invoiceNo: 'desc' }],
      skip,
      take: pageSize,
      include: {
        student: { select: { id: true, name: true, code: true, status: true } },
        course: { select: { id: true, name: true, code: true } },
        receivedBy: { select: { name: true } },
      },
    }),
    db.feePayment.count({ where: txWhere }),
    db.feePayment.groupBy({
      by: ['status', 'kind'],
      where: scopeFilter,
      _sum: { amount: true },
      _count: { _all: true },
    }),
    db.feePayment.groupBy({
      by: ['kind'],
      where: {
        ...scopeFilter,
        status: FEE_STATUS.CONFIRMED,
        paidAt: { gte: todayBounds.gte, lt: todayBounds.lt },
      },
      _sum: { amount: true },
    }),
    db.feePayment.groupBy({
      by: ['kind'],
      where: {
        ...scopeFilter,
        status: FEE_STATUS.CONFIRMED,
        paidAt: { gte: monthBounds.start, lt: monthBounds.endExclusive },
      },
      _sum: { amount: true },
    }),
    db.feePayment.groupBy({
      by: ['method', 'kind'],
      where: { ...scopeFilter, status: FEE_STATUS.CONFIRMED },
      _sum: { amount: true },
      _count: { _all: true },
    }),
    db.feePayment.groupBy({
      by: ['courseId', 'status', 'kind'],
      where: { ...scopeFilter, courseId: { not: null } },
      _sum: { amount: true },
      _count: { _all: true },
    }),
    db.feePayment.groupBy({
      by: ['studentId', 'courseId', 'kind'],
      where: {
        ...scopeFilter,
        status: FEE_STATUS.CONFIRMED,
        courseId: { not: null },
      },
      _sum: { amount: true },
    }),
    db.studentFeeAccount.findMany({
      where: scopeFilter,
      include: {
        student: { select: { id: true, name: true, code: true, status: true } },
        course: { select: { id: true, name: true, code: true } },
        charges: { where: { isVoided: false }, select: { totalAmount: true, isVoided: true } },
        installments: { orderBy: [{ sequenceNo: 'asc' }, { dueDate: 'asc' }] },
      },
    }),
    db.course.findMany({
      where: scopeFilter,
      select: { id: true, code: true, name: true },
      orderBy: { name: 'asc' },
    }),
  ])

  let todayCleared = ZERO
  let monthCleared = ZERO
  let totalCleared = ZERO
  let pendingChequeAmount = ZERO
  let pendingChequeCount = 0
  let bouncedChequeAmount = ZERO
  let bouncedChequeCount = 0

  for (const row of statusKindAgg) {
    const amt = row._sum.amount ? toDecimal(row._sum.amount) : ZERO
    const isPayment = row.kind === FEE_KIND.PAYMENT
    const signed = isPayment ? amt : amt.neg()
    if (row.status === FEE_STATUS.CONFIRMED) {
      totalCleared = add(totalCleared, signed)
    } else if (row.status === FEE_STATUS.PENDING && isPayment) {
      pendingChequeAmount = add(pendingChequeAmount, amt)
      pendingChequeCount += row._count._all
    } else if (row.status === FEE_STATUS.BOUNCED && isPayment) {
      bouncedChequeAmount = add(bouncedChequeAmount, amt)
      bouncedChequeCount += row._count._all
    }
  }

  for (const row of todayAgg) {
    const amt = row._sum.amount ? toDecimal(row._sum.amount) : ZERO
    todayCleared = add(todayCleared, row.kind === FEE_KIND.PAYMENT ? amt : amt.neg())
  }

  for (const row of monthAgg) {
    const amt = row._sum.amount ? toDecimal(row._sum.amount) : ZERO
    monthCleared = add(monthCleared, row.kind === FEE_KIND.PAYMENT ? amt : amt.neg())
  }

  const modeSummary = new Map<string, { method: string; cleared: Prisma.Decimal; count: number }>()
  for (const row of methodKindAgg) {
    const amt = row._sum.amount ? toDecimal(row._sum.amount) : ZERO
    const signed = row.kind === FEE_KIND.PAYMENT ? amt : amt.neg()
    const modeEntry = modeSummary.get(row.method) ?? { method: row.method, cleared: ZERO, count: 0 }
    modeEntry.cleared = add(modeEntry.cleared, signed)
    modeEntry.count += row._count._all
    modeSummary.set(row.method, modeEntry)
  }

  const courseCleared = new Map<string, Prisma.Decimal>()
  const coursePendingCheque = new Map<string, Prisma.Decimal>()
  const courseTxCount = new Map<string, number>()
  for (const row of courseAgg) {
    if (!row.courseId) continue
    courseTxCount.set(row.courseId, (courseTxCount.get(row.courseId) ?? 0) + row._count._all)
    const amt = row._sum.amount ? toDecimal(row._sum.amount) : ZERO
    const isPayment = row.kind === FEE_KIND.PAYMENT
    if (row.status === FEE_STATUS.CONFIRMED) {
      courseCleared.set(
        row.courseId,
        add(courseCleared.get(row.courseId) ?? ZERO, isPayment ? amt : amt.neg())
      )
    } else if (row.status === FEE_STATUS.PENDING && isPayment) {
      coursePendingCheque.set(
        row.courseId,
        add(coursePendingCheque.get(row.courseId) ?? ZERO, amt)
      )
    }
  }

  const confirmedByStudentCourse = new Map<string, Prisma.Decimal>()
  for (const row of studentCourseAgg) {
    if (!row.courseId) continue
    const amt = row._sum.amount ? toDecimal(row._sum.amount) : ZERO
    const signed = row.kind === FEE_KIND.PAYMENT ? amt : amt.neg()
    const scKey = `${row.studentId}::${row.courseId}`
    confirmedByStudentCourse.set(scKey, add(confirmedByStudentCourse.get(scKey) ?? ZERO, signed))
  }

  let totalOutstanding = ZERO
  let totalOverdue = ZERO
  let overdueInstallmentCount = 0
  const courseAgreed = new Map<string, Prisma.Decimal>()
  const courseOutstanding = new Map<string, Prisma.Decimal>()
  const upcomingDues: Array<{
    installmentId: string
    studentId: string
    studentCode: string
    studentName: string
    courseCode: string
    courseName: string
    label: string | null
    dueDate: string
    remainingAmount: string
    status: string
    isOverdue: boolean
  }> = []

  for (const acc of feeAccounts) {
    const scKey = `${acc.studentId}::${acc.courseId}`
    const confirmedPaid = confirmedByStudentCourse.get(scKey) ?? ZERO
    const totalPayable = computeAccountTotalPayable(acc.netAgreedFee, acc.charges)
    const balance = computeAccountBalance({
      totalPayable,
      confirmedPaid,
      settlementWaived: acc.settlementWaivedAmount,
      status: acc.status,
    })

    courseAgreed.set(acc.courseId, add(courseAgreed.get(acc.courseId) ?? ZERO, totalPayable))
    if (acc.status !== 'SETTLED') {
      totalOutstanding = add(totalOutstanding, balance.outstanding)
      courseOutstanding.set(acc.courseId, add(courseOutstanding.get(acc.courseId) ?? ZERO, balance.outstanding))
    }

    const allocated = allocatePaymentsToInstallments({
      installments: acc.installments,
      confirmedPaid,
      todayKey,
      accountSettled: acc.status === 'SETTLED',
    })
    totalOverdue = add(totalOverdue, allocated.totalOverdue)
    overdueInstallmentCount += allocated.overdueCount

    for (const inst of allocated.rows) {
      if (inst.remainingAmount.gt(ZERO) && (inst.isOverdue || inst.dueDateKey <= upcomingCutoff)) {
        upcomingDues.push({
          installmentId: inst.id,
          studentId: acc.studentId,
          studentCode: acc.student.code,
          studentName: acc.student.name,
          courseCode: acc.course.code,
          courseName: acc.course.name,
          label: inst.label,
          dueDate: inst.dueDateKey,
          remainingAmount: serializeMoney(inst.remainingAmount),
          status: inst.status,
          isOverdue: inst.isOverdue,
        })
      }
    }
  }

  upcomingDues.sort((a, b) => a.dueDate.localeCompare(b.dueDate))

  const courseSummaries = courses.map((c) => ({
    courseId: c.id,
    code: c.code,
    name: c.name,
    totalAgreed: serializeMoney(courseAgreed.get(c.id) ?? ZERO),
    cleared: serializeMoney(courseCleared.get(c.id) ?? ZERO),
    pendingCheques: serializeMoney(coursePendingCheque.get(c.id) ?? ZERO),
    outstanding: serializeMoney(courseOutstanding.get(c.id) ?? ZERO),
    transactionCount: courseTxCount.get(c.id) ?? 0,
  }))

  const paymentModeSummaries = Array.from(modeSummary.values()).map((m) => ({
    method: m.method,
    cleared: serializeMoney(m.cleared),
    count: m.count,
  }))

  return {
    metrics: {
      todayCleared: serializeMoney(todayCleared),
      monthCleared: serializeMoney(monthCleared),
      totalCleared: serializeMoney(totalCleared),
      totalOutstanding: serializeMoney(totalOutstanding),
      totalOverdue: serializeMoney(totalOverdue),
      overdueInstallmentCount,
      pendingChequeAmount: serializeMoney(pendingChequeAmount),
      pendingChequeCount,
      bouncedChequeAmount: serializeMoney(bouncedChequeAmount),
      bouncedChequeCount,
      configuredAccountCount: feeAccounts.length,
    },
    courseSummaries,
    paymentModeSummaries,
    upcomingDues: upcomingDues.slice(0, 50),
    page,
    pageSize,
    total: totalTransactions,
    transactions: transactions.map((t) => ({
      id: t.id,
      receiptNo: t.invoiceNo,
      invoiceNo: t.invoiceNo,
      kind: t.kind,
      status: t.status,
      category: t.category,
      method: t.method,
      amount: serializeMoney(t.amount),
      referenceDisplay: t.referenceDisplay,
      chequeNo: t.chequeNo,
      chequeBank: t.chequeBank,
      chequeDate: t.chequeDate ? t.chequeDate.toISOString() : null,
      note: t.note,
      voidReason: t.voidReason,
      paidAt: t.paidAt.toISOString(),
      student: t.student,
      course: t.course,
      receivedByName: t.receivedBy?.name ?? null,
    })),
  }
}
