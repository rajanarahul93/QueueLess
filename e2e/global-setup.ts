import { middayTimezone, startTestStack, stopTestStack } from '../scripts/test-stack.ts';

/** Every run starts from the same fictional clinic, in a database used only for tests. */
export default async function globalSetup() {
  await startTestStack(middayTimezone());
  return stopTestStack;
}
