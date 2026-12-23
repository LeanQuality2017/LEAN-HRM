import { generateXlsxBuffer, type XlsxColumnDef } from '@/lib/shared/xlsx'

export interface FeeExportRow {
  invoiceNo: string
  paidAt: string
  studentCode: string
  studentName: string
  courseCode: string
  courseName: string
  category: string
  kind: string
  status: string
  method: string
  amount: string
  reference: string
  receivedBy: string
  note: string
}

const FEE_EXPORT_COLUMNS: ReadonlyArray<XlsxColumnDef<FeeExportRow>> = [
  { key: 'invoiceNo', header: 'Receipt No', type: 'text', getValue: (r) => r.invoiceNo },
  { key: 'paidAt', header: 'Paid Date', type: 'text', getValue: (r) => r.paidAt },
  { key: 'studentCode', header: 'Student ID', type: 'text', getValue: (r) => r.studentCode },
  { key: 'studentName', header: 'Student Name', type: 'text', getValue: (r) => r.studentName },
  { key: 'courseCode', header: 'Course Code', type: 'text', getValue: (r) => r.courseCode },
  { key: 'courseName', header: 'Course Name', type: 'text', getValue: (r) => r.courseName },
  { key: 'category', header: 'Category', type: 'text', getValue: (r) => r.category },
  { key: 'kind', header: 'Kind', type: 'text', getValue: (r) => r.kind },
  { key: 'status', header: 'Status', type: 'text', getValue: (r) => r.status },
  { key: 'method', header: 'Payment Mode', type: 'text', getValue: (r) => r.method },
  { key: 'amount', header: 'Amount (INR)', type: 'text', getValue: (r) => r.amount },
  { key: 'reference', header: 'Reference / Cheque', type: 'text', getValue: (r) => r.reference },
  { key: 'receivedBy', header: 'Received By', type: 'text', getValue: (r) => r.receivedBy },
  { key: 'note', header: 'Note', type: 'text', getValue: (r) => r.note },
]

export function generateFeesXlsx(rows: ReadonlyArray<FeeExportRow>): Buffer {
  return generateXlsxBuffer(rows, FEE_EXPORT_COLUMNS, 'Fee Collections')
}
