import type { Metadata, Viewport } from 'next';

import { LocalDbProvider } from '@/lib/local/store';
import { ToastProvider } from '@/components/ui/toast';
import { AuthProvider } from '@/components/auth/AuthProvider';
import { AuthGate } from '@/components/auth/AuthGate';

import './design.css';
import './globals.css';
import './theme-dark.css';
import './polish.css';
import './graph.css';
import './boardui.css';

export const metadata: Metadata = {
  title: '壹时一 · GROWTH.OS',
  description: '把人生各维度的记录放在同一条时间线上',
};

export const viewport: Viewport = {
  themeColor: '#0A0D0C',
  width: 'device-width',
  initialScale: 1,
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="zh-CN" className="dark">
      <body>
        <LocalDbProvider>
          <ToastProvider>
            <AuthProvider>
              <AuthGate>{children}</AuthGate>
            </AuthProvider>
          </ToastProvider>
        </LocalDbProvider>
      </body>
    </html>
  );
}