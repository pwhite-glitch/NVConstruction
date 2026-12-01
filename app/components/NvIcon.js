// Prompt 116a: the one shared monochrome mark for the job pages. No emoji, no icon font,
// no package. Inherits the surrounding text color and size (1em). Decorative by default;
// pass `title` to give it an accessible name (rendered as role="img" + aria-label).
export function NvCheck({ title, style }) {
  const labelled = !!title
  return (
    <svg
      viewBox="0 0 16 16"
      width="1em"
      height="1em"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden={labelled ? undefined : 'true'}
      role={labelled ? 'img' : undefined}
      aria-label={labelled ? title : undefined}
      focusable="false"
      style={{ display: 'inline-block', verticalAlign: '-0.125em', flexShrink: 0, ...style }}
    >
      {labelled && <title>{title}</title>}
      <path d="M3 8.5l3.2 3.2L13 4.8" />
    </svg>
  )
}

export default NvCheck
