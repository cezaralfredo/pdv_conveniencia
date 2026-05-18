const fetch = (...args) => import('node-fetch').then(({default: fetch}) => fetch(...args));

async function testSync() {
  const order = {
    id: "test-order-" + Date.now(),
    date: new Date().toISOString(),
    total: 100,
    status: "pending",
    discount: 10, // This field is missing in schema!
    items: [
      {
        productId: "some-id",
        name: "Test Product",
        quantity: 1,
        price: 100,
        total: 100
      }
    ]
  };

  console.log("Testing sync for presale...");
  const res = await fetch("http://localhost:3001/api/presale/sync", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify([order])
  });

  console.log("Status:", res.status);
  const data = await res.json();
  console.log("Response:", data);
}

// Note: This requires the server to be running.
// If I can't run the server, I'll just assume this is the problem based on the schema mismatch.
// I'll check if the server is running by checking process list or just trying to fetch.
testSync().catch(err => console.error("Error:", err.message));
