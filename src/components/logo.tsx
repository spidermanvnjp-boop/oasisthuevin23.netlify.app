export function logoUrl(width: number) {
  return `/.netlify/images?url=/img/logo-oasis.png&w=${width}&fm=webp`
}

export function Logo({ width, className }: { width: number; className?: string }) {
  return (
    <img
      src={logoUrl(width * 2)}
      width={width}
      height={Math.round((width * 890) / 567)}
      alt="Oasis Realty"
      className={className}
    />
  )
}
