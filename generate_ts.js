import fs from 'fs';

const productsData = JSON.parse(fs.readFileSync('products.json', 'utf8'));

const products = productsData.map((doc, index) => {
  const fields = doc.fields;
  const name = fields.name?.stringValue || '';
  const category = fields.category?.stringValue || 'Outros';
  const price = fields.price?.doubleValue || fields.price?.integerValue || 0;
  
  return {
    id: String(index + 1),
    name,
    category,
    buyPrice: Number(price) * 0.7, // Estimate buy price
    sellPrice: Number(price),
    stock: 100,
  };
});

const tsCode = `const initialProducts: Product[] = ${JSON.stringify(products, null, 2)};`;
fs.writeFileSync('products_ts.txt', tsCode);
console.log("Done");
