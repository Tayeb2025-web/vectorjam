import { useEffect, useRef, useState } from 'react'
import { Pause, Play, RotateCcw, Timer, X } from 'lucide-react'
import { clamp } from './model'

function clock(seconds: number) {
  return [Math.floor(seconds / 60), seconds % 60].map(value => String(value).padStart(2, '0')).join(':')
}

const maximum = 99 * 60 + 59

function TimeField({ name, value, running, onSet }: {
  name: string; value: string; running: boolean; onSet: (next: number) => void
}) {
  const [edit, setEdit] = useState<string>()
  return <input type="text" inputMode="numeric" maxLength={2} aria-label={name} readOnly={running}
    value={edit ?? value} onFocus={event => event.target.select()}
    onChange={event => { if (/^\d{0,2}$/.test(event.target.value)) setEdit(event.target.value) }}
    onBlur={() => {
      if (!running && edit && Number(edit) !== Number(value)) onSet(Number(edit))
      setEdit(undefined)
    }} onKeyDown={event => {
      if (event.key === 'Enter') event.currentTarget.blur()
      if (event.key === 'Escape') setEdit(undefined)
    }} />
}

export function BoardTimer() {
  const trigger = useRef<HTMLButtonElement>(null)
  const wrap = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const [duration, setDuration] = useState(180)
  const [seconds, setSeconds] = useState(duration)
  const [deadline, setDeadline] = useState(0)
  const finished = seconds === 0 && !deadline
  const shown = clock(seconds)

  useEffect(() => {
    if (!deadline) return
    function tick() {
      const left = Math.max(0, Math.ceil((deadline - Date.now()) / 1000))
      setSeconds(left)
      if (left === 0) setDeadline(0)
    }
    const timer = window.setInterval(tick, 200)
    document.addEventListener('visibilitychange', tick)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', tick)
    }
  }, [deadline])

  useEffect(() => {
    if (!open) return
    function outside(event: PointerEvent) {
      if (!wrap.current?.contains(event.target as Node)) setOpen(false)
    }
    function escape(event: KeyboardEvent) {
      if (event.key !== 'Escape') return
      event.preventDefault()
      setOpen(false)
      trigger.current?.focus()
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('keydown', escape)
    }
  }, [open])

  function reset(value: number) {
    const next = clamp(value, 1, maximum)
    setDuration(next)
    setSeconds(next)
    setDeadline(0)
  }

  function toggle() {
    if (deadline) {
      setSeconds(Math.max(0, Math.ceil((deadline - Date.now()) / 1000)))
      setDeadline(0)
    } else {
      setSeconds(seconds || duration)
      setDeadline(Date.now() + (seconds || duration) * 1000)
    }
  }

  function extend() {
    const extra = Math.min(60, maximum - seconds)
    if (deadline) setDeadline(deadline + extra * 1000)
    if (!deadline && (seconds === duration || finished)) setDuration(seconds + extra)
    setSeconds(seconds + extra)
  }

  return <div ref={wrap} className="board-timer">
    <button ref={trigger} className={'timer-trigger' + (deadline ? ' counting' : finished ? ' finished' : '')}
      title={'Timer · ' + shown} aria-label="Timer" aria-expanded={open} onClick={() => setOpen(!open)}>
      <Timer size={16} /><span>{shown}</span>
    </button>
    <span className="timer-announcement" role="status">{finished ? 'Time is up' : ''}</span>
    {open && <div className="popover timer-panel" role="group" aria-label="Board timer">
      <div className="board-panel-title"><strong>{finished ? 'Time is up' : 'Timer'}</strong>
        <button className="icon-button small" aria-label="Close timer" onClick={() => { setOpen(false); trigger.current?.focus() }}><X size={15} /></button>
      </div>
      <div className="time-fields">
        {(['Minutes', 'Seconds'] as const).map((name, i) => <label key={name}>{i === 1 && <span>:</span>}
          <TimeField name={name} running={!!deadline} value={shown.split(':')[i]}
            onSet={value => reset(i === 0 ? value * 60 + seconds % 60 : 60 * Math.floor(seconds / 60) + Math.min(59, value))} />
        </label>)}
      </div>
      <div className="timer-actions">
        <button className="secondary-button" aria-label="Reset timer" title="Reset timer" onClick={() => reset(duration)}><RotateCcw size={15} /></button>
        <button className="secondary-button" aria-label="Add one minute" disabled={seconds >= maximum} onClick={extend}>+1 min</button>
        <button className="accent-button" onClick={toggle}>{deadline ? <Pause size={14} /> : <Play size={14} />}{deadline ? 'Pause' : seconds === duration || finished ? 'Start' : 'Resume'}</button>
      </div>
    </div>}
  </div>
}
