import { registerPipeline } from './pipeline/registry';
import { celebrityPipeline } from './pipelines/celebrity';
import { celebrity2Pipeline } from './pipelines/celebrity2';
import { tigramPipeline } from './pipelines/tigram';
import { safeBioPipeline } from './pipelines/safe-bio';
import { CELEBRITY_PRO_PIPELINES } from './pipelines/celebrity-pro';
import { validateManifest } from '@/modules/types';
import { registerCustomPipelines } from './pipelines/custom';

/** Registers the active writer pipelines (Celebrity, Celebrity 2, Tigram, Safe Bio, Celebrity Insight / Story / Editor / Cloud / Sixposts; Celebrity Writer 2.0 is retired). */
export function registerBuiltInPipelines(): void {
  for (const def of [celebrityPipeline, celebrity2Pipeline, tigramPipeline, safeBioPipeline, ...CELEBRITY_PRO_PIPELINES]) {
    const problems = validateManifest(def.manifest);
    if (problems.length) throw new Error(`Invalid pipeline ${def.moduleKey}: ${problems.join('; ')}`);
    registerPipeline(def);
  }
  // The owner's writers this process knows (the worker loads them at start and keeps them up to date).
  registerCustomPipelines();
}
