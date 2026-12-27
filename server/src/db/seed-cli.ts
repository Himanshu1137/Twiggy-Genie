import { getDb } from './schema.js';
import { seedDatabase } from './seed.js';

const db = getDb();
const counts = seedDatabase(db);
console.log(`Seeded Twiggy Genie DB: ${counts.restaurants} restaurants, ${counts.dishes} dishes.`);

