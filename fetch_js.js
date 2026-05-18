import fs from 'fs';

const html = fs.readFileSync('page.html', 'utf-8');
const jsUrls = [...html.matchAll(/src="(\/_next\/static\/chunks\/[^"]+)"/g)].map(m => m[1]);

async function fetchJs() {
  for (const url of jsUrls) {
    const fullUrl = `https://promomrbebidas.vercel.app${url}`;
    const res = await fetch(fullUrl);
    const text = await res.text();
    
    const apiKeyMatch = text.match(/apiKey:\s*["']([^"']+)["']/);
    const projectIdMatch = text.match(/projectId:\s*["']([^"']+)["']/);
    
    if (apiKeyMatch && projectIdMatch) {
      console.log(`Found Firebase Config in ${url}:`);
      console.log(`apiKey: ${apiKeyMatch[1]}`);
      console.log(`projectId: ${projectIdMatch[1]}`);
      
      const authDomainMatch = text.match(/authDomain:\s*["']([^"']+)["']/);
      if (authDomainMatch) console.log(`authDomain: ${authDomainMatch[1]}`);
      
      const storageBucketMatch = text.match(/storageBucket:\s*["']([^"']+)["']/);
      if (storageBucketMatch) console.log(`storageBucket: ${storageBucketMatch[1]}`);
      
      const messagingSenderIdMatch = text.match(/messagingSenderId:\s*["']([^"']+)["']/);
      if (messagingSenderIdMatch) console.log(`messagingSenderId: ${messagingSenderIdMatch[1]}`);
      
      const appIdMatch = text.match(/appId:\s*["']([^"']+)["']/);
      if (appIdMatch) console.log(`appId: ${appIdMatch[1]}`);
    }
  }
}

fetchJs();
