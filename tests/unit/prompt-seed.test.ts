import { beforeAll, describe, expect, it } from 'vitest';
import { setupTestDb } from '../helpers/test-db';
import type { PrismaClient } from '@prisma/client';

let client: PrismaClient;
let seedPrompt: typeof import('@/lib/prompts/seed').seedPrompt;
let promptHash: typeof import('@/lib/prompts/seed').promptHash;
let seedPrompts: typeof import('@/lib/prompts/seed').seedPrompts;

beforeAll(async () => {
  ({ client } = await setupTestDb());
  ({ seedPrompt, promptHash, seedPrompts } = await import('@/lib/prompts/seed'));
});

describe('prompt seeding never overwrites owner edits', () => {
  it('creates defaults once and is idempotent', async () => {
    const first = await seedPrompts(client);
    expect(first[0]).toMatch(/31 created/); // 16 + Update to latest (2026-11-27) + 4 Safe Bio Writer prompts (2026-12-20) + 6 Celebrity Insight/Story/Editor prompts (2026-12-26) + 4 Celebrity Cloud/Sixposts prompts (2026-12-31)
    const second = await seedPrompts(client);
    expect(second[0]).toMatch(/0 created, 31 unchanged/);
  });

  it('keeps a customized prompt across a shipped upgrade', async () => {
    const t = await client.promptTemplate.findUniqueOrThrow({ where: { moduleKey_stageKey: { moduleKey: 'celebrity-writer', stageKey: 'TITLES' } } });
    await client.promptTemplate.update({ where: { id: t.id }, data: { content: 'MY OWN TITLES PROMPT {{keyword}}', customized: true } });
    const outcome = await seedPrompt(client, {
      moduleKey: 'celebrity-writer',
      stageKey: 'TITLES',
      name: 'x',
      description: 'x',
      version: 2,
      kind: 'text',
      content: 'NEW SHIPPED DEFAULT {{keyword}}',
      variables: [],
      previousHashes: [t.defaultHash],
    });
    expect(outcome).toBe('kept-customized');
    const after = await client.promptTemplate.findUniqueOrThrow({ where: { id: t.id } });
    expect(after.content).toBe('MY OWN TITLES PROMPT {{keyword}}');
  });

  it('upgrades an untouched previous default and records a version', async () => {
    const t = await client.promptTemplate.findUniqueOrThrow({ where: { moduleKey_stageKey: { moduleKey: 'celebrity-writer', stageKey: 'FAQS' } } });
    const outcome = await seedPrompt(client, {
      moduleKey: 'celebrity-writer',
      stageKey: 'FAQS',
      name: 'x',
      description: 'x',
      version: 2,
      kind: 'text',
      content: 'FAQ DEFAULT V2 {{keyword}}',
      variables: [],
      previousHashes: [promptHash(t.content)],
    });
    expect(outcome).toBe('upgraded');
    const versions = await client.promptTemplateVersion.findMany({ where: { templateId: t.id }, orderBy: { version: 'asc' } });
    expect(versions.map((v) => v.version)).toEqual([1, 2]);
    expect(versions[0].content).toBe(t.content);
  });

  it('the description follows the shipped one (the app’s own text), also for a customized prompt; the prompt text is kept', async () => {
    // Owner request 2026-12-31: the Safe Bio research no longer chooses Web search, so its stored description (“… with
    // Web search on”) must change on installs that already have it.
    const { PROMPT_DEFAULTS } = await import('@/modules/prompt-defaults');
    const def = PROMPT_DEFAULTS.find((d) => d.moduleKey === 'safe-bio-writer' && d.stageKey === 'RESEARCH_DOSSIER')!;
    expect(def.description).not.toMatch(/Web search/);
    const where = { moduleKey_stageKey: { moduleKey: def.moduleKey, stageKey: def.stageKey } };
    await client.promptTemplate.update({ where, data: { description: 'Research only, in a new ChatGPT chat with Web search on: old text' } });
    expect(await seedPrompt(client, def)).toBe('unchanged');
    expect((await client.promptTemplate.findUniqueOrThrow({ where })).description).toBe(def.description);

    await client.promptTemplate.update({ where, data: { description: 'old text', content: 'MY OWN RESEARCH PROMPT {{keyword}}', customized: true } });
    expect(await seedPrompt(client, def)).toBe('kept-customized');
    const after = await client.promptTemplate.findUniqueOrThrow({ where });
    expect(after).toMatchObject({ description: def.description, content: 'MY OWN RESEARCH PROMPT {{keyword}}' });
  });
});
