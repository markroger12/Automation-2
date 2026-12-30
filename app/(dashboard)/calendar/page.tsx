import { PublishingCalendar } from './calendar';

export const metadata = { title: 'Publishing Calendar' };

export default function CalendarPage() {
  return <PublishingCalendar description="Reserved and free publishing slots of every workflow, two weeks at a time. “Published” and “indexed” are shown only after they were verified." />;
}
