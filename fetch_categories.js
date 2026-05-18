import fs from 'fs';

async function fetchFirestore() {
  const projectId = 'studio-6761180622-96003';
  
  try {
    const res = await fetch(`https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents/categories`);
    const data = await res.json();
    
    if (data.documents) {
      console.log(`Found ${data.documents.length} categories`);
      fs.writeFileSync('categories.json', JSON.stringify(data.documents, null, 2));
    } else {
      console.log('No categories found or error:', data);
    }
  } catch (e) {
    console.log('Error fetching categories:', e);
  }
}

fetchFirestore();
