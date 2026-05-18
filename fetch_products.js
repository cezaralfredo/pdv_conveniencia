import fs from 'fs';

async function fetchProducts() {
  const res = await fetch('https://promomrbebidas.vercel.app/');
  const text = await res.text();
  fs.writeFileSync('page.html', text);
}

fetchProducts();
