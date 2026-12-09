// Test stand-in for next/font/google, which only works inside the Next.js
// compiler. Each font returns the shape components read (className, variable).
const font = (name: string) => (opts: { variable?: string } = {}) => ({
  className: `font-${name}`,
  variable: opts.variable ? `font-var-${name}` : '',
  style: { fontFamily: name },
})

export const Bitter = font('bitter')
export const Inter = font('inter')
