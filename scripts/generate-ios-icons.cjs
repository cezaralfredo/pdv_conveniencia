const sharp = require('sharp');
const fs = require('fs');
const path = require('path');

async function generateIcons() {
  const src = path.join(__dirname, '../android/app/src/main/res/mipmap-xxxhdpi/ic_launcher.png');
  if (!fs.existsSync(src)) {
    console.error('Source icon not found at', src);
    return;
  }

  // 1. iOS AppIcon (1024x1024)
  const iosIconPath = path.join(__dirname, '../ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png');
  await sharp(src)
    .resize(1024, 1024, { fit: 'cover' })
    .toFile(iosIconPath);
  console.log('Generated:', iosIconPath);

  // 2. Public web & PWA icons
  const publicDir = path.join(__dirname, '../public');
  if (!fs.existsSync(publicDir)) fs.mkdirSync(publicDir, { recursive: true });

  await sharp(src).resize(180, 180).toFile(path.join(publicDir, 'apple-touch-icon.png'));
  console.log('Generated: apple-touch-icon.png');

  await sharp(src).resize(192, 192).toFile(path.join(publicDir, 'icon-192.png'));
  console.log('Generated: icon-192.png');

  await sharp(src).resize(512, 512).toFile(path.join(publicDir, 'icon-512.png'));
  console.log('Generated: icon-512.png');

  await sharp(src).resize(64, 64).toFile(path.join(publicDir, 'favicon.png'));
  console.log('Generated: favicon.png');

  // 3. Manifest.json for Safari & Web install
  const manifest = {
    name: "Geladão Sul",
    short_name: "Geladão Sul",
    description: "Pediu, chegou gelada! Sistema e PDV Geladão Sul.",
    start_url: "/painel",
    display: "standalone",
    background_color: "#18181b",
    theme_color: "#f59e0b",
    orientation: "portrait",
    icons: [
      {
        src: "/icon-192.png",
        sizes: "192x192",
        type: "image/png",
        purpose: "any maskable"
      },
      {
        src: "/icon-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "any maskable"
      }
    ]
  };

  fs.writeFileSync(path.join(publicDir, 'manifest.json'), JSON.stringify(manifest, null, 2));
  console.log('Generated: manifest.json');
}

generateIcons().catch(console.error);
