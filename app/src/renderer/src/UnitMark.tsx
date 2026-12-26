import type { ReactNode } from 'react'

import { READING_MARKS, type SectionFields, type UnitChange, UNIT_STATUSES, unitState } from '../../shared/units'
import { DropdownMenu, type MenuItem } from './menu'

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)

/** What each choice means, for its tooltip. */
const READING_TITLES = {
  keep: 'Keep: the draft says what it should',
  reduce: 'Reduce: say it in fewer words',
  rethink: 'Rethink: the idea needs work before it is written',
}
const STATUS_TITLES = {
  'to write': 'Not written yet',
  written: 'Written, not yet compared with the draft',
  compared: 'Compared with the draft and mended',
  done: 'Finished; today’s date is kept with it',
}

export interface UnitMarkProps {
  /** The section's name, for the label. */
  name: string
  fields: SectionFields | undefined
  /** Null while the marks can't be changed (the section isn't saved yet). */
  onChange: ((change: UnitChange) => void) | null
}

/** The small mark beside a unit's name: how far it has come, and what reading its draft decided. Click it to change either. */
export function UnitMark({ name, fields, onChange }: UnitMarkProps): ReactNode {
  const state = unitState(fields)
  const items = (): MenuItem[] => [
    { heading: 'Status' },
    ...UNIT_STATUSES.map((status): MenuItem => ({
      label: capital(status), checked: state.status === status, disabled: !onChange, title: STATUS_TITLES[status],
      hint: status === 'done' && state.status === 'done' ? state.done ?? undefined : undefined,
      onClick: () => onChange?.({ status }),
    })),
    'separator',
    { heading: 'After reading the draft' },
    ...READING_MARKS.map((reading): MenuItem => ({
      label: capital(reading), checked: state.reading === reading, disabled: !onChange, title: READING_TITLES[reading],
      onClick: () => onChange?.({ reading: state.reading === reading ? null : reading }),
    })),
  ]
  const told = [capital(state.status), state.done && state.status === 'done' ? state.done : null, state.reading ? `after reading: ${state.reading}` : null].filter(Boolean).join(' · ')
  return (
    <DropdownMenu items={items} trigger={(
      <button type="button" className="unit-mark" data-status={state.status} aria-label={`${name}: ${told}. Change`} title={`${told} · click to change`}>
        {state.reading && <span className="unit-reading">{state.reading}</span>}
        <span className="unit-dot" aria-hidden="true" />
      </button>
    )} />
  )
}

/** The same choices as buttons, one click each, over the notes while a unit's draft is read. */
export function UnitChoices({ name, fields, onChange }: UnitMarkProps): ReactNode {
  const state = unitState(fields)
  return (
    <div className="unit-choices">
      <div className="unit-choice" role="group" aria-label={`After reading the draft of ${name}`}>
        <span className="unit-choice-name">After reading</span>
        {READING_MARKS.map((reading) => (
          <button key={reading} type="button" disabled={!onChange} aria-pressed={state.reading === reading} title={READING_TITLES[reading]}
            onClick={() => onChange?.({ reading: state.reading === reading ? null : reading })}>{capital(reading)}</button>
        ))}
      </div>
      <div className="unit-choice" role="group" aria-label={`Status of ${name}`}>
        <span className="unit-choice-name">Status</span>
        {UNIT_STATUSES.map((status) => (
          <button key={status} type="button" disabled={!onChange} aria-pressed={state.status === status} title={STATUS_TITLES[status]}
            onClick={() => onChange?.({ status })}>{capital(status)}</button>
        ))}
      </div>
    </div>
  )
}
