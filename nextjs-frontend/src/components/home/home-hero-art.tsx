import { cn } from '@/lib/utils';

export function HomeHeroArt({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 360 225" className={cn('w-full', className)} fill="none" aria-hidden="true">
      <path
        d="M66 159c-27-4-44-31-39-56 4-24 23-45 47-49M289 120c29 6 46 27 42 46-5 24-37 34-65 33"
        stroke="#9E78C2"
        strokeWidth="2"
        strokeDasharray="4 7"
        strokeLinecap="round"
      />
      <g transform="rotate(13 186 112)">
        <path
          d="M65 70a12 12 0 0 1 12-12h207a12 12 0 0 1 12 12v23a19 19 0 0 0 0 38v23a12 12 0 0 1-12 12H77a12 12 0 0 1-12-12v-23a19 19 0 0 0 0-38Z"
          fill="#7041A0"
        />
      </g>
      <g transform="rotate(-10 177 112)">
        <path
          d="M55 65a12 12 0 0 1 12-12h212a12 12 0 0 1 12 12v25a19 19 0 0 0 0 38v25a12 12 0 0 1-12 12H67a12 12 0 0 1-12-12v-25a19 19 0 0 0 0-38Z"
          fill="#FFCA66"
          stroke="#7041A0"
          strokeWidth="2"
        />
        <path d="M223 60v97" stroke="#7041A0" strokeWidth="2" strokeDasharray="4 6" />
        <path
          d="M139 77c5 22 12 29 34 34-22 5-29 12-34 34-5-22-12-29-34-34 22-5 29-12 34-34Z"
          fill="#7041A0"
        />
        <path
          d="M256 95c2 9 6 13 15 15-9 2-13 6-15 15-2-9-6-13-15-15 9-2 13-6 15-15Z"
          fill="#7041A0"
        />
      </g>
      <path
        d="M62 16c2 13 7 18 20 20-13 2-18 7-20 20-2-13-7-18-20-20 13-2 18-7 20-20ZM314 44c2 9 6 13 15 15-9 2-13 6-15 15-2-9-6-13-15-15 9-2 13-6 15-15Z"
        fill="#7041A0"
      />
    </svg>
  );
}
