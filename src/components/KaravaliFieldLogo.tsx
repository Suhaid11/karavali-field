export function KaravaliFieldMark({ className = 'h-7 w-7' }: { className?: string }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 64 64"
      className={className}
      aria-hidden="true"
    >
      <rect width="64" height="64" rx="16" fill="#0B1F3A" />
      <path
        d="M32 10c-9.941 0-18 8.059-18 18 0 11.4 13.4 23.2 16.5 25.7a2.4 2.4 0 0 0 3 0C36.6 51.2 50 39.4 50 28c0-9.941-8.059-18-18-18Z"
        fill="#0B57D0"
      />
      <circle cx="32" cy="27.5" r="10.5" fill="#FFFFFF" />
      <text
        x="32"
        y="32.5"
        textAnchor="middle"
        fontFamily="system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif"
        fontSize="14.5"
        fontWeight="900"
        fill="#0B1F3A"
      >
        K
      </text>
      <rect x="20" y="55" width="24" height="3.2" rx="1.6" fill="#FACC15" />
    </svg>
  );
}
