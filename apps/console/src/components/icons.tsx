import type { SVGProps } from 'react';

type IconProps = SVGProps<SVGSVGElement>;

/**
 * Bespoke forensic-ledger shield mark for the read-only audit console.
 */
export function LogoMark(props: IconProps) {
  return (
    <svg
      width={28}
      height={28}
      viewBox="0 0 28 28"
      fill="none"
      aria-hidden="true"
      focusable={false}
      {...props}
    >
      <rect
        x="1"
        y="1"
        width="26"
        height="26"
        rx="8"
        fill="currentColor"
        opacity="0.12"
      />
      <path
        d="M14 5.25L21 8.2v5.4c0 4.35-2.95 7.9-7 9.15-4.05-1.25-7-4.8-7-9.15V8.2l7-2.95z"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinejoin="round"
      />
      <path
        d="M10.75 13.75l2.25 2.25 4.5-4.5"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
