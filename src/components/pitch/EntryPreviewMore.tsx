import type { ReactNode } from 'react'

/**
 * The Insert dialog's drawings for the entries after 43 (mockups, data,
 * interactive, motion): enough to tell them apart at a glance, as the
 * first set's are. `null` for an id this file does not draw.
 */

const ACC = '#ff9a3c'

const box = 'flex h-24 items-center justify-center overflow-hidden rounded-lg bg-[#1d1d22] text-white'

function Screen({ className = '' }: { className?: string }) {
  return <span className={`block bg-gradient-to-br from-[#ff9a3c] to-[#ff5d8f] ${className}`} />
}

export function morePreview(id: string): ReactNode | null {
  switch (id) {
    case 'phone-mockup':
      return (
        <div className={box}>
          <span className="relative h-[76px] w-10 rounded-[10px] bg-[#0b0b0e] p-[3px] ring-1 ring-white/25">
            <Screen className="h-full w-full rounded-[7px]" />
            <span className="absolute top-[5px] left-1/2 h-[4px] w-3 -translate-x-1/2 rounded-full bg-black" />
          </span>
        </div>
      )
    case 'tablet-mockup':
      return (
        <div className={box}>
          <span className="h-[72px] w-[56px] rounded-[8px] bg-[#0b0b0e] p-[5px] ring-1 ring-white/25">
            <Screen className="h-full w-full rounded-[3px]" />
          </span>
        </div>
      )
    case 'laptop-mockup':
      return (
        <div className={`${box} flex-col`}>
          <span className="h-[50px] w-[84px] rounded-t-[5px] border-[3px] border-b-[5px] border-[#0b0b0e] ring-1 ring-white/25">
            <Screen className="h-full w-full" />
          </span>
          <span className="h-[5px] w-[104px] rounded-b-md bg-white/35" />
        </div>
      )
    case 'browser-mockup':
      return (
        <div className={box}>
          <span className="flex h-[64px] w-[100px] flex-col overflow-hidden rounded-[5px] bg-[#0b0b0e] ring-1 ring-white/25">
            <span className="flex h-[11px] flex-none items-center gap-[3px] px-1.5">
              <i className="h-[4px] w-[4px] rounded-full bg-[#ff5f57]" />
              <i className="h-[4px] w-[4px] rounded-full bg-[#febc2e]" />
              <i className="h-[4px] w-[4px] rounded-full bg-[#28c840]" />
              <i className="ml-1 h-[4px] flex-1 rounded-full bg-white/20" />
            </span>
            <Screen className="flex-1" />
          </span>
        </div>
      )
    case 'stack':
      return (
        <div className={box}>
          <span className="relative h-16 w-24">
            <span className="absolute inset-0 rotate-[-9deg] rounded bg-white/25 shadow" />
            <span className="absolute inset-0 rotate-[6deg] rounded bg-white/45 shadow" />
            <span className="absolute inset-0 rounded bg-[#fbfbf8] p-1 pb-3 shadow">
              <Screen className="h-full w-full rounded-sm" />
            </span>
          </span>
        </div>
      )
    case 'donut':
    case 'progress-ring':
      return (
        <div className={box}>
          <svg width="70" height="70" viewBox="0 0 42 42" aria-hidden>
            <circle cx="21" cy="21" r="15.9" fill="none" stroke="white" strokeOpacity=".15" strokeWidth="6" />
            {id === 'donut' ? (
              <>
                <circle cx="21" cy="21" r="15.9" fill="none" stroke={ACC} strokeWidth="6" strokeDasharray="46 54" strokeDashoffset="25" />
                <circle cx="21" cy="21" r="15.9" fill="none" stroke="#5b8def" strokeWidth="6" strokeDasharray="28 72" strokeDashoffset="79" />
                <circle cx="21" cy="21" r="15.9" fill="none" stroke="#3fae7a" strokeWidth="6" strokeDasharray="16 84" strokeDashoffset="51" />
              </>
            ) : (
              <circle cx="21" cy="21" r="15.9" fill="none" stroke={ACC} strokeWidth="6" strokeLinecap="round" strokeDasharray="72 28" strokeDashoffset="25" />
            )}
          </svg>
        </div>
      )
    case 'area':
      return (
        <div className={box}>
          <svg width="112" height="60" viewBox="0 0 112 60" aria-hidden>
            <path d="M0 50 L20 40 L40 44 L60 28 L80 20 L112 8 L112 60 L0 60Z" fill={ACC} fillOpacity=".45" />
            <path d="M0 50 L20 40 L40 44 L60 28 L80 20 L112 8" fill="none" stroke={ACC} strokeWidth="2.5" />
            <path d="M0 54 L20 50 L40 48 L60 46 L80 42 L112 36" fill="none" stroke="white" strokeOpacity=".5" strokeWidth="2" />
          </svg>
        </div>
      )
    case 'radar':
      return (
        <div className={box}>
          <svg width="80" height="76" viewBox="-40 -40 80 76" aria-hidden>
            <polygon points="0,-34 32,-10 20,28 -20,28 -32,-10" fill="none" stroke="white" strokeOpacity=".25" />
            <polygon points="0,-17 16,-5 10,14 -10,14 -16,-5" fill="none" stroke="white" strokeOpacity=".15" />
            <polygon points="0,-28 22,-7 18,24 -12,16 -26,-8" fill={ACC} fillOpacity=".4" stroke={ACC} strokeWidth="2" />
          </svg>
        </div>
      )
    case 'waffle':
      return (
        <div className={box}>
          <span className="grid grid-cols-10 gap-[2px]">
            {Array.from({ length: 50 }, (_, i) => (
              <span key={i} className="h-[6px] w-[6px] rounded-[1px]" style={{ background: i < 23 ? ACC : i < 37 ? '#5b8def' : 'rgba(255,255,255,.2)' }} />
            ))}
          </span>
        </div>
      )
    case 'bar-race':
      return (
        <div className={`${box} flex-col !items-start gap-1.5 px-5`}>
          {[86, 64, 52, 34].map((w, i) => (
            <span key={i} className="h-2.5 rounded-r" style={{ width: w, background: i === 0 ? ACC : 'rgba(255,255,255,.35)' }} />
          ))}
        </div>
      )
    case 'counter':
      return (
        <div className={`${box} flex-col`}>
          <span className="text-[24px] font-bold tabular-nums">
            12,4<span className="text-pitch">8</span>0
          </span>
          <span className="mt-1 h-1 w-16 rounded-full bg-gradient-to-r from-transparent to-[#ff9a3c]" />
        </div>
      )
    case 'gauge':
      return (
        <div className={box}>
          <svg width="96" height="56" viewBox="0 0 100 56" aria-hidden>
            <path d="M8 52 A42 42 0 0 1 92 52" fill="none" stroke="white" strokeOpacity=".15" strokeWidth="9" strokeLinecap="round" />
            <path d="M8 52 A42 42 0 0 1 82 26" fill="none" stroke={ACC} strokeWidth="9" strokeLinecap="round" />
          </svg>
        </div>
      )
    case 'quiz':
      return (
        <div className={box}>
          <span className="grid grid-cols-2 gap-1.5">
            <span className="h-6 w-14 rounded-md bg-white/15" />
            <span className="h-6 w-14 rounded-md bg-white/15" />
            <span className="h-6 w-14 rounded-md bg-[#e5484d]/40 ring-1 ring-[#e5484d]" />
            <span className="h-6 w-14 rounded-md bg-[#14ae5c]/40 ring-1 ring-[#14ae5c]" />
          </span>
        </div>
      )
    case 'flip-card':
      return (
        <div className={`${box} gap-2 [perspective:200px]`}>
          <span className="h-14 w-11 rounded-md bg-white/80" />
          <span className="h-14 w-11 [transform:rotateY(55deg)] rounded-md bg-[#ff9a3c]" />
        </div>
      )
    case 'slider':
      return (
        <div className={`${box} flex-col gap-2`}>
          <span className="text-[18px] font-bold">€80</span>
          <span className="relative h-1.5 w-24 rounded-full bg-white/20">
            <span className="absolute inset-y-0 left-0 w-9 rounded-full bg-[#ff9a3c]" />
            <span className="absolute top-1/2 left-9 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white" />
          </span>
        </div>
      )
    case 'toggle':
      return (
        <div className={box}>
          <span className="relative h-7 w-12 rounded-full bg-[#ff9a3c]">
            <span className="absolute top-1 right-1 h-5 w-5 rounded-full bg-white shadow" />
          </span>
        </div>
      )
    case 'stagger-list':
      return (
        <div className={`${box} flex-col !items-start gap-1.5 px-6`}>
          {[0, 1, 2, 3].map((i) => (
            <span key={i} className="h-2 rounded bg-white" style={{ width: 70, opacity: 1 - i * 0.24, transform: `translateX(${i * 8}px)` }} />
          ))}
        </div>
      )
    case 'emphasis':
      return (
        <div className={box}>
          <span className="relative">
            <span className="absolute -inset-2 rounded-xl border-2 border-[#ff9a3c]/40" />
            <span className="absolute -inset-4 rounded-2xl border border-[#ff9a3c]/20" />
            <span className="block h-8 w-16 rounded-lg bg-[#ff9a3c]" />
          </span>
        </div>
      )
    case 'ken-burns':
      return (
        <div className={box}>
          <span className="relative h-14 w-24 overflow-hidden rounded ring-1 ring-white/25">
            <Screen className="h-full w-full scale-[1.35]" />
            <span className="absolute inset-3 rounded-sm border border-dashed border-white/80" />
          </span>
        </div>
      )
    case 'arc-path':
      return (
        <div className={box}>
          <svg width="112" height="56" viewBox="0 0 112 56" aria-hidden>
            <path d="M6 48 Q 30 -6, 54 26 T 104 12" fill="none" stroke="white" strokeOpacity=".5" strokeWidth="2" strokeDasharray="4 4" />
            <circle cx="104" cy="12" r="6" fill={ACC} />
          </svg>
        </div>
      )
    default:
      return null
  }
}
