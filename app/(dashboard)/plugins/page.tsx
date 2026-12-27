import { PageHeader } from '@/components/ui';
import { PluginInstaller } from './installer';

export const metadata = { title: 'Plugins' };

/** Owner request (2026-12-27): install and activate a plugin from a link, on one website or many. */
export default function PluginsPage() {
  return (
    <>
      <PageHeader
        title="Plugins"
        description="Install a plugin on your websites from its link and activate it: a wordpress.org plugin page, its name (e.g. rank-math), or a direct link to the plugin’s ZIP file. Choose one website or many."
      />
      <PluginInstaller />
    </>
  );
}
