import type { Metadata } from 'next';
import '@fontsource-variable/inter';
import './globals.css';
import { ThemeKeeper } from '@/components/theme-keeper';
import { LOOK_SCRIPT } from '@/lib/look-script';

export const metadata: Metadata = {
  title: { default: 'Blog Automation Studio', template: '%s · Blog Automation Studio' },
  description: 'Private local dashboard for research-led WordPress drafts.',
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: LOOK_SCRIPT }} />
      </head>
      <body className="min-h-screen">
        <ThemeKeeper />
        {children}
      </body>
    </html>
  );
}
