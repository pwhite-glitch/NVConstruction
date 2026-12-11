// Prompt 145: the hidden Bot Access page is never indexed or followed.
export const metadata = {
  title: 'NV Construction',
  robots: { index: false, follow: false },
}

export default function BotAccessLayout({ children }) {
  return children
}
