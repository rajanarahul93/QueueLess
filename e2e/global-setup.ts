import { execFileSync } from 'node:child_process';

/** Every run starts from the same demo clinic. */
export default function globalSetup(): void {
  execFileSync('npm', ['run', '--silent', 'demo:reset'], { stdio: 'inherit' });
}
