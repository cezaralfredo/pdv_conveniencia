import fs from 'fs';

async function fetchAllProducts() {
  const projectId = 'studio-6761180622-96003';
  let allProducts = [];
  let pageToken = '';
  
  do {
    let url = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents/products?pageSize=300`;
    if (pageToken) url += `&pageToken=${pageToken}`;
    
    const res = await fetch(url);
    const data = await res.json();
    
    if (data.documents) {
      allProducts = allProducts.concat(data.documents);
    }
    pageToken = data.nextPageToken;
  } while (pageToken);
  
  console.log(`Found ${allProducts.length} products total`);
  
  const products = allProducts.map((doc, index) => {
    const fields = doc.fields;
    const name = fields.name?.stringValue || '';
    const category = fields.category?.stringValue || 'Outros';
    const price = fields.price?.doubleValue || fields.price?.integerValue || 0;
    
    return {
      id: String(index + 1),
      name,
      category,
      buyPrice: Number((Number(price) * 0.7).toFixed(2)),
      sellPrice: Number(price),
      stock: 100,
    };
  });

  const tsCode = `const initialProducts: Product[] = ${JSON.stringify(products, null, 2)};`;
  fs.writeFileSync('products_ts.txt', tsCode);
  console.log("Done generating TS");
}

fetchAllProducts();
