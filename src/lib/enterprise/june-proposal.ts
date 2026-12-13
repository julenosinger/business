import {columns,type Field} from './columns'
import { record, validId } from '../ai-contract'
import type { EnterpriseAction } from './actions'

export const activationBranch = 'work/ai-intelligence-2.3d-june-cloudflare'
export const isolatedProject = '.estockmerge-ai-preview.pages.dev'
export interface ReviewPoint { revision: number; generation: number }
export function validReviewPoint(v: unknown): v is ReviewPoint {
  return record(v) && Object.keys(v).length === 2 && [v.revision, v.generation].every(n => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0)
}
export const proposalInstructions = 'When explicitly asked to prepare a contact, credit sale or purchase, return only JSON {"version":1,"action":{...}}. For customer or supplier use kind,name,email. For sale or purchase use kind,product,party,quantity,unitPrice,due (local record IDs, decimal strings, ISO date). Ask for missing facts. Never invent identifiers. All proposals require separate operator review and commit. For an explicitly requested spreadsheet import, propose kind map_sheet with source (provided 24-character attachment reference), sheetIndex (zero-based) and mapping (one field per header; empty string to ignore). Use only the supplied header and never provide product rows. Never claim execution. Supported spreadsheet fields: '+Object.keys(columns).join(', ')

export type SheetSuggestion={kind:'map_sheet';source:string;sheetIndex:number;mapping:(Field|'')[]}
export type AssistedAction = SheetSuggestion | Exclude<EnterpriseAction, {kind:'products'}>
export function parseProposal(text: string): AssistedAction | null {
  if (text.length > 2048) return null
  try {
    const v: unknown = JSON.parse(text)
    if (!record(v) || v.version !== 1 || Object.keys(v).length !== 2 || !record(v.action)) return null
    const a = v.action
    if ((a.kind === 'customer' || a.kind === 'supplier') && Object.keys(a).length === 3 &&
      typeof a.name === 'string' && a.name.trim() && a.name.length <= 180 &&
      typeof a.email === 'string' && a.email.length <= 254 && (!a.email || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(a.email)))
      return {kind:a.kind, name:a.name, email:a.email}
    if (a.kind==='map_sheet' && Object.keys(a).length===4 && typeof a.source==='string' && /^[0-9a-f]{24}$/.test(a.source) &&
      typeof a.sheetIndex==='number' && Number.isSafeInteger(a.sheetIndex) && a.sheetIndex>=0 && a.sheetIndex<64 &&
      Array.isArray(a.mapping) && a.mapping.length>0 && a.mapping.length<=64 &&
      a.mapping.every((f): f is Field|'' => typeof f==='string' && (f==='' || Object.prototype.hasOwnProperty.call(columns,f))) &&
      a.mapping.some(Boolean) && new Set(a.mapping.filter(Boolean)).size===a.mapping.filter(Boolean).length)
      return {kind:'map_sheet',source:a.source,sheetIndex:a.sheetIndex,mapping:a.mapping}
    const decimal = (n: unknown): n is string => typeof n === 'string' && /^(?:0|[1-9]\d{0,8})(?:\.\d{1,6})?$/.test(n) && /[1-9]/.test(n)
    if ((a.kind === 'sale' || a.kind === 'purchase') && Object.keys(a).length === 6 &&
      validId(a.product) && validId(a.party) && decimal(a.quantity) && decimal(a.unitPrice) &&
      typeof a.due === 'string' && /^\d{4}-\d\d-\d\d$/.test(a.due) && new Date(a.due).toISOString().slice(0,10) === a.due)
      return {kind:a.kind, product:a.product, party:a.party, quantity:a.quantity, unitPrice:a.unitPrice, due:a.due}
  } catch { /* Ordinary conversation text is never executable. */ }
  return null
}
export const requiredCapability = (a: AssistedAction) =>
  a.kind === 'map_sheet' ? 'inventory' : a.kind === 'customer' || a.kind === 'sale' ? 'sales' : 'purchasing'

// Scope can narrow, never replace, the member capability and D1 action grant.
export function permitsProposal(agent:string, action?:AssistedAction) {
  if(agent==='general')return true
  const kinds=agent==='template:inventory'?['map_sheet']:
    agent==='template:sales'?['customer','sale']:
    agent==='template:procurement'?['supplier','purchase']:[]
  return action ? kinds.includes(action.kind) : kinds.length>0
}
