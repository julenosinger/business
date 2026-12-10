import { expect, test } from 'bun:test'
import { AttachmentLifecycle, type AttachmentState } from '../src/lib/enterprise/attachment-lifecycle'

function harness(){
  const states:AttachmentState[]=[]
  return { states, jobs:new AttachmentLifecycle(state=>states.push(state)) }
}

test('removal supersedes processing and refuses a late completion',()=>{
  const {jobs,states}=harness()
  const first=jobs.begin('selected','inventory.xlsx')
  jobs.step(first.id,'processing','inventory.xlsx')
  const removal=jobs.begin('removing','inventory.xlsx')
  expect(first.signal.aborted).toBe(true)
  expect(jobs.step(first.id,'ready','inventory.xlsx')).toBe(false)
  expect(jobs.step(removal.id,'empty','')).toBe(true)
  expect(states.map(x=>x.phase)).toEqual(['selected','processing','removing','empty'])
})
test('rapid reselection starts a distinct operation even when the filename repeats',()=>{
  const {jobs,states}=harness()
  const first=jobs.begin('selected','batch.csv')
  const second=jobs.begin('selected','batch.csv')
  expect(second.id).not.toBe(first.id)
  expect(jobs.step(first.id,'failed','batch.csv')).toBe(false)
  expect(jobs.step(second.id,'validating','batch.csv')).toBe(true)
  expect(jobs.step(second.id,'processing','batch.csv')).toBe(true)
  expect(jobs.step(second.id,'ready','batch.csv')).toBe(true)
  expect(states.at(-1)?.id).toBe(second.id)
})
test('canceled or unmounted readers cannot finish or replace a later selection',()=>{
  const {jobs,states}=harness()
  const canceled=jobs.begin('selected','first.txt')
  expect(jobs.step(canceled.id,'canceled','first.txt')).toBe(true)
  expect(jobs.current(canceled.id)).toBe(false)
  const final=jobs.begin('selected','other.txt')
  jobs.invalidate()
  expect(final.signal.aborted).toBe(true)
  expect(jobs.step(final.id,'ready','other.txt')).toBe(false)
  expect(states.some(s=>s.phase==='ready')).toBe(false)
})
