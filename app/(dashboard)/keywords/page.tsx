import { KeywordLibrary } from './library';

export const metadata = { title: 'Keywords' };

/** Owner request (2026-12-27): the keyword library — every keyword used before and the ones the owner adds. */
export default function KeywordsPage() {
  return <KeywordLibrary />;
}
