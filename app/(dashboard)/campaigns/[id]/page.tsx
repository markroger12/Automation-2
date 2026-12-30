import { CampaignDetail } from './detail';

export const metadata = { title: 'Campaign' };

/** One campaign. Its header is drawn by CampaignDetail: in the New UI it shows the campaign's name and buttons. */
export default async function CampaignPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <CampaignDetail id={id} />;
}
