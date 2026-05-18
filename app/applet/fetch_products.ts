import fs from 'fs';

async function fetchProducts() {
  const res = await fetch('https://promomrbebidas.vercel.app/');
  const text = await res.text();
  
  // Try to find JSON data in the script tags
  const matches = [...text.matchAll(/self\.__next_f\.push\(\[1,"([\s\S]*?)"\]\)/g)];
  
  for (const match of matches) {
    try {
      // Unescape the string
      const unescaped = match[1].replace(/\\"/g, '"').replace(/\\\\/g, '\\').replace(/\\n/g, '\n');
      if (unescaped.includes('products') || unescaped.includes('price')) {
        console.log("FOUND DATA:");
        console.log(unescaped.substring(0, 2000));
        fs.writeFileSync('extracted_data.txt', unescaped);
      }
    } catch (e) {}
  }
}

fetchProducts();
