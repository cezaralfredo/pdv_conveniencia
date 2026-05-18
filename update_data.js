import fs from 'fs';

const dataTsPath = 'src/store/data.ts';
let dataTs = fs.readFileSync(dataTsPath, 'utf8');

const productsTs = fs.readFileSync('products_ts.txt', 'utf8');

// Replace the initialProducts array
dataTs = dataTs.replace(/const initialProducts: Product\[\] = \[[\s\S]*?\];/, productsTs);

fs.writeFileSync(dataTsPath, dataTs);
console.log("Updated data.ts");
