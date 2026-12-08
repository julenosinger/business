export const RECEIPT_PAPERS = ['a4', '58', '80'] as const
export type ReceiptPaper = typeof RECEIPT_PAPERS[number]

const KEY = 'gbos:pos-receipt-paper'

export const isReceiptPaper = (value: string | null): value is ReceiptPaper =>
  RECEIPT_PAPERS.some(paper => paper === value)

export function getReceiptPaper(): ReceiptPaper {
  try {
    const value = localStorage.getItem(KEY)
    return isReceiptPaper(value) ? value : 'a4'
  } catch {
    return 'a4'
  }
}

export function saveReceiptPaper(paper: ReceiptPaper): void {
  try {
    localStorage.setItem(KEY, paper)
  } catch {
    // A seleção continua ativa no PDV mesmo quando o navegador bloqueia armazenamento.
  }
}
