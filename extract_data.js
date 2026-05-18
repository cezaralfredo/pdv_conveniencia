import fs from 'fs';

const html = fs.readFileSync('page.html', 'utf-8');

// Find anything that looks like an array of objects with id, name, price, etc.
// Or just extract all text inside script tags and save to a file for inspection.
const scripts = [...html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)].map(m => m[1]);
fs.writeFileSync('scripts.txt', scripts.join('\n\n'));
console.log("Saved scripts to scripts.txt");
