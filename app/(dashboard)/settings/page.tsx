import Link from 'next/link';
import { getSettings } from '@/lib/settings';
import { connectionKeyInfo } from '@/lib/agent/keys';
import { Card, PageHeader } from '@/components/ui';
import { ExtensionPairing } from '@/components/extension-pairing';
import { AppUpdates } from '@/components/app-updates';
import { DesktopAppUpdates } from '@/components/desktop-updates';
import { AssistantSettingsCard } from '@/components/assistant-settings';
import { assistantSettings } from '@/lib/assistant/settings';
import { inDesktopApp } from '@/lib/runtime';
import { updateInfo } from '@/lib/update/service';
import { readAutoCheck } from '@/lib/update/auto-check';
import { SettingsForm } from './settings-form';
import { LookSwitch } from '@/components/look-switch';

export const metadata = { title: 'Settings' };

/**
 * Settings (owner request 2027-01-02: “make the Settings page right”): one menu for the app's own sections and the
 * article settings, one section at a time (settings-form.tsx). Links: #look and #app-updates (General), #assistant,
 * #connection, and each article section (#workflow, #content, #seo, #browser, #notifications, #advanced).
 */
export default async function SettingsPage() {
  // Inside the desktop app the app updates itself (its own card); git and its checks are for the npm copy only.
  const desktop = inDesktopApp();
  const [settings, key, update, autoCheck] = await Promise.all([getSettings(), connectionKeyInfo(), desktop ? null : updateInfo(), desktop ? null : readAutoCheck().catch(() => null)]);
  return (
    <>
      <PageHeader
        title="Settings"
        description="The app's options, and the defaults every article starts with. A website can change content, SEO and workflow values for its own articles; an article keeps the settings it started with."
      />
      <SettingsForm
        initial={settings}
        appSections={[
          {
            id: 'general',
            title: 'General',
            icon: 'general',
            keywords: 'look new ui legacy appearance theme dark light mode macos app updates update version install restart download what is new github',
            content: (
              <>
                {/* Owner request (2026-12-13): the New UI (macOS style) or the Legacy look. */}
                <Card id="look" title="Look" className="mb-6 scroll-mt-24" description="New UI draws the whole app like a macOS app: a light grey side menu, a white page with its title bar, blue buttons and soft cards. Legacy is the look the app had until now. Every page, button and setting stays where it is; light and dark mode work in both (the moon and sun button under the menu).">
                  <LookSwitch className="max-w-xs text-sm" />
                </Card>
                {update ? <AppUpdates initial={update} auto={autoCheck} /> : <DesktopAppUpdates version={process.env.BAS_APP_VERSION ?? null} />}
              </>
            ),
          },
          {
            id: 'assistant',
            title: 'Help assistant',
            icon: 'assistant',
            keywords: 'gemini google api key ask help assistant model questions',
            content: <AssistantSettingsCard initial={assistantSettings()} />,
          },
          {
            id: 'connection',
            title: 'ChatGPT connection',
            icon: 'connection',
            keywords: 'chatgpt extension connection key pair pairing automation chrome',
            content: (
              <Card
                id="connection-key"
                title="ChatGPT extension connection key"
                className="mb-6"
                description={
                  <>
                    The extension authenticates to this dashboard with this key. Full setup: <Link className="link" href="/automation-chrome">Automation Chrome</Link>.
                  </>
                }
              >
                <ExtensionPairing configured={key.configured} prefix={key.prefix} createdAt={key.createdAt} />
              </Card>
            ),
          },
        ]}
      />
    </>
  );
}
