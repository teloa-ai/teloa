import type { SVGProps } from 'react'

export function CompassGlyph({
  size = 16,
  className,
}: Pick<SVGProps<SVGSVGElement>, 'className'> & { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <path
        d="M8 14C11.3137 14 14 11.3137 14 8C14 4.68629 11.3137 2 8 2C4.68629 2 2 4.68629 2 8C2 11.3137 4.68629 14 8 14Z"
        stroke="currentColor"
      />
      <path
        d="M10.6101 5.39014L8.99014 8.99014L5.39014 10.6101L7.01014 7.01014L10.6101 5.39014Z"
        fill="currentColor"
      />
    </svg>
  )
}
