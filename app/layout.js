// v2
import { Inter } from 'next/font/google'
import './globals.css'
import DevRoleSwitcher from './components/DevRoleSwitcher'
import PreviewBanner from './components/PreviewBanner'
// Prompt 125: Inter is self-hosted by next/font at build (variable font, no runtime Google call).
// Only the --font-inter CSS variable is set on <html>; the font itself is applied by the
// .nv-job --nv-font override in globals.css (job pages only). Everything else keeps var(--nv-font).
const inter = Inter({ subsets: ['latin'], display: 'swap', variable: '--font-inter' })
export const metadata = {
  title: 'NV Construction',
  icons: {
    icon: '/logo.png',
    apple: '/logo.png',
  },
}
// viewport-fit=cover lets env(safe-area-inset-*) report the notch / home-indicator insets
export const viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
}
export default function RootLayout({ children }) {
  return (
    <html lang="en" className={inter.variable}>
      <body style={{ backgroundColor: '#f4f6f8', fontFamily: 'var(--nv-font)', color: '#111827', margin: 0 }}>
        <PreviewBanner />
        {children}
        <DevRoleSwitcher />
      </body>
    </html>
  )
}
