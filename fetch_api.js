import fs from 'fs';

async function tryFetch(url) {
  try {
    const res = await fetch(url);
    if (res.ok) {
      console.log(`SUCCESS: ${url}`);
      const text = await res.text();
      console.log(text.substring(0, 500));
    } else {
      console.log(`FAILED: ${url} (${res.status})`);
    }
  } catch (e) {
    console.log(`ERROR: ${url} - ${e.message}`);
  }
}

async function run() {
  await tryFetch('https://promomrbebidas.vercel.app/api/products');
  await tryFetch('https://promomrbebidas.vercel.app/products.json');
  await tryFetch('https://promomrbebidas.vercel.app/data.json');
}

run();
