import { useId } from 'react'

const column = (x: number, t: number, w = 24, d = 9) => <g key={x}>
  <path d={`M${x - w} ${t}h${w}V112h${-w}z`} fill="#4a3657" /><path d={`M${x} ${t}h${w}V112h${-w}z`} fill="#352744" /><path d={`M${x - w / 2} ${t}h${w}V112h${-w}z`} fill="#64476b" />
  <path d={`M${x - w} ${t}l${w / 2} ${-d}h${w}l${w / 2} ${d}l${-w / 2} ${d}h${-w}z`} fill="#ff9d7a" /></g>

/** Le logo de Basalt en petit : le soleil se lève derrière trois colonnes, dans un hexagone. */
export function Logo({ size }: { size: number }) {
  const id = useId()
  return <svg className="logo" width={size} height={size} viewBox="0 0 100 100" aria-hidden="true">
    <defs><clipPath id={`${id}c`}><path d="M50 1L93 25.500V74.500L50 99L7 74.500V25.500z" /></clipPath>
      <linearGradient id={`${id}g`} x1="0" y1="0" x2="0" y2="1"><stop stopColor="#6d4fa0" /><stop offset=".62" stopColor="#f58a78" /></linearGradient></defs>
    <g clipPath={`url(#${id}c)`}><rect width="100" height="100" fill={`url(#${id}g)`} /><circle cx="50" cy="40" r="23" fill="#ffe0a3" />{column(16, 60)}{column(84, 52)}{column(50, 74)}</g></svg>
}
