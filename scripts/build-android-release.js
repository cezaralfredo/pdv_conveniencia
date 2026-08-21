// Gera o APK de release do Android e coloca em releases/geladaosul.apk.
// Uso: npm run android:release (depois de já ter bumped versionCode/versionName
// em android/app/build.gradle e ajustado releases/android-version.json).
import { execSync } from 'node:child_process';
import { copyFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const androidDir = join(root, 'android');
const keystoreProps = join(androidDir, 'keystore.properties');

if (!existsSync(keystoreProps)) {
  console.error('android/keystore.properties não encontrado — sem ele o build sai sem assinatura de release (não instala por cima do app já em produção).');
  process.exit(1);
}

const run = (cmd, cwd) => execSync(cmd, { cwd: cwd || root, stdio: 'inherit', env: process.env });

run('npx prisma generate');
run('npx vite build --mode electron');
run('npx cap sync android');

const gradlew = process.platform === 'win32' ? join(androidDir, 'gradlew.bat') : join(androidDir, 'gradlew');
run(`"${gradlew}" assembleRelease`, androidDir);

const apkSrc = join(androidDir, 'app', 'build', 'outputs', 'apk', 'release', 'app-release.apk');
const apkDest = join(root, 'releases', 'geladaosul.apk');
copyFileSync(apkSrc, apkDest);
console.log(`APK copiado para ${apkDest}`);
console.log('Lembrete: atualize releases/android-version.json com o versionCode/versionName novos antes de commitar.');
