import { loadConfig } from '../config.ts';
import { migrate } from './migrate.ts';

const applied = await migrate(loadConfig().DATABASE_URL);
console.log(applied.length ? `Applied: ${applied.join(', ')}` : 'Database is up to date');
